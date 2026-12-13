import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import * as vscode from 'vscode'
import type { DecisionEntry, Scope } from '../../../plugins/captain-log/types'
import { cardsOf, forget, messageFrom, namedId, type ToPage } from './core/cards'
import { claudeCommand, connect, connectionOf, disconnect } from './core/connect'
import { DEFAULT_FOLDER, clearClosed, folderFrom, projectFolder, writeScope } from './core/folder'
import {
  alone,
  clearPrompt,
  historyMessageFrom,
  historyState,
  readHistoryIn,
  toClear,
  type ToHistoryPage,
} from './core/history'
import { nonceOf, pageOf } from './core/page'
import { press, type Outcome, type Words } from './core/press'
import { newest, placeOf, readWaiting, reasonOf, samePlace, viewOf, type Found, type Row } from './core/view'
import { installServer } from './server/install'

const SECTION = 'captainLog'
const SETTING = 'decisionsFolder'
const ANSWER_VIEW = 'captainLog.answer'
const HISTORY_VIEW = 'captainLog.history'
const REVEAL = 'captainLog.reveal'
const SHOW_THIS_PROJECT = 'captainLog.showThisProject'
const SHOW_ALL_PROJECTS = 'captainLog.showAllProjects'
const CLEAR_HISTORY = 'captainLog.clearHistory'
const CONNECT = 'captainLog.connect'
const DISCONNECT = 'captainLog.disconnect'
/** The WAITING view's toggle: 'project', 'all', or 'none' in a window with no folder open (package.json's menus). */
const SCOPE_KEY = 'captainLog.scope'
/** Whether the history lists anything: Clear history shows only then (package.json's menus). */
const HAS_HISTORY_KEY = 'captainLog.hasHistory'
/** Whether a clear runs: Clear history is greyed till it ends (package.json's `enablement`). */
const CLEARING_KEY = 'captainLog.clearing'
/**
 * Which of Connect's screens WAITING shows (package.json's `viewsWelcome` and menus): 'offer' Connect; 'connected', with
 * Disconnect; 'viewer' while the plugin is on; 'remote' and 'otherEditor', viewer only, saying why. Unset till checked.
 */
const CONNECTION_KEY = 'captainLog.connection'

const CONNECTED =
  'Captain’s Log is connected. Conversations you start from now on get its tools. In a folder Claude Code doesn’t ' +
  'trust yet, they start once you trust it.'
const BOTH_ON =
  'Captain’s Log is connected, and its Claude Code plugin is on as well, so sessions would get its tools twice. ' +
  'Disconnect here, or turn the plugin off in Claude Code.'
const NO_CLAUDE = 'Claude Code’s claude command wasn’t found'

/** How long the watcher's events settle before one read: a lane's write can fire a create and a change together. */
const SETTLE_MS = 150

export function activate(context: vscode.ExtensionContext): Promise<void> {
  const log = vscode.window.createOutputChannel("Captain's Log")
  const stamp = () => new Date().toISOString()
  const changed = new vscode.EventEmitter<void>()
  let rows: Row[] = []
  /**
   * The last read: its place, and its decisions in its order, the cards and the only ids and options a press may name.
   * Nothing is drawn from it till a read has applied.
   */
  let found: Found = { place: { own: undefined, scope: 'all' }, entries: [], everywhere: [], elsewhere: 0, skipped: [] }
  /** What this window's presses found, by decision id: an answer linked, a lost press, or a decision found closed. */
  const local = new Map<string, Outcome>()
  /** Whether a read has applied yet: till then the page is sent nothing, so an empty list never clears its drafts. */
  let hasRead = false

  const treeDataProvider: vscode.TreeDataProvider<Row> = {
    onDidChangeTreeData: changed.event,
    getChildren: row => (row === undefined ? rows : []),
    getTreeItem: row => {
      const item = new vscode.TreeItem(row.label)
      item.id = row.id
      item.description = row.description
      item.tooltip = row.tooltip
      item.iconPath = new vscode.ThemeIcon('question')
      item.command = { command: REVEAL, title: 'Show its card', arguments: [row.id] }
      return item
    },
  }
  const view = vscode.window.createTreeView('captainLog.waiting', { treeDataProvider })
  context.subscriptions.push(log, changed, view)

  /** The folder the setting names, taken once per setting so the read and the watcher always use the same one. */
  function settled(): string {
    const setting = vscode.workspace.getConfiguration(SECTION).get<string>(SETTING, DEFAULT_FOLDER)
    const { folder, refused } = folderFrom(setting)
    if (refused) {
      log.appendLine(`${stamp()} ${SECTION}.${SETTING} "${setting}" isn't absolute; using ${DEFAULT_FOLDER}.`)
    }
    return folder
  }
  /** The main folder: one folder per project inside it. */
  let main = settled()

  /**
   * The tool server's copy and its launcher on the main folder, refreshed at each start and when the setting changes, so
   * the command Connect writes always runs this version on the folder the side bar reads.
   */
  function install(): Promise<string> {
    const made = installServer(join(context.extensionPath, 'out'), context.globalStorageUri.fsPath, process.execPath, main)
    made.catch(error => log.appendLine(`${stamp()} the tool server wasn't copied: ${reasonOf(error)}`))
    return made
  }
  let launcher = install()
  /** This window's project: its first folder, the root a session started in it records as `project`. */
  const project = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath

  /** Sets a context key, which package.json's `when` and `enablement` clauses read. */
  function setContext(key: string, value: unknown): Thenable<unknown> {
    return vscode.commands.executeCommand('setContext', key, value)
  }
  // Every key starts known, so none is left from an extension host that stopped mid-clear: no toggle till a read
  // applies, no Clear history till the history lists something, and nothing greyed.
  void setContext(SCOPE_KEY, 'none')
  void setContext(HAS_HISTORY_KEY, false)
  void setContext(CLEARING_KEY, false)

  // Connect: what Claude Code's settings say, and Claude Code's own `claude`, on the PATH or bundled in its extension.
  const home = homedir()
  const claude = () => claudeCommand(vscode.extensions.getExtension('anthropic.claude-code')?.extensionPath)

  /** Reads Claude Code's settings and shows the Connect screen that fits this window. */
  async function checkConnection(): Promise<string> {
    const { isConnected, isPluginOn } = await connectionOf(home)
    const connection =
      vscode.env.remoteName !== undefined
        ? 'remote'
        : !vscode.env.appName.startsWith('Visual Studio Code')
          ? 'otherEditor'
          : isConnected
            ? isPluginOn
              ? 'both'
              : 'connected'
            : isPluginOn
              ? 'viewer'
              : 'offer'
    await setContext(CONNECTION_KEY, connection === 'both' ? 'connected' : connection)
    return connection
  }

  /** Connect, from WAITING's button: C2 once its check passes; C3 if anything fails, its changes taken back out. */
  const connectNow = alone(async () => {
    try {
      const command = claude()
      if (command === undefined) throw new Error(NO_CLAUDE)
      await connect(command, home, await launcher)
      void vscode.window.showInformationMessage(CONNECTED)
    } catch (error) {
      log.appendLine(`${stamp()} Connect failed: ${reasonOf(error)}`)
      const failed = `Captain’s Log couldn’t connect: ${reasonOf(error)}. Connect took its two changes back out.`
      void vscode.window.showErrorMessage(failed, 'Show details', 'Try again').then(picked => {
        if (picked === 'Show details') log.show()
        if (picked === 'Try again') void connectNow()
      })
    }
    await checkConnection()
  })

  /** Disconnect, from WAITING's ⋯ menu or the Command Palette: VS Code's confirm first (C5). */
  const disconnectNow = alone(async () => {
    const button = 'Disconnect'
    const detail =
      'Its tools and its allow rule come out of your Claude Code settings. Conversations already open keep the tools ' +
      'until they end.'
    const picked = await vscode.window.showWarningMessage(
      'Disconnect Captain’s Log from Claude Code?',
      { modal: true, detail },
      button,
    )
    if (picked !== button) return
    try {
      const command = claude()
      if (command === undefined) throw new Error(NO_CLAUDE)
      await disconnect(command, home)
    } catch (error) {
      log.appendLine(`${stamp()} Disconnect failed: ${reasonOf(error)}`)
      void vscode.window.showErrorMessage(`Disconnect failed: ${reasonOf(error)}`)
    }
    await checkConnection()
  })

  // At start, the plugin on as well as the connection gets C6's warning.
  void checkConnection().then(connection => {
    if (connection !== 'both') return
    void vscode.window.showWarningMessage(BOTH_ON, 'Disconnect').then(picked => {
      if (picked === 'Disconnect') void disconnectNow()
    })
  })

  // The ANSWER view: its webview once VS Code resolves it, and whether its script has said it's listening.
  let page: vscode.WebviewView | undefined
  let isListening = false
  /** A card to bring into view once the page listens: a WAITING row pressed before the view was resolved. */
  let revealing: string | undefined

  function postTo(target: vscode.WebviewView, message: ToPage): void {
    target.webview.postMessage(message).then(undefined, (error: unknown) => {
      log.appendLine(`${stamp()} Posting ${message.type} to the Answer view failed: ${String(error)}`)
    })
  }

  /** The cards as the last read found them, to the page if there is one and a read has applied. */
  function post(): void {
    if (page !== undefined && hasRead) postTo(page, { type: 'model', model: cardsOf(found, project(), local) })
  }

  function flushReveal(): void {
    if (revealing === undefined || page === undefined || !isListening) return
    postTo(page, { type: 'reveal', id: revealing })
    revealing = undefined
  }

  // Only the newest-started read's result is applied. A failed read keeps what the last good read showed.
  const reads = newest()
  /**
   * Reads the switch and the open decisions within it once, and feeds the WAITING rows, words and toggle, the badge and
   * the ANSWER cards from what it found.
   */
  async function read(): Promise<void> {
    const ticket = reads.start()
    const from = main
    const root = project()
    try {
      const next = await readWaiting(from, root)
      if (!reads.isCurrent(ticket)) return
      for (const { folder, reason } of next.skipped) {
        log.appendLine(`${stamp()} Reading ${folder} failed, so what waits there isn't counted: ${reason}`)
      }
      // The switch flipped, as in the plugin's pane, or this window's project changed: the history follows it too.
      const hasMoved = hasRead && !samePlace(found.place, next.place)
      found = next
      hasRead = true
      // A press's result is kept while its decision is listed anywhere, hidden by the switch or not.
      forget(local, found.everywhere)
      const shown = viewOf(found, root)
      rows = shown.rows
      view.badge = shown.badge
      view.description = shown.description
      void setContext(SCOPE_KEY, shown.toggle)
      changed.fire()
      post()
      if (hasMoved) void readHistory()
    } catch (error) {
      log.appendLine(`${stamp()} Reading ${from} failed: ${reasonOf(error)}`)
    }
  }

  /**
   * Keeps what a press found for its card, then shows it: an answer linked here or elsewhere by a read, which finds the
   * answer file, the press's own answer standing in should that read fail; a decision found closed by the cards as they
   * are, since a read would take it off the list; a failure by its reason in the log, the buttons staying.
   */
  async function settle(entry: DecisionEntry, outcome: Outcome): Promise<void> {
    if (outcome.kind === 'failed') log.appendLine(`${stamp()} The answer to ${entry.id} wasn't recorded: ${outcome.reason}`)
    if (outcome.kind === 'answered' || outcome.kind === 'lost' || outcome.kind === 'closed-before') local.set(entry.id, outcome)
    if (outcome.kind === 'answered' || outcome.kind === 'lost') await read()
    post()
  }

  /**
   * Records the owner's words as the answer to `entry`, the decision as the last read found it. `settle` logs a
   * failure with its reason and keeps the buttons; it shows answered, lost and closed-before on the card.
   */
  async function answer(entry: DecisionEntry, words: Words): Promise<void> {
    await settle(entry, await press(entry, words))
  }

  /** A message from the page: checked against the last read, then a press, or the page saying it listens. */
  async function received(from: vscode.WebviewView, raw: unknown): Promise<void> {
    const message = messageFrom(raw, found.entries)
    if (message === null) {
      log.appendLine(`${stamp()} Refused a message from the Answer view: ${JSON.stringify(raw)?.slice(0, 200)}`)
      // A refused press, as on a card the switch hid since, gets its card's buttons back.
      const id = namedId(raw)
      if (id !== null) postTo(from, { type: 'settled', id })
      return
    }
    if (message.type === 'ready') {
      if (from !== page) return
      isListening = true
      post()
      flushReveal()
      return
    }
    // `messageFrom` found the id in this same list.
    const entry = found.entries.find(e => e.id === message.id) as DecisionEntry
    const words: Words = message.type === 'option' ? { option: message.index } : { typed: message.text }
    try {
      await answer(entry, words)
    } finally {
      postTo(from, { type: 'settled', id: entry.id })
    }
  }

  const media = vscode.Uri.joinPath(context.extensionUri, 'media')
  const answerProvider: vscode.WebviewViewProvider = {
    resolveWebviewView(resolved) {
      page = resolved
      isListening = false
      const { webview } = resolved
      webview.options = { enableScripts: true, localResourceRoots: [media] }
      webview.html = pageOf({
        title: 'Answer',
        cspSource: webview.cspSource,
        nonce: nonceOf(),
        script: webview.asWebviewUri(vscode.Uri.joinPath(media, 'answer.js')).toString(),
        style: webview.asWebviewUri(vscode.Uri.joinPath(media, 'answer.css')).toString(),
      })
      const listening = [
        webview.onDidReceiveMessage(raw => void received(resolved, raw)),
        resolved.onDidChangeVisibility(() => {
          if (resolved.visible) void read()
          // A collapsed view's page is rebuilt when shown again; its `ready` then delivers a reveal queued meanwhile.
          if (!resolved.visible && page === resolved) isListening = false
        }),
      ]
      resolved.onDidDispose(() => {
        for (const d of listening) d.dispose()
        if (page === resolved) {
          page = undefined
          isListening = false
        }
      })
      post()
    },
  }

  // The HISTORY view: its webview once VS Code resolves it, and its state: the closed decisions its last read found and
  // the page shown. Only this view reads the closed decisions, and only while it shows: they grow without bound, each a
  // file. Collapsed or hidden, it lets its history go; shown again, it reads afresh and opens on the newest page, as the
  // pane's history does on each open.
  let history: vscode.WebviewView | undefined
  const shownHistory = historyState()

  /**
   * The history's page as the last read found it, to the page if there is one and a read has applied; and whether it
   * lists anything, which shows or hides Clear history.
   */
  function postHistory(): void {
    void setContext(HAS_HISTORY_KEY, (shownHistory.listed()?.entries.length ?? 0) > 0)
    const model = shownHistory.model()
    if (history === undefined || model === null) return
    const message: ToHistoryPage = { type: 'model', model }
    history.webview.postMessage(message).then(undefined, (error: unknown) => {
      log.appendLine(`${stamp()} Posting ${message.type} to the History view failed: ${String(error)}`)
    })
  }

  /** Reads the closed decisions within the switch once, if the History view shows, and draws its page from them. */
  async function readHistory(): Promise<void> {
    const ticket = shownHistory.reading()
    if (ticket === null) return
    const from = main
    try {
      const listed = await readHistoryIn(from, project())
      if (shownHistory.applied(listed, ticket)) postHistory()
    } catch (error) {
      log.appendLine(`${stamp()} Reading the history in ${from} failed: ${reasonOf(error)}`)
    }
  }

  /** A message from the History page: the page either side, or the page saying it listens. */
  function historyReceived(from: vscode.WebviewView, raw: unknown): void {
    const message = historyMessageFrom(raw)
    if (message === null) {
      log.appendLine(`${stamp()} Refused a message from the History view: ${JSON.stringify(raw)?.slice(0, 200)}`)
      return
    }
    if (from !== history) return
    if (message.type !== 'ready') shownHistory.turn(message.type)
    postHistory()
  }

  const historyProvider: vscode.WebviewViewProvider = {
    resolveWebviewView(resolved) {
      history = resolved
      shownHistory.shown()
      const { webview } = resolved
      webview.options = { enableScripts: true, localResourceRoots: [media] }
      webview.html = pageOf({
        title: 'History',
        cspSource: webview.cspSource,
        nonce: nonceOf(),
        script: webview.asWebviewUri(vscode.Uri.joinPath(media, 'history.js')).toString(),
        style: webview.asWebviewUri(vscode.Uri.joinPath(media, 'history.css')).toString(),
      })
      const listening = [
        webview.onDidReceiveMessage(raw => historyReceived(resolved, raw)),
        resolved.onDidChangeVisibility(() => {
          if (history !== resolved) return
          if (resolved.visible) {
            shownHistory.shown()
            void readHistory()
          } else {
            shownHistory.hidden()
            postHistory()
          }
        }),
      ]
      resolved.onDidDispose(() => {
        for (const d of listening) d.dispose()
        if (history === resolved) {
          history = undefined
          shownHistory.hidden()
          postHistory()
        }
      })
      void readHistory()
    },
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  function readSoon(): void {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      void readAll()
    }, SETTLE_MS)
  }
  context.subscriptions.push({ dispose: () => clearTimeout(timer) })

  // The two watchers and their listeners: the main folder's own, and the one inside it, made afresh when the main folder
  // is made; both replaced when the setting names another main folder.
  let watchingMade: vscode.Disposable[] = []
  let watchingInside: vscode.Disposable[] = []
  context.subscriptions.push({ dispose: () => [...watchingMade, ...watchingInside].forEach(d => d.dispose()) })

  /**
   * Watches inside the main folder: in every project's folder, its decisions and answers, and its `.scope.json`, named
   * apart since it starts with a dot, so a flip of the switch in the plugin's pane flips the side bar. The pattern has a
   * folder segment, so VS Code watches recursively (its API reference: a pattern with path segments is watched
   * recursively), and a project's folder made later reports its files too.
   */
  function watchInside(): void {
    for (const d of watchingInside) d.dispose()
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(main), '*/{*.json,.scope.json}'),
    )
    watchingInside = [watcher, watcher.onDidCreate(readSoon), watcher.onDidChange(readSoon), watcher.onDidDelete(readSoon)]
  }

  /**
   * Watches the main folder itself, from its parent, then inside it. A folder not made yet is watched only some time
   * after it's made (VS Code's API reference: "monitored with a delay until created"), and nothing reads on a timer, so
   * the plugin's first decision, written as it makes the folder, would go unseen. So the main folder's own appearance
   * makes the watch inside afresh, on a folder that now exists, and reads everything; its removal reads everything too.
   */
  function watch(): void {
    for (const d of watchingMade) d.dispose()
    const made = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(dirname(main)), basename(main)),
      false,
      true,
      false,
    )
    const appeared = () => {
      watchInside()
      readSoon()
    }
    watchingMade = [made, made.onDidCreate(appeared), made.onDidDelete(readSoon)]
    watchInside()
  }

  /**
   * Watches the main folder, then reads it, so a decision raised while the read runs still fires an event. The history
   * is read only if its view shows.
   */
  async function start(): Promise<void> {
    watch()
    await readAll()
  }

  /** Every view reads again: the WAITING rows, the badge and the cards, and the history if it shows. */
  async function readAll(): Promise<void> {
    await Promise.all([read(), readHistory()])
  }

  // The switch's writes, one at a time: `writeScope` doesn't queue them, so each is awaited before the next begins.
  let switching: Promise<void> = Promise.resolve()
  /**
   * Sets this project's switch to `scope` in its folder's `.scope.json`, the file the plugin's pane reads too, then
   * every view reads again and follows the file. A write that fails is logged and said, and the views keep what the file
   * says.
   */
  function switchTo(scope: Scope): Promise<void> {
    switching = switching.then(async () => {
      const root = project()
      // The toggle shows only in a window with a folder open, which has a project.
      if (root === undefined) return
      try {
        await writeScope(projectFolder(main, root), scope)
      } catch (error) {
        log.appendLine(`${stamp()} The switch to ${scope} wasn't saved: ${reasonOf(error)}`)
        void vscode.window.showErrorMessage(`The switch wasn't saved: ${reasonOf(error)}`)
      }
      await readAll()
    })
    return switching
  }

  /**
   * Clear history: VS Code's modal warning names the closed decisions the history lists as it opens. Delete reads the
   * switch again and removes exactly those, every answer file and claim before any decision file, if it hasn't moved;
   * if it has, nothing, as the pane does, and the history reads the new list for the owner to clear. The history then
   * shows empty, and every view reads again. One clear at a time, greyed from the press till it ends; a clear that
   * stops is logged and said, and the next read shows what's left.
   */
  const clearHistory = alone(async () => {
    const listed = shownHistory.listed()
    // Clear history shows only while the history lists something.
    if (listed === null) return
    await setContext(CLEARING_KEY, true)
    try {
      const { message, detail, button } = clearPrompt(listed.entries.length)
      const picked = await vscode.window.showWarningMessage(message, { modal: true, detail }, button)
      if (picked !== button) return
      try {
        await clearClosed(toClear(listed, await placeOf(main, project())))
        shownHistory.cleared()
        postHistory()
      } catch (error) {
        log.appendLine(`${stamp()} Clearing ${listed.entries.length} closed decisions failed: ${reasonOf(error)}`)
        void vscode.window.showErrorMessage(`Clear history failed: ${reasonOf(error)}`)
      }
      await readAll()
    } finally {
      await setContext(CLEARING_KEY, false)
    }
  })

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ANSWER_VIEW, answerProvider),
    vscode.window.registerWebviewViewProvider(HISTORY_VIEW, historyProvider),
    // A WAITING row brings its card into view: the ANSWER view is shown, resolved first if it wasn't, then told.
    vscode.commands.registerCommand(REVEAL, async (id: unknown) => {
      if (typeof id !== 'string') return
      revealing = id
      await vscode.commands.executeCommand(`${ANSWER_VIEW}.focus`)
      flushReveal()
    }),
    // The WAITING view's toggle: This project or All projects, the one offered being the scope not shown.
    vscode.commands.registerCommand(SHOW_THIS_PROJECT, () => switchTo('project')),
    vscode.commands.registerCommand(SHOW_ALL_PROJECTS, () => switchTo('all')),
    // The HISTORY view's trash action.
    vscode.commands.registerCommand(CLEAR_HISTORY, clearHistory),
    vscode.commands.registerCommand(CONNECT, connectNow),
    vscode.commands.registerCommand(DISCONNECT, disconnectNow),
    view.onDidChangeVisibility(e => {
      if (!e.visible) return
      void read()
      void checkConnection()
    }),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (!e.affectsConfiguration(`${SECTION}.${SETTING}`)) return
      // The old folder's rows, count, words, toggle, cards and history go at once, so a new folder that can't be read
      // never shows them.
      rows = []
      found = { ...found, entries: [], everywhere: [], elsewhere: 0 }
      local.clear()
      view.badge = undefined
      view.description = undefined
      void setContext(SCOPE_KEY, 'none')
      changed.fire()
      post()
      shownHistory.cleared()
      postHistory()
      main = settled()
      launcher = install()
      void start()
    }),
    // A folder added or removed can change which project is this window's: its folder, its switch and the rows' order.
    vscode.workspace.onDidChangeWorkspaceFolders(() => void readAll()),
  )

  return start()
}

/** Nothing of its own to stop: everything `activate` made is in `context.subscriptions`, which VS Code disposes. */
export function deactivate(): void {}
