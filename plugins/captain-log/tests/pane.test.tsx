import { expect, mock, test } from 'claude-code/testing'
import type { FoundElement, TestBody } from 'claude-code/testing'
import type { CommandSpec, On } from 'claude-code'
import { afterRead, registerPane, startPane, toWaiting } from '../hooks/pane'

const FOLDER = '/test/decisions'
const ROOT = '/projects/my-app'
/** The world's session's project folder: its root's last part, inside FOLDER. */
const PROJECT = `${FOLDER}/my-app`
/** Another project's folder, beside this one's. */
const OTHER = `${FOLDER}/other`
const NOW = Date.parse('2026-11-28T09:00:00.000Z')
const withFolder = { options: { decisions_folder: FOLDER } }
const START = { cwd: ROOT, surface: 'vscode', isInteractive: true } as const
const SURFACES = ['terminal', 'desktop', 'vscode'] as const

type Engine = Parameters<TestBody>[0]

/**
 * The world beneath the plugin, in memory: a file system with `ln` and `rm`
 * as the shell has them, one session, and what the plugin shows. Nothing here
 * touches a disk.
 */
function world(on: On) {
  const files = new Map<string, string>()
  const opened: string[] = []
  const status: (string | undefined)[] = []
  const turns: string[] = []
  const logs: string[] = []
  const commands: CommandSpec[] = []
  /** Every command the plugin ran, as its argv. */
  const runs: string[][] = []
  /** The open panes, each with whether a surface draws it, as `$.ui.panes()` reports them. */
  const panes = new Map<string, boolean>()
  /** What the plugin asked the engine to draw again. */
  const invalidated: string[] = []
  /** Every file the plugin read, by its path, in order. */
  const reads: string[] = []
  /** Set, an answer given elsewhere lands at the moment this window links: after its check, before its link. */
  const race = { words: null as string | null }
  const knobs = {
    /** Whether a surface draws the pane when it's opened. */
    isPlaced: true,
    /** Reads of the folder still to fail, as a folder that can't be listed does. */
    listFails: 0,
    /** Set, the next listing of this folder fails, as a folder that can't be listed does; the others list. */
    listFailsOf: null as string | null,
    /** Set, the next `ln` fails this way with no answer file there. */
    linkFails: null as { exitCode: number; stderr: string } | null,
    /** Why an open no surface draws isn't drawn: an unasked one in a narrow terminal, or any with no surface. */
    reason: 'the terminal is narrower than 144 columns',
    /** Whether a drawn pane is the front one, or a tab behind another. */
    isShown: true,
    /** Whether the plugin's asks to draw again reach the kit, which then draws each mounted site again. */
    isRedrawn: false,
    links: 0,
    /** Set, the next `rm` or `mv` fails this way and changes nothing. */
    runFails: null as { cmd: 'rm' | 'mv'; stderr: string } | null,
  }
  /** The session's root: where it started, or where a `/cd` or the host's change of directory took it since. */
  const session = { root: ROOT }
  mock.env(on, { HOME: '/home/owner' })
  const clock = mock.clock(on, { now: NOW })
  on('fs.exists', (_, e) => ({ value: [...files.keys()].some(p => p === e.path || p.startsWith(`${e.path}/`)) }))
  // As a disk lists: a file refused, a missing folder refused, a folder holding files below it an entry of kind `dir`.
  on('fs.list', (_, e) => {
    if (knobs.listFails > 0 || knobs.listFailsOf === e.path) {
      if (knobs.listFails > 0) knobs.listFails -= 1
      else knobs.listFailsOf = null
      return { deny: `EACCES: ${e.path}` }
    }
    if (files.has(e.path)) return { deny: `ENOTDIR: ${e.path}` }
    if (![...files.keys()].some(p => p.startsWith(`${e.path}/`))) return { deny: `ENOENT: ${e.path}` }
    return { value: childrenOf(files, e.path) }
  })
  on('fs.read', (_, e) => {
    reads.push(e.path)
    const text = files.get(e.path)
    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  // `ln <source> <target>` refuses a target that exists, a missing source and
  // any flag; `rm -f` never fails; `mv` refuses a missing source and replaces
  // the target. Flags come before `--`.
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const [cmd, ...args] = e.argv
    const done = (exitCode: number, stderr = '') => ({ value: { exitCode, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    const end = args.indexOf('--')
    const operands = end < 0 ? args.filter(a => !a.startsWith('-')) : args.slice(end + 1)
    if (cmd === 'ln') {
      knobs.links += 1
      if (args.length !== 2 || args.some(a => a.startsWith('-'))) return done(64, 'usage: ln source_file target_file')
      const [from, to] = args as [string, string]
      if (knobs.linkFails !== null) {
        const { exitCode, stderr } = knobs.linkFails
        knobs.linkFails = null
        return done(exitCode, stderr)
      }
      if (race.words !== null) files.set(to, JSON.stringify({ shape: 1, answer: race.words, answeredAt: '2026-11-28T08:59:59.000Z' }))
      if (!files.has(from)) return done(1, `ln: ${from}: No such file or directory`)
      if (files.has(to)) return done(1, `ln: ${to}: File exists`)
      files.set(to, files.get(from)!)
      return done(0)
    }
    const failing = knobs.runFails
    if (failing !== null && failing.cmd === cmd) {
      knobs.runFails = null
      return done(1, failing.stderr)
    }
    if (cmd === 'rm') {
      for (const p of operands) files.delete(p)
      return done(0)
    }
    if (cmd === 'mv' && operands.length === 2) {
      const [from, to] = operands as [string, string]
      if (!files.has(from)) return done(1, `mv: ${from}: No such file or directory`)
      files.set(to, files.get(from)!)
      files.delete(from)
      return done(0)
    }
    return done(127, `${cmd}: not in this world`)
  })
  on('session.id', () => ({ value: 'S-here' }))
  on('session.root', () => ({ value: session.root }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__captain-log__${e.name}` } }))
  on('command.register', (_, e) => {
    commands.push(e)
    return { value: { command: e.name } }
  })
  on('command.run', () => ({ text: '' }))
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })
  on('ui.open', (_, e) => {
    opened.push(e.id)
    // An open no surface draws stays open, undrawn, until one can.
    panes.set(e.id, (panes.get(e.id) ?? false) || knobs.isPlaced)
    return { value: panes.get(e.id) ? { isPlaced: true as const } : { isPlaced: false as const, reason: knobs.reason } }
  })
  on('ui.close', (_, e) => {
    panes.delete(e.id)
    return { value: undefined }
  })
  on('ui.panes', () => ({
    value: [...panes].map(([id, isPlaced]) => ({ id, title: "Captain's Log", isShown: isPlaced && knobs.isShown, isFocused: false, isPlaced })),
  }))
  on('ui.invalidate', (_, e, next) => {
    invalidated.push(`${e.event} with the pane ${panes.get('captain-log') ? 'drawn' : 'not drawn'}`)
    return knobs.isRedrawn ? next(e) : { value: undefined }
  })
  on('ui.status', (_, e) => {
    status.push(e.text)
    return { value: undefined }
  })
  on('classic.SessionStart', () => ({}))
  on('prompt.submit', (_, e) => {
    turns.push(e.text)
    return { text: e.text }
  })
  /** A surface now draws the pane, as when the terminal is widened. */
  const place = (id: string) => panes.has(id) && panes.set(id, true)
  return { files, opened, status, turns, logs, commands, runs, panes, invalidated, reads, place, clock, race, knobs, session }
}

type World = ReturnType<typeof world>

/**
 * A folder's entries as a disk lists them, as store.test.ts's world lists them: each file directly in it, and each
 * folder holding files below it, by name. Newest first, the reverse of the order they were written, so the store's own
 * order shows.
 */
function childrenOf(files: Map<string, string>, path: string) {
  const kinds = new Map<string, 'file' | 'dir'>()
  for (const p of [...files.keys()].reverse()) {
    if (!p.startsWith(`${path}/`)) continue
    const rest = p.slice(path.length + 1)
    const name = rest.split('/')[0]!
    if (!kinds.has(name)) kinds.set(name, rest.includes('/') ? 'dir' : 'file')
  }
  return [...kinds].map(([name, kind]) => ({ name, kind, size: 1, mtimeMs: 0, isLink: false }))
}

/** A decision another session raised, as its file on disk, in this project's folder unless `folder` names another. */
function raised(w: World, id: string, lane: string, minutesAgo: number, more: Record<string, unknown> = {}, folder = PROJECT) {
  w.files.set(
    `${folder}/${id}.json`,
    JSON.stringify({
      shape: 1,
      id,
      project: ROOT,
      lane,
      sessionId: `S-${lane}`,
      raisedAt: new Date(w.clock.now() - minutesAgo * 60_000).toISOString(),
      question: `${lane}: Ship it?`,
      options: [
        { label: 'Hold it', changes: 'It waits a week.' },
        { label: 'Ship it', changes: 'It goes out today.' },
      ],
      recommended: 'Ship it',
      status: 'open',
      ...more,
    }),
  )
}

const answered = (w: World, id: string, words: string, folder = PROJECT) =>
  w.files.set(`${folder}/${id}.answer.json`, JSON.stringify({ shape: 1, answer: words, answeredAt: '2026-11-28T08:30:00.000Z' }))

/** This project's switch file, as either surface writes it: `{"shape": 1, "scope": …}` in its folder. */
const SCOPE_FILE = `${PROJECT}/.scope.json`

/** This project's switch set to `scope` in its folder, as the side bar's flip or the pane's leaves it. */
const switched = (w: World, scope: 'all' | 'project') => w.files.set(SCOPE_FILE, `${JSON.stringify({ shape: 1, scope }, null, 2)}\n`)

/** Three options, the recommended one second in the lane's order. */
const THREE_OPTIONS = {
  options: [
    { label: 'First', changes: 'a.' },
    { label: 'Second', changes: 'b.' },
    { label: 'Third', changes: 'c.' },
  ],
  recommended: 'Second',
}

/**
 * A press on a drawn pane that loses the race: "Hold it", given elsewhere,
 * lands after this window's check and before its link.
 */
async function pressLosing(w: World, ui: { press: (target: { key: string }) => Promise<unknown> }, key: string) {
  w.race.words = 'Hold it'
  await ui.press({ key })
  w.race.words = null
}

/**
 * The pane as the owner left it: closed with its ✕ while it listed `ids`. The
 * ✕ is the panel's own and the kit raises no person's close, so the hide is
 * the stored value a session would hold; the first write of it (Show) takes
 * over.
 */
function hidden(on: On, ids: string[]) {
  let isSeeded = true
  on('state.set', (_, e, next) => {
    if (e.plugin === 'captain-log' && e.key === 'seenAtHide') isSeeded = false
    return next(e)
  })
  on('state.get', (_, e, next) =>
    isSeeded && e.plugin === 'captain-log' && e.key === 'seenAtHide' ? { value: { value: ids, version: 1 } } : next(e),
  )
}

/** Starts the session and lets its first read of the folder run. */
async function started($: Engine, w: World) {
  await $.session.start(START)
  await w.clock.advance(0)
}

const PANE = {
  plugin: 'captain-log',
  component: 'Pane',
  requestId: 'captain-log',
  props: { title: "Captain's Log", isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const BAND = {
  plugin: 'captain-log',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 6, bodyColumns: 80, scroll: { offset: 0, bodyRows: 6 }, view: {}, rows: [] },
} as const

const DIALOG = {
  plugin: 'captain-log',
  component: 'AskUserQuestion',
  props: { tool: 'AskUserQuestion', questions: [] as unknown[] },
} as const

const CAPTAIN_LOG = {
  command: 'captain-log',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 120 },
} as const

const texts = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => t.text)

const boxes = async (ui: { findAll: (q: { type: string }) => Promise<FoundElement[]> }) => ui.findAll({ type: 'Box' })

/** The pane's colours the tests look for: the theme's names, and the one raw amber. */
const COUNT = 'suggestion'
const GROUND = 'userMessageBackground'
const PICK_EDGE = 'suggestion'
const ANSWERED_EDGE = 'success'
const LOST_EDGE = '#CCA700'

/** A border's width in cells: one on the terminal, a hairline that takes none elsewhere. */
const BORDER_CELLS = { terminal: 1, desktop: 0, vscode: 0 } as const

/** "Nov 28, 06:00" as this machine's own calendar spells it, the pane's date to check against. */
function calendar(iso: string): string {
  const format = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const part = Object.fromEntries(format.formatToParts(new Date(iso)).map(p => [p.type, p.value]))
  return `${part.month} ${part.day}, ${part.hour}:${part.minute}`
}

/** One line per row, so a text's rows above a dialog are its line count. */
const lines = (n: number) => 'abcdefghijklmnopqrstuvwxyz'.slice(0, n).split('').join('\n')

/** The theme's names the pane gives its main words and its other words, PAINT's `text` and `secondary`. */
const TEXT = 'text'
const SECONDARY = 'inactive'

/** A world whose plugin's asks to draw again reach the kit, as a change of view needs. */
function redrawing(on: On): World {
  const w = world(on)
  w.knobs.isRedrawn = true
  return w
}

/** How often a read opened `id`'s answer file: only a read that keeps closed decisions opens a closed one's. */
const closedReads = (reads: readonly string[], id = 'c1') => reads.filter(p => p === `${PROJECT}/${id}.answer.json`).length

/** An ISO time `minutes` before the start. */
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

/** The owner's answer to `id`, given `minutesAgo` minutes before the start. */
const answeredAgo = (w: World, id: string, words: string, minutesAgo: number, folder = PROJECT) =>
  w.files.set(`${folder}/${id}.answer.json`, JSON.stringify({ shape: 1, answer: words, answeredAt: ago(minutesAgo) }))

/** `id`'s file closed by its lane now, as close_decision writes it, from the clock. */
function closedNow(w: World, id: string, folder = PROJECT) {
  const file = JSON.parse(w.files.get(`${folder}/${id}.json`)!)
  w.files.set(`${folder}/${id}.json`, JSON.stringify({ ...file, status: 'closed', closedAt: new Date(w.clock.now()).toISOString() }))
}

/** Three options in the lane's order, which neither the alphabet's nor the recommended-first order is. */
const UNSORTED = {
  options: [
    { label: 'Ship it', changes: 'It goes out today.' },
    { label: 'Hold it', changes: 'It waits a week.' },
    { label: 'Ask again', changes: 'It comes back tomorrow.' },
  ],
  recommended: 'Hold it',
}

/**
 * One closed decision of each kind, each raised, answered and closed in that
 * order, the newest from another project. Newest first by closing, else
 * answering, else raising: a, b, c, t, d, e. By answering, else raising, as if
 * no file recorded its closing: b, d, e, a, t, c. This project's first: b, c,
 * t, d, e, a.
 */
function closedSix(w: World) {
  // Answered with an option's label, in another project: the other option is the one not picked.
  raised(w, 'a', 'backend', 70, { status: 'closed', closedAt: ago(10), project: '/projects/other' }, OTHER)
  answeredAgo(w, 'a', 'Hold it', 50, OTHER)
  // A typed answer, no option's label: every option is left unpicked, in the lane's order.
  raised(w, 'b', 'infra', 65, { status: 'closed', closedAt: ago(20), ...UNSORTED })
  answeredAgo(w, 'b', 'Ship it, but only to staging', 30)
  // Closed without an answer.
  raised(w, 'c', 'oracle', 60, { status: 'closed', closedAt: ago(30), ...UNSORTED })
  // A typed answer of a label's words with a space after: it picks that option.
  raised(w, 't', 'qa', 75, { status: 'closed', closedAt: ago(35), ...UNSORTED })
  answeredAgo(w, 't', 'Hold it ', 50)
  // Closed before its file recorded when, so ordered by its answer; its one option picked, none is left.
  raised(w, 'd', 'doc-keeper', 80, { status: 'closed', options: [{ label: 'Yes', changes: 'y.' }], recommended: 'Yes' })
  answeredAgo(w, 'd', 'Yes', 40)
  // Closed before its file recorded when, with no answer, so ordered by its raising.
  raised(w, 'e', 'frontend', 45, { status: 'closed' })
}

/** What the history of `closedSix` shows, every text in order. */
const SIX = [
  'History',
  '6',
  'backend',
  `other · ${calendar(ago(70))}`,
  'backend: Ship it?',
  'You answered: “Hold it”',
  `${calendar(ago(50))} · Not picked: Ship it`,
  'infra',
  `my-app · ${calendar(ago(65))}`,
  'infra: Ship it?',
  'You answered: “Ship it, but only to staging”',
  `${calendar(ago(30))} · Not picked: Ship it, Hold it, Ask again`,
  'oracle',
  `my-app · ${calendar(ago(60))}`,
  'oracle: Ship it?',
  'Closed without an answer',
  'Not picked: Ship it, Hold it, Ask again',
  'qa',
  `my-app · ${calendar(ago(75))}`,
  'qa: Ship it?',
  'You answered: “Hold it ”',
  `${calendar(ago(50))} · Not picked: Ship it, Ask again`,
  'doc-keeper',
  `my-app · ${calendar(ago(80))}`,
  'doc-keeper: Ship it?',
  'You answered: “Yes”',
  calendar(ago(40)),
  'frontend',
  `my-app · ${calendar(ago(45))}`,
  'frontend: Ship it?',
  'Closed without an answer',
  'Not picked: Hold it, Ship it',
]

/** A Box's props less its key, to compare one card's frame with another's. */
const frameOf = (box: FoundElement | undefined) => Object.fromEntries(Object.entries(box?.props ?? {}).filter(([p]) => p !== 'key'))

/** Every element as drawn, handlers left out: what an unchanged view must draw again. */
const described = async (ui: { findAll: (q: object) => Promise<FoundElement[]> }) =>
  (await ui.findAll({})).map(({ type, key, props, text }) => ({ type, key, props, text }))

/** The keys of the history cards drawn, in order. */
const historyKeys = async (ui: { findAll: (q: { type: string }) => Promise<FoundElement[]> }) =>
  (await boxes(ui)).filter(b => b.key?.startsWith('history:')).map(b => b.key)

/** Thirty closed decisions, more than a page: their ids, newest first, p00 closed last. */
function closedThirty(w: World): string[] {
  const ids = Array.from({ length: 30 }, (_, i) => `p${String(i).padStart(2, '0')}`)
  for (const [i, id] of ids.entries()) raised(w, id, 'backend', 100 + i, { status: 'closed', closedAt: ago(i + 1) })
  return ids
}

/**
 * The pane's hooks as registerPane registers them, to call directly, since the
 * kit raises no person's ✕; the view set back to what waits first, as the
 * module this file imports outlives each test. `of(name)` gives that event's
 * hooks in registration order: the pane's render hook is the first `ui.render`.
 */
function captured() {
  toWaiting()
  const hooks: { name: string; fn: Function }[] = []
  const capture = ((name: string, a: unknown, b?: unknown) => {
    hooks.push({ name, fn: (typeof a === 'function' ? a : b) as Function })
  }) as unknown as On
  registerPane(capture, { decisions_folder: FOLDER } as never)
  return { of: (name: string) => hooks.filter(h => h.name === name).map(h => h.fn) }
}

/** `$.state` over `stored`, as the engine keeps values: each write a new version. */
function stateOver(stored: Map<string, { value: unknown; version: number }>) {
  return {
    get: async (ref: { key: string }) => stored.get(ref.key) ?? { value: undefined, version: 0 },
    set: async (ref: { key: string }, value: unknown) => {
      const version = (stored.get(ref.key)?.version ?? 0) + 1
      stored.set(ref.key, { value, version })
      return { isSet: true, version }
    },
  }
}

/** The buttons of the waiting view's heading, in the order drawn: History, then the switch's two halves. */
const HEADING_BUTTONS = ['History', 'All projects', 'This project']

/** Every Text of a drawn tree, in order, with its colour. */
function textsOf(node: unknown): { text: string; color: unknown }[] {
  if (node === null || typeof node !== 'object') return []
  const { type, props, children = [] } = node as { type: string; props?: { color?: unknown }; children?: unknown[] }
  if (type === 'Text') return [{ text: children.join(''), color: props?.color }]
  return children.flatMap(textsOf)
}

/** A hold on the fake engine's answers: `reached` once one is held, `release` to let them go. */
type Hold = { reached: Promise<void>; release: () => void }

function holding(): Hold & { held: Promise<void>; reach: () => void } {
  let release = () => {}
  let reach = () => {}
  const held = new Promise<void>(resolve => (release = () => resolve()))
  const reached = new Promise<void>(resolve => (reach = () => resolve()))
  return { held, reached, release, reach }
}

/**
 * Sets the switch of this file's own copy of the pane module back to This project, as a fresh load has it. The engine
 * loads a copy of its own for each test, but the copy this file imports is one for all its tests, `direct()`'s and
 * `captured()`'s, and keeps its switch across them: a test that leaves it on All would start the next on All. The
 * switch is read through the module's own path, from a folder with no switch file, after the view is set back to what
 * waits, so the read takes no history.
 */
async function freshScope(): Promise<void> {
  captured()
  const $ = {
    state: stateOver(new Map()),
    fs: {
      read: async (path: string) => {
        throw new Error(`ENOENT: ${path}`)
      },
    },
    session: { root: async () => ROOT },
    ui: { invalidate: () => undefined, log: () => undefined, status: () => undefined },
  }
  await afterRead($ as never)
}

/**
 * The pane's hooks called directly over a folder of one closed decision,
 * answered, beside another project's closed decision, on This project: its
 * reads logged, its listings held while `hold` is, the reads of one file while
 * `holdRead` is, its commands held while `holdRuns` is, and a Button drawn as a
 * component, so the handler of a button drawn is in hand.
 */
async function direct() {
  const files = new Map([
    [
      `${PROJECT}/c1.json`,
      JSON.stringify({
        shape: 1,
        id: 'c1',
        project: ROOT,
        lane: 'backend',
        sessionId: 'S-backend',
        raisedAt: ago(60),
        question: 'Ship?',
        options: [{ label: 'Ship it', changes: 'y.' }],
        recommended: 'Ship it',
        status: 'closed',
        closedAt: ago(30),
      }),
    ],
    [`${PROJECT}/c1.answer.json`, JSON.stringify({ shape: 1, answer: 'Ship it', answeredAt: ago(40) })],
    [
      `${OTHER}/c2.json`,
      JSON.stringify({
        shape: 1,
        id: 'c2',
        project: '/projects/other',
        lane: 'infra',
        sessionId: 'S-infra',
        raisedAt: ago(50),
        question: 'Hold?',
        options: [{ label: 'Hold it', changes: 'h.' }],
        recommended: 'Hold it',
        status: 'closed',
        closedAt: ago(20),
      }),
    ],
  ])
  const reads: string[] = []
  const runs: string[][] = []
  const logs: string[] = []
  /** Listings of a folder still to fail, as a folder that can't be listed does. */
  const knob = { failLists: 0 }
  let lists = holding()
  lists.release()
  let fileRead = { path: null as string | null, ...holding() }
  let runHeld: Promise<void> = Promise.resolve()
  let buttons: { label: string; onPress: () => Promise<void> }[] = []
  let tree: unknown = null
  function Button(props: { label: string; onPress: () => Promise<void> }) {
    buttons.push(props)
    return { type: 'Button', props: { label: props.label } }
  }
  const $ = {
    state: stateOver(new Map()),
    fs: {
      exists: async (path: string) => [...files.keys()].some(p => p === path || p.startsWith(`${path}/`)),
      list: async (path: string) => {
        lists.reach()
        await lists.held
        if (knob.failLists > 0) {
          knob.failLists -= 1
          throw new Error(`EACCES: ${path}`)
        }
        return childrenOf(files, path)
      },
      // A held read answers late, with the text the file held when it began.
      read: async (path: string) => {
        reads.push(path)
        const text = files.get(path)
        if (path === fileRead.path) {
          fileRead.reach()
          await fileRead.held
        }
        if (text === undefined) throw new Error(`ENOENT: ${path}`)
        return text
      },
      write: async (path: string, text: string) => {
        files.set(path, text)
      },
    },
    // `rm` removes every path after `--`; `mv -f -- <from> <to>` renames.
    process: {
      run: async (argv: string[]) => {
        await runHeld
        runs.push([...argv])
        const operands = argv.slice(argv.indexOf('--') + 1)
        if (argv[0] === 'rm') for (const p of operands) files.delete(p)
        if (argv[0] === 'mv') {
          files.set(operands[1]!, files.get(operands[0]!)!)
          files.delete(operands[0]!)
        }
        return { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
      },
    },
    session: { root: async () => ROOT, id: async () => 'S-here' },
    ui: { resolve: () => ({ Box: 'Box', Text: 'Text', Button, Input: 'Input' }), invalidate: () => undefined, log: (text: string) => void logs.push(text), status: () => undefined },
  }
  await freshScope()
  const { of } = captured()
  return {
    reads,
    runs,
    logs,
    knob,
    files,
    /** The labels of the buttons the pane draws now. */
    draw: async () => {
      buttons = []
      tree = await of('ui.render')[0]!($, { ...PANE, surface: 'vscode' })
      return buttons.map(b => b.label)
    },
    /** The texts of the last drawing, each with its colour. */
    texts: () => textsOf(tree),
    /** Presses the button last drawn with `label`: settled once its handler is. */
    press: (label: string) => buttons.find(b => b.label === label)!.onPress(),
    /** A person's ✕ on the pane. */
    close: () => of('ui.close')[0]!($, { id: 'captain-log', origin: { kind: 'person' } }, async () => ({ value: undefined })),
    /** The pane's part of a read of the folder, as after the timer's. */
    read: () => afterRead($ as never),
    /** Holds each listing of a folder from now until released. */
    hold: (): Hold => {
      lists = holding()
      return lists
    },
    /** Holds each read of the file at `path` from now until released. */
    holdRead: (path: string): Hold => {
      fileRead = { path, ...holding() }
      return fileRead
    },
    /** Holds each command run until the returned release is called. */
    holdRuns: () => {
      let release = () => {}
      runHeld = new Promise(resolve => (release = () => resolve()))
      return () => release()
    },
  }
}

test('registers /captain-log to run at once, opens the pane at the start, and /captain-log opens it again', withFolder, async ($, on) => {
  const w = world(on)
  await started($, w)
  expect(w.commands).toEqual([{ name: 'captain-log', description: 'Show the decisions waiting on you', immediate: true }])
  expect(w.opened).toEqual(['captain-log'])
  const ran = await $.command.run(CAPTAIN_LOG)
  expect(w.opened).toEqual(['captain-log', 'captain-log'])
  expect(ran).toMatchObject({ text: "Captain's Log opened." })
  // After each open the strip above the message box asks again whether the pane is drawn.
  expect(w.invalidated).toEqual(['ui.render with the pane drawn', 'ui.render with the pane drawn'])
})

test('the pane lists what waits, recommended option first and marked, on every surface', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd-infra', 'infra', 10)
  raised(w, 'd-backend', 'backend', 50)
  raised(w, 'd-done', 'frontend', 90)
  answered(w, 'd-done', 'Hold it')
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const shown = await texts(ui)
    expect(shown.slice(0, 3)).toEqual(['Waiting on you', '2', 'backend, infra'])
    // Oldest first: frontend's (answered), then backend's, then infra's.
    const questions = shown.filter(t => t.endsWith('Ship it?'))
    expect(questions).toEqual(['frontend: Ship it?', 'backend: Ship it?', 'infra: Ship it?'])
    expect(shown).toContain(`You answered: “Hold it” · ${calendar('2026-11-28T08:30:00.000Z')}`)
    expect(shown).toContain('Answered. It leaves this list once frontend closes it.')
    // Answered elsewhere with no press here: the green card, never the amber one.
    expect((await ui.find({ type: 'Box', key: 'd-done' }))?.props.borderColor).toBe(ANSWERED_EDGE)
    // A waiting card on the theme's message ground, edged with the theme's own border.
    const waitingCard = await ui.find({ type: 'Box', key: 'd-backend' })
    expect(waitingCard?.props).toMatchObject({ borderStyle: 'round', backgroundColor: GROUND })
    expect(waitingCard?.props.borderColor).toBeUndefined()
    // The recommended option is first, primary, and tagged; the answered one has no buttons.
    const first = await ui.find({ type: 'Button', key: 'd-backend:0' })
    expect(first?.props).toMatchObject({ label: 'Ship it', variant: 'primary' })
    expect((await ui.find({ type: 'Button', key: 'd-backend:1' }))?.props).toMatchObject({ label: 'Hold it', variant: 'secondary' })
    expect(shown.filter(t => t === '★ Recommended')).toHaveLength(2)
    expect(await ui.find({ type: 'Button', key: 'd-done:0' })).toBeUndefined()
    await ui.unmount()
  }
})

test('the Recommended tag sits by the recommended button, and each option’s changes under its own button', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const shown = await texts(ui)
  expect(shown.slice(shown.indexOf('★ Recommended'))).toEqual(['★ Recommended', 'It goes out today.', 'It waits a week.'])
  expect((await ui.find({ type: 'Box', key: 'd1:option:0' }))?.text).toBe('Ship it★ RecommendedIt goes out today.')
  expect((await ui.find({ type: 'Box', key: 'd1:option:1' }))?.text).toBe('Hold itIt waits a week.')
  await ui.unmount()
})

test('with no recommendation, no option is boxed or tagged, and all keep the lane’s order as the plain ones', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5, { recommended: undefined })
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await texts(ui)).filter(t => t.includes('Recommended'))).toEqual([])
    expect((await ui.find({ type: 'Box', key: 'd1:option:0' }))?.text).toBe('Hold itIt waits a week.')
    expect((await ui.find({ type: 'Box', key: 'd1:option:0' }))?.props.borderStyle).toBeUndefined()
    expect((await ui.find({ type: 'Button', key: 'd1:0' }))?.props).toMatchObject({ label: 'Hold it', variant: 'secondary', dimColor: true })
    expect((await ui.find({ type: 'Button', key: 'd1:1' }))?.props).toMatchObject({ label: 'Ship it', variant: 'secondary', dimColor: true })
    await ui.unmount()
  }
  const dialog = await $.ui.mount({ ...DIALOG, surface: 'vscode' })
  expect((await texts(dialog)).filter(t => t.includes('Recommended'))).toEqual([])
  expect((await dialog.find({ type: 'Button', key: 'd1:0' }))?.props).toMatchObject({ label: 'Hold it', variant: 'secondary', dimColor: true })
  await dialog.unmount()
})

test('with three options, the recommended one leads and the others keep the lane’s order', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5, THREE_OPTIONS)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const labels = []
  for (const i of [0, 1, 2]) labels.push((await ui.find({ type: 'Button', key: `d1:${i}` }))?.props)
  expect(labels).toMatchObject([
    { label: 'Second', variant: 'primary' },
    { label: 'First', variant: 'secondary' },
    { label: 'Third', variant: 'secondary' },
  ])
  await ui.unmount()
})

test('on All projects, this project first, each group oldest first, and every entry names its project', withFolder, async ($, on) => {
  const w = world(on)
  switched(w, 'all')
  // The other projects' group: two, from two projects, the newer one's folder listed first.
  // 'atlas' sorts before 'my-app' and 'other', so neither group's order is the projects' name order.
  raised(w, 'd-other', 'infra', 50, { project: '/projects/other' }, OTHER)
  raised(w, 'd-atlas', 'oracle', 30, { project: '/projects/atlas' }, `${FOLDER}/atlas`)
  raised(w, 'd-here', 'backend', 10)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const shown = await texts(ui)
  expect(shown.filter(t => t.endsWith('Ship it?'))).toEqual(['backend: Ship it?', 'infra: Ship it?', 'oracle: Ship it?'])
  // Each card's lane in its chip, then its project and when.
  expect(shown.filter(t => t === 'backend' || t === 'infra' || t === 'oracle')).toEqual(['backend', 'infra', 'oracle'])
  expect(shown.filter(t => t.includes(' · '))).toEqual([
    `my-app · ${calendar(new Date(NOW - 10 * 60_000).toISOString())}`,
    `other · ${calendar(new Date(NOW - 50 * 60_000).toISOString())}`,
    `atlas · ${calendar(new Date(NOW - 30 * 60_000).toISOString())}`,
  ])
  await ui.unmount()
})

test('the date is this machine’s, on both sides of midnight, UTC’s and this machine’s, and of the year', withFolder, async ($, on) => {
  const w = world(on)
  const newYear = new Date(2027, 0, 1).getTime()
  const instants = [
    '2026-11-27T23:59:00.000Z',
    '2026-11-28T00:00:00.000Z',
    '2026-11-28T02:59:00.000Z',
    '2026-11-28T03:00:00.000Z',
    new Date(newYear - 60_000).toISOString(),
    new Date(newYear).toISOString(),
  ]
  for (const [i, raisedAt] of instants.entries()) raised(w, `d${i}`, 'backend', 0, { raisedAt })
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await texts(ui)).filter(t => t.includes(' · '))).toEqual(instants.map(iso => `my-app · ${calendar(iso)}`))
  await ui.unmount()
})

test('nothing waiting: the pane says so in one line, and the count goes away', withFolder, async ($, on) => {
  const w = world(on)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await texts(ui)).toEqual(['Waiting on you', 'Nothing is waiting on you in this project.'])
  await ui.unmount()
  expect(w.status.at(-1)).toBeUndefined()
})

test('the heading’s count is what waits, beside the status line’s lanes; an answered decision stays a card, uncounted and unnamed there', withFolder, async ($, on) => {
  const w = world(on)
  switched(w, 'all')
  // Another project's, and the oldest: the status line names infra first, so the heading must too.
  // 'atlas' sorts before 'my-app', so the cards' this-project-first order isn't the projects' name order.
  raised(w, 'd-atlas', 'infra', 50, { project: '/projects/atlas' }, `${FOLDER}/atlas`)
  raised(w, 'd-done', 'frontend', 40)
  answered(w, 'd-done', 'Hold it')
  raised(w, 'd-here', 'backend', 10)
  await started($, w)
  expect(w.status.at(-1)).toBe('2 decisions waiting · infra, backend')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const shown = await texts(ui)
    expect(shown.slice(0, 3)).toEqual(['Waiting on you', '2', 'infra, backend'])
    expect((await boxes(ui)).filter(b => b.props.backgroundColor === COUNT).map(b => b.text)).toEqual(['2'])
    // frontend's answered decision is still listed, this project first.
    expect(shown.filter(t => t.endsWith('Ship it?'))).toEqual(['frontend: Ship it?', 'backend: Ship it?', 'infra: Ship it?'])
    await ui.unmount()
  }
})

test('nothing waiting: no count and no lanes in the heading, the empty line, and an answered decision still listed', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 50)
  answered(w, 'd1', 'Ship it')
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toEqual([
      'Waiting on you',
      'Nothing is waiting on you in this project.',
      'backend',
      `my-app · ${calendar(new Date(NOW - 50 * 60_000).toISOString())}`,
      'backend: Ship it?',
      `You answered: “Ship it” · ${calendar('2026-11-28T08:30:00.000Z')}`,
      'Answered. It leaves this list once backend closes it.',
    ])
    expect((await boxes(ui)).filter(b => b.props.backgroundColor === COUNT)).toEqual([])
    await ui.unmount()
  }
})

test('a lane asking twice is named once, as the status line names it; a lost press leaves the count and the lanes to what still waits', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 50)
  raised(w, 'd2', 'backend', 30)
  raised(w, 'd3', 'infra', 10)
  await started($, w)
  const headings = async () => {
    const seen = []
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      seen.push((await texts(ui)).slice(0, 3))
      await ui.unmount()
    }
    return seen
  }
  const losing = async (key: string) => {
    const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
    await pressLosing(w, pane, key)
    await pane.unmount()
  }
  expect(w.status.at(-1)).toBe('3 decisions waiting · backend, infra')
  expect(await headings()).toEqual(SURFACES.map(() => ['Waiting on you', '3', 'backend, infra']))
  // backend still asks in d2.
  await losing('d1:0')
  expect(w.status.at(-1)).toBe('2 decisions waiting · backend, infra')
  expect(await headings()).toEqual(SURFACES.map(() => ['Waiting on you', '2', 'backend, infra']))
  await losing('d2:0')
  expect(w.status.at(-1)).toBe('1 decision waiting · infra')
  expect(await headings()).toEqual(SURFACES.map(() => ['Waiting on you', '1', 'infra']))
})

test('nothing waiting with only a lost press listed: the empty line, no count, and the amber card', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 50)
  await started($, w)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pressLosing(w, pane, 'd1:0')
  await pane.unmount()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toEqual([
      'Waiting on you',
      'Nothing is waiting on you in this project.',
      'backend',
      `my-app · ${calendar(new Date(NOW - 50 * 60_000).toISOString())}`,
      'backend: Ship it?',
      `Already answered elsewhere: “Hold it” · ${calendar('2026-11-28T08:59:59.000Z')}`,
      'Your press here was not sent.',
    ])
    expect((await boxes(ui)).filter(b => b.props.backgroundColor === COUNT)).toEqual([])
    expect((await ui.find({ type: 'Box', key: 'd1' }))?.props.borderColor).toBe(LOST_EDGE)
    await ui.unmount()
  }
})

test('the recommended option alone sits in the blue-edged box, tagged “★ Recommended”; the others’ buttons line up with its own', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5, THREE_OPTIONS)
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const picked = (await boxes(ui)).filter(b => b.props.borderColor === PICK_EDGE)
    expect(picked.map(b => b.key)).toEqual(['d1:option:0'])
    // The terminal draws whole rows: no part of one, above and below the box or between options.
    const isWhole = surface === 'terminal'
    // A frame with no fill: the frame carries the marking.
    expect(picked[0]?.props).toMatchObject({ borderStyle: 'round', paddingX: 1, paddingY: isWhole ? 0 : 0.5 })
    expect(picked[0]?.props.backgroundColor).toBeUndefined()
    expect((await boxes(ui)).filter(b => b.props.rowGap !== undefined).map(b => b.props.rowGap)).toEqual([isWhole ? 0 : 0.4])
    expect(picked[0]?.text).toBe('Second★ Recommendedb.')
    expect((await texts(ui)).filter(t => t === '★ Recommended')).toHaveLength(1)
    // Lined up with its button: the box's padding plus its border.
    for (const i of [1, 2]) {
      const other = await ui.find({ type: 'Box', key: `d1:option:${i}` })
      expect(other?.props.borderStyle).toBeUndefined()
      expect(other?.props.backgroundColor).toBeUndefined()
      expect(other?.props.paddingX).toBe(Number(picked[0]?.props.paddingX) + BORDER_CELLS[surface])
    }
    await ui.unmount()
  }
})

test('the pane follows the theme: no text but the count’s figure, and no ground, is a raw colour, on every surface', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 40)
  raised(w, 'd2', 'infra', 30)
  raised(w, 'd3', 'oracle', 20, THREE_OPTIONS)
  await started($, w)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pressLosing(w, pane, 'd1:0')
  await pane.unmount()
  answered(w, 'd2', 'Ship it')
  await w.clock.advance(30_000)
  const isRaw = (colour: unknown) => typeof colour === 'string' && colour.startsWith('#')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const drawn = await ui.findAll({ type: 'Text' })
    expect(drawn.filter(t => isRaw(t.props.color) || isRaw(t.props.backgroundColor)).map(t => [t.text, t.props.color])).toEqual([['1', '#FFFFFF']])
    const framed = await boxes(ui)
    expect(framed.filter(b => isRaw(b.props.backgroundColor))).toEqual([])
    // The one raw edge is a lost press's amber.
    expect(framed.filter(b => isRaw(b.props.borderColor)).map(b => b.key)).toEqual(['d1'])
    const colourOf = (text: string) => drawn.filter(t => t.text === text).map(t => t.props.color)
    expect({
      chip: colourOf('backend'),
      asked: colourOf(`my-app · ${calendar(new Date(NOW - 20 * 60_000).toISOString())}`),
      question: colourOf('oracle: Ship it?'),
      tag: colourOf('★ Recommended'),
      picked: colourOf('b.'),
      others: [...colourOf('a.'), ...colourOf('c.')],
      lost: colourOf('Your press here was not sent.'),
      sent: colourOf('Answered. It leaves this list once infra closes it.'),
    }).toEqual({
      chip: ['text'],
      asked: ['inactive'],
      question: ['text'],
      tag: ['text'],
      picked: ['text'],
      others: ['inactive', 'inactive'],
      lost: ['inactive'],
      sent: ['inactive'],
    })
    // A lane's chip is outlined in the theme's border, with no fill; on the terminal, where a
    // border takes a row above and below, the lane is its words alone.
    const lanes = ['backend', 'infra', 'oracle']
    const chips = framed.filter(b => lanes.includes(b.text))
    expect(chips.map(b => [b.text, b.props.borderStyle, b.props.borderColor, b.props.backgroundColor])).toEqual(
      surface === 'terminal' ? [] : lanes.map(lane => [lane, 'round', undefined, undefined]),
    )
    expect(drawn.filter(t => t.text === 'backend').map(t => [t.props.size, t.props.weight])).toEqual([['caption', 'semibold']])
    await ui.unmount()
  }
})

test('only the options not recommended are the quieter grey, in the pane and above a dialog, on every surface', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5, THREE_OPTIONS)
  await started($, w)
  const quiet = [
    { label: 'Second', variant: 'primary', isDim: false },
    { label: 'First', variant: 'secondary', isDim: true },
    { label: 'Third', variant: 'secondary', isDim: true },
  ]
  for (const surface of SURFACES) {
    for (const site of [PANE, DIALOG]) {
      const ui = await $.ui.mount({ ...site, surface })
      const buttons = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('d1:'))
      const drawn = buttons.map(b => ({ label: b.props.label, variant: b.props.variant, isDim: b.props.dimColor === true }))
      // The terminal's dialog keeps one line and no buttons.
      expect(drawn).toEqual(site === DIALOG && surface === 'terminal' ? [] : quiet)
      await ui.unmount()
    }
  }
})

test('a press writes the option’s words as the answer file, once, and the entry shows it', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'd1:0' })
  const file = JSON.parse(w.files.get(`${PROJECT}/d1.answer.json`)!)
  expect(file).toEqual({ shape: 1, answer: 'Ship it', answeredAt: new Date(NOW).toISOString() })
  // This session's temporary file, beside the decision, is linked into place and removed.
  expect(w.runs).toEqual([
    ['ln', `${PROJECT}/d1.answer.S-here.tmp`, `${PROJECT}/d1.answer.json`],
    ['rm', '-f', `${PROJECT}/d1.answer.S-here.tmp`],
  ])
  expect([...w.files.keys()].sort()).toEqual([`${PROJECT}/d1.answer.json`, `${PROJECT}/d1.json`])
  const shown = await texts(ui)
  expect(shown).toContain(`You answered: “Ship it” · ${calendar(new Date(NOW).toISOString())}`)
  expect(await ui.find({ type: 'Button', key: 'd1:0' })).toBeUndefined()
  await ui.unmount()
})

test('a typed answer is sent word for word; an empty one sends nothing', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.input({ key: 'd1:answer', text: '   ' })
  expect(w.files.has(`${PROJECT}/d1.answer.json`)).toBe(false)
  await ui.input({ key: 'd1:answer', text: 'Ship it, but only to staging' })
  expect(JSON.parse(w.files.get(`${PROJECT}/d1.answer.json`)!).answer).toBe('Ship it, but only to staging')
  await ui.unmount()
})

// The engine refuses a whole tree when any text holds a control character, and
// every window draws the answer back.
test('a typed answer drops its control characters, so the pane still draws it', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.input({ key: 'd1:answer', text: '\u001b\u0007\u007f\u009b' })
  expect(w.files.has(`${PROJECT}/d1.answer.json`)).toBe(false)
  await ui.input({ key: 'd1:answer', text: '\u001b[31mShip it\u001b[0m\tnow\r\nthen staging' })
  expect(JSON.parse(w.files.get(`${PROJECT}/d1.answer.json`)!).answer).toBe('[31mShip it[0m\tnow\r\nthen staging')
  expect(await texts(ui)).toContain(`You answered: “[31mShip it[0m\tnow\r\nthen staging” · ${calendar(new Date(NOW).toISOString())}`)
  await ui.unmount()
})

test('two presses at once on one decision link one answer: the first', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await Promise.all([ui.press({ key: 'd1:0' }), ui.press({ key: 'd1:1' })])
  expect(w.knobs.links).toBe(1)
  expect(JSON.parse(w.files.get(`${PROJECT}/d1.answer.json`)!).answer).toBe('Ship it')
  const shown = await texts(ui)
  expect(shown.some(t => t.startsWith('You answered: “Ship it”'))).toBe(true)
  expect(shown.some(t => t.startsWith('Already answered'))).toBe(false)
  await ui.unmount()
})

test('answered elsewhere first: this press sends nothing and shows the first answer', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  // The other window's answer lands after this window's last read.
  answered(w, 'd1', 'Hold it')
  await ui.press({ key: 'd1:0' })
  expect(w.knobs.links).toBe(0)
  expect(JSON.parse(w.files.get(`${PROJECT}/d1.answer.json`)!).answer).toBe('Hold it')
  const shown = await texts(ui)
  expect(shown).toContain(`Already answered elsewhere: “Hold it” · ${calendar('2026-11-28T08:30:00.000Z')}`)
  expect(shown).toContain('Your press here was not sent.')
  expect((await ui.find({ type: 'Box', key: 'd1' }))?.props.borderColor).toBe(LOST_EDGE)
  await ui.unmount()
})

test('two windows pressing at once: the link refuses the second, which keeps the first answer and says so', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pressLosing(w, ui, 'd1:0')
  expect(JSON.parse(w.files.get(`${PROJECT}/d1.answer.json`)!).answer).toBe('Hold it')
  expect([...w.files.keys()].some(p => p.endsWith('.tmp'))).toBe(false)
  const shown = await texts(ui)
  expect(shown.some(t => t.startsWith('Already answered elsewhere: “Hold it”'))).toBe(true)
  expect(shown).toContain('Your press here was not sent.')
  await ui.unmount()
})

test('a press here that lost reads “elsewhere” in amber; one that won here, and an answer given elsewhere with no press here, read “You answered” in green', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 40)
  raised(w, 'd2', 'infra', 30)
  raised(w, 'd3', 'oracle', 20)
  // Still waiting, so a question dialog draws the list.
  raised(w, 'd4', 'frontend', 10)
  await started($, w)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pressLosing(w, pane, 'd1:0')
  await pane.press({ key: 'd3:0' })
  await pane.unmount()
  answered(w, 'd2', 'Hold it')
  await w.clock.advance(30_000)
  const lostHere = `Already answered elsewhere: “Hold it” · ${calendar('2026-11-28T08:59:59.000Z')}`
  const givenElsewhere = `You answered: “Hold it” · ${calendar('2026-11-28T08:30:00.000Z')}`
  const wonHere = `You answered: “Ship it” · ${calendar(new Date(NOW).toISOString())}`
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const colours = async (text: string) => (await ui.findAll({ type: 'Text', text })).map(t => t.props.color)
    expect([await colours(lostHere), await colours(givenElsewhere), await colours(wonHere)]).toEqual([['warning'], ['success'], ['success']])
    const shown = await texts(ui)
    expect(shown).toContain('Your press here was not sent.')
    expect(shown.some(t => t.includes('another window'))).toBe(false)
    const edges = []
    for (const id of ['d1', 'd2', 'd3']) edges.push((await ui.find({ type: 'Box', key: id }))?.props.borderColor)
    expect(edges).toEqual([LOST_EDGE, ANSWERED_EDGE, ANSWERED_EDGE])
    await ui.unmount()
  }
  // Above a dialog too, the answer given elsewhere reads as answered, the lost press as lost.
  for (const surface of ['desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...DIALOG, surface })
    const colours = async (text: string) => (await ui.findAll({ type: 'Text', text })).map(t => t.props.color)
    expect([await colours(lostHere), await colours(givenElsewhere)]).toEqual([['warning'], ['success']])
    await ui.unmount()
  }
})

test('a link that fails with no answer there records nothing, keeps the buttons, and logs why', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  w.knobs.linkFails = { exitCode: 1, stderr: `ln: ${PROJECT}/d1.answer.json: Permission denied\n` }
  await ui.press({ key: 'd1:0' })
  expect([...w.files.keys()]).toEqual([`${PROJECT}/d1.json`])
  const shown = await texts(ui)
  expect(shown.some(t => t.startsWith('Already answered') || t.startsWith('You answered'))).toBe(false)
  expect((await ui.find({ type: 'Button', key: 'd1:0' }))?.props).toMatchObject({ label: 'Ship it' })
  expect(w.logs).toContain(`captain-log: the answer to d1 wasn't recorded: ln exited 1: ln: ${PROJECT}/d1.answer.json: Permission denied`)
  // Pressed again, it links, and reads as this window's answer.
  await ui.press({ key: 'd1:0' })
  const after = await texts(ui)
  expect(after.some(t => t.startsWith('You answered: “Ship it”'))).toBe(true)
  expect(after.some(t => t.startsWith('Already answered'))).toBe(false)
  await ui.unmount()
})

test('a second press after this window’s own answer, with the list not yet read, stays this window’s answer', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  // The read after the first press fails, so its buttons are still drawn.
  w.knobs.listFails = 1
  await ui.press({ key: 'd1:0' })
  expect(w.logs.some(l => l.startsWith('captain-log: recording the answer to d1 failed'))).toBe(true)
  await ui.press({ key: 'd1:1' })
  expect(JSON.parse(w.files.get(`${PROJECT}/d1.answer.json`)!).answer).toBe('Ship it')
  const shown = await texts(ui)
  expect(shown.some(t => t.startsWith('You answered: “Ship it”'))).toBe(true)
  expect(shown.some(t => t.startsWith('Already answered'))).toBe(false)
  await ui.unmount()
})

test('the status line counts what waits and names the lanes, after each read, and goes when none waits', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 50)
  raised(w, 'd2', 'infra', 10)
  raised(w, 'd3', 'backend', 5)
  await started($, w)
  expect(w.status.at(-1)).toBe('3 decisions waiting · backend, infra')
  answered(w, 'd1', 'Ship it')
  answered(w, 'd3', 'Ship it')
  await w.clock.advance(30_000)
  expect(w.status.at(-1)).toBe('1 decision waiting · infra')
  answered(w, 'd2', 'Ship it')
  await w.clock.advance(30_000)
  expect(w.status.at(-1)).toBeUndefined()
})

test('a read that fails is logged, and the next read still runs', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  w.knobs.listFails = 1
  await started($, w)
  expect(w.logs.some(l => l.startsWith('captain-log: reading the decisions folders failed'))).toBe(true)
  await w.clock.advance(30_000)
  expect(w.status.at(-1)).toBe('1 decision waiting · backend')
})

test('with the pane shown, nothing is drawn above the message box', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 50)
  await started($, w)
  const band = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await texts(band)).toEqual([])
  expect(await band.find({ type: 'Button', key: 'show' })).toBeUndefined()
  await band.unmount()
})

test('hidden: the count shows above the message box with Show, which reopens the pane', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, ['d1', 'd2'])
  raised(w, 'd1', 'backend', 50)
  raised(w, 'd2', 'infra', 10)
  await started($, w)
  // Hidden, the pane doesn't open at the start.
  expect(w.opened).toEqual([])
  // On the card's ground, with no border; whole rows on the terminal.
  for (const surface of SURFACES) {
    const drawn = await $.ui.mount({ ...BAND, surface })
    const [strip] = await boxes(drawn)
    expect(strip?.props).toMatchObject({ backgroundColor: GROUND, paddingX: 1, paddingY: surface === 'terminal' ? 0 : 0.5 })
    expect(strip?.props.borderStyle).toBeUndefined()
    await drawn.unmount()
  }
  const band = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await texts(band)).toContain('2 decisions waiting · backend, infra')
  await band.press({ key: 'show' })
  expect(w.opened).toEqual(['captain-log'])
  await band.unmount()
  const after = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await after.find({ type: 'Button', key: 'show' })).toBeUndefined()
  await after.unmount()
})

test('hidden, the strip yields to a survey', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, ['d1'])
  raised(w, 'd1', 'backend', 50)
  await started($, w)
  const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'vscode' })
  expect(await texts(band)).toEqual([])
  expect(await band.find({ type: 'Button', key: 'show' })).toBeUndefined()
  await band.unmount()
})

test('/captain-log reopens a hidden pane, and the strip goes', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, ['d1'])
  raised(w, 'd1', 'backend', 50)
  await started($, w)
  expect(w.opened).toEqual([])
  expect(await $.command.run(CAPTAIN_LOG)).toMatchObject({ text: "Captain's Log opened." })
  expect(w.opened).toEqual(['captain-log'])
  const band = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await band.find({ type: 'Button', key: 'show' })).toBeUndefined()
  await band.unmount()
})

test('a reopen no surface draws keeps the pane hidden, so the count and Show stay, and /captain-log says why', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, [])
  w.knobs.isPlaced = false
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  // d1 wasn't listed at the ✕, so the first read asks for the pane.
  expect(w.opened).toEqual(['captain-log'])
  const band = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await texts(band)).toContain('1 decision waiting · backend')
  // An asked open is drawn at any width, so only a missing surface leaves it undrawn.
  w.knobs.reason = 'no surface is attached'
  expect(await $.command.run(CAPTAIN_LOG)).toMatchObject({ text: "Captain's Log didn't open: no surface is attached" })
  w.knobs.isPlaced = true
  await band.press({ key: 'show' })
  await band.unmount()
  const after = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await after.find({ type: 'Button', key: 'show' })).toBeUndefined()
  await after.unmount()
})

test('a pane no surface draws at the start leaves the count and Show above the message box, until one draws it', withFolder, async ($, on) => {
  const w = world(on)
  w.knobs.isPlaced = false
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  expect(w.opened).toEqual(['captain-log'])
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await texts(band)).toEqual(['1 decision waiting · backend'])
  expect((await band.find({ type: 'Button', key: 'show' }))?.props).toMatchObject({ label: 'Show' })
  await band.unmount()
  // The terminal is widened: the engine draws the waiting pane, and the strip goes.
  w.place('captain-log')
  const after = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await texts(after)).toEqual([])
  await after.unmount()
})

test('a pane drawn as a tab behind another is still drawn: nothing above the message box', withFolder, async ($, on) => {
  const w = world(on)
  w.knobs.isShown = false
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const band = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await texts(band)).toEqual([])
  await band.unmount()
})

test('the strip above the message box is drawn again when the hide is written', withFolder, async ($, on) => {
  // The world asks for no redraw of its own, so a write of the hide the strip
  // read is the only thing that can draw it again, as after the ✕.
  const w = world(on)
  w.knobs.isPlaced = false
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const band = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await texts(band)).toEqual(['1 decision waiting · backend'])
  // Show draws the pane and writes the hide: the same strip, not mounted again, empties.
  w.knobs.isPlaced = true
  await band.press({ key: 'show' })
  expect(await texts(band)).toEqual([])
  await band.unmount()
})

test('hidden: a waiting decision the pane didn’t list reopens it within one read; an answer or a close does not', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, ['d1', 'd2'])
  raised(w, 'd1', 'backend', 50)
  raised(w, 'd2', 'infra', 40)
  await started($, w)
  expect(w.opened).toEqual([])
  await w.clock.advance(60_000)
  answered(w, 'd1', 'Ship it')
  w.files.set(`${PROJECT}/d2.json`, JSON.stringify({ ...JSON.parse(w.files.get(`${PROJECT}/d2.json`)!), status: 'closed' }))
  await w.clock.advance(30_000)
  expect(w.opened).toEqual([])
  raised(w, 'd3', 'infra', 0)
  await w.clock.advance(30_000)
  expect(w.opened).toEqual(['captain-log'])
})

test('hidden: a decision raised before the ✕ but not yet read reopens the pane at its first read', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, ['d1'])
  raised(w, 'd1', 'backend', 50)
  // Raised a minute before d1 even, yet not in the list the ✕ closed.
  raised(w, 'd0', 'infra', 51)
  await started($, w)
  expect(w.opened).toEqual(['captain-log'])
  // The reopen forgets the hide: no Show beside the open pane, and no second open.
  const band = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await band.find({ type: 'Button', key: 'show' })).toBeUndefined()
  await band.unmount()
  await w.clock.advance(30_000)
  expect(w.opened).toEqual(['captain-log'])
})

test('hidden: a decision raised and answered between two reads does not reopen the pane', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, [])
  await started($, w)
  raised(w, 'd1', 'backend', 0)
  answered(w, 'd1', 'Ship it')
  await w.clock.advance(30_000)
  expect(w.opened).toEqual([])
})

test('the ✕ hook: a person’s close of this pane keeps the ids it listed and passes the close on; no other close keeps any', async () => {
  const close = captured().of('ui.close')
  expect(close).toHaveLength(1)
  const listed = [{ id: 'd1' }, { id: 'd2' }]
  for (const [id, kind, kept] of [
    ['captain-log', 'person', ['d1', 'd2']],
    ['captain-log', 'plugin', undefined],
    ['captain-log', 'unload', undefined],
    ['other', 'person', undefined],
  ] as const) {
    const stored = new Map<string, { value: unknown; version: number }>([['list', { value: { shape: 'list-4', value: listed }, version: 1 }]])
    const $ = { state: stateOver(stored) }
    const e = { id, origin: { kind } }
    const passed: unknown[] = []
    // The close goes on first, so the strip the write redraws finds the pane gone.
    let isKeptBeforeClose = false
    const out = await close[0]!($, e, async (x: unknown) => {
      passed.push(x)
      // A read lands while the pane closes: what it adds was never drawn, so it isn't kept as seen.
      stored.set('list', { value: { shape: 'list-4', value: [...listed, { id: 'd3' }] }, version: 2 })
      // A turn of the event loop, so a hook that didn't wait for this would have written by now.
      await new Promise(resolve => (globalThis as unknown as { setTimeout: (run: () => void, ms: number) => void }).setTimeout(() => resolve(undefined), 0))
      isKeptBeforeClose = stored.has('seenAtHide')
      return { value: undefined }
    })
    expect(isKeptBeforeClose).toBe(false)
    expect(passed).toEqual([e])
    expect(out).toEqual({ value: undefined })
    expect(stored.get('seenAtHide')?.value).toEqual(kept)
  }
})

test('the ✕ hook: a person’s close of the history sets the pane back to what waits, and the next read takes no closed decision', async () => {
  const pane = await direct()
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
  await pane.press('History')
  expect(await pane.draw()).toEqual(['Clear history', 'Back'])
  await pane.read()
  expect(closedReads(pane.reads)).toBe(2)
  await pane.close()
  await pane.read()
  expect(closedReads(pane.reads)).toBe(2)
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
})

test('a ✕ while the history is still being read wins: what waits stays, and no read after takes the closed decisions', async () => {
  const pane = await direct()
  await pane.draw()
  const listing = pane.hold()
  const pressed = pane.press('History')
  await pane.close()
  listing.release()
  await pressed
  // The read begun by the press finished, and was dropped.
  expect(closedReads(pane.reads)).toBe(1)
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
  await pane.read()
  expect(closedReads(pane.reads)).toBe(1)
})

test('/clear, /resume and a fork register /captain-log again and open a shown pane again', withFolder, async ($, on) => {
  const w = world(on)
  await started($, w)
  for (const source of ['clear', 'resume', 'fork'] as const) {
    w.opened.length = 0
    w.commands.length = 0
    await $.classic.SessionStart({ source })
    expect(w.opened).toEqual(['captain-log'])
    expect(w.commands).toEqual([{ name: 'captain-log', description: 'Show the decisions waiting on you', immediate: true }])
  }
  for (const source of ['compact', 'startup'] as const) {
    w.opened.length = 0
    w.commands.length = 0
    await $.classic.SessionStart({ source })
    expect(w.opened).toEqual([])
    expect(w.commands).toEqual([])
  }
})

test('a hidden pane stays hidden through /clear', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, [])
  await started($, w)
  await $.classic.SessionStart({ source: 'clear' })
  expect(w.opened).toEqual([])
  expect(w.commands).toHaveLength(2)
})

test('a question dialog keeps what waits above its card, as many as its rows allow', withFolder, async ($, on) => {
  // Each of these entries takes 14 rows: two fit the 48 with the heading, the
  // gaps and the "more" line, and a third doesn't. A mount rejects a tree the
  // engine refuses, so mounting at all proves the count isn't short.
  const w = world(on)
  for (const [i, lane] of ['backend', 'infra', 'doc-keeper', 'oracle'].entries()) raised(w, `d${i}`, lane, 50 - i)
  // Answered, it waits on no one: it's in no count, and no lane line names frontend.
  raised(w, 'd-done', 'frontend', 60)
  answered(w, 'd-done', 'Ship it')
  await started($, w)
  for (const surface of ['desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...DIALOG, surface })
    const shown = await texts(ui)
    expect(shown[0]).toBe('Also waiting on you (4)')
    expect(shown.filter(t => t.endsWith('Ship it?'))).toEqual(['backend: Ship it?', 'infra: Ship it?'])
    expect(shown).toContain('And 2 more waiting. /captain-log shows them all.')
    await ui.unmount()
  }
  // The terminal gives the dialog's tree 12 rows: one line there.
  const term = await $.ui.mount({ ...DIALOG, surface: 'terminal' })
  expect((await texts(term))[0]).toBe('Also waiting on you (4) · backend, infra, doc-keeper, oracle')
  await term.unmount()
})

test('above a dialog, a text’s line breaks each take a row', withFolder, async ($, on) => {
  // The first entry takes 28 rows, a plain one 14: the two fill the 48 exactly.
  // A third plain entry adds the "more" line, and then only the first fits.
  const w = world(on)
  const costs = 'Costs:\n- one\n- two'
  raised(w, 'n1', 'backend', 30, {
    question: 'Which one?\n- a\n- b\n- c\n- d',
    options: [
      { label: 'A', changes: costs },
      { label: 'B', changes: costs },
      { label: 'C', changes: costs },
    ],
    recommended: 'A',
  })
  const plain = { question: 'Plain?', options: [{ label: 'Yes', changes: 'y.' }, { label: 'No', changes: 'n.' }], recommended: 'Yes' }
  raised(w, 'p1', 'backend', 20, plain)
  await started($, w)
  const both = await $.ui.mount({ ...DIALOG, surface: 'vscode' })
  expect((await texts(both)).filter(t => t.startsWith('Which one?') || t === 'Plain?')).toHaveLength(2)
  await both.unmount()
  raised(w, 'p2', 'backend', 10, plain)
  await w.clock.advance(30_000)
  const one = await $.ui.mount({ ...DIALOG, surface: 'vscode' })
  const shown = await texts(one)
  expect(shown.filter(t => t.startsWith('Which one?') || t === 'Plain?')).toEqual(['Which one?\n- a\n- b\n- c\n- d'])
  expect(shown).toContain('And 2 more waiting. /captain-log shows them all.')
  await one.unmount()
})

// The waiting entry takes 28 rows with a one-row first label, and the lost one
// 4 plus its question's rows; each pair fills the 48 exactly or leaves the lost
// one out a row over, so a count one row out either way fails a case.
const tall = (label: string) => ({
  question: 'Which one?\n- a\n- b\n- c\n- d',
  options: [
    { label, changes: 'Costs:\n- one\n- two' },
    { label: 'B', changes: 'Costs:\n- one\n- two' },
    { label: 'C', changes: 'Costs:\n- one\n- two' },
  ],
  recommended: label,
})
/** `n` lines of `width` characters each. */
const block = (n: number, width: number) =>
  Array.from({ length: n }, (_, i) => String.fromCharCode(97 + i).repeat(width)).join('\n')
for (const [name, lostQuestion, label, isShown] of [
  ['ten one-letter lines', lines(10), 'A', true],
  ['eleven one-letter lines', lines(11), 'A', false],
  ['nine 5-letter lines, 45 characters', block(9, 5), 'A', true],
  ['ten 5-letter lines, 50 characters', block(10, 5), 'A', false],
  ['39 characters over ten lines', 'x'.repeat(30) + '\n' + block(9, 1), 'A', true],
  ['40 characters over ten lines', 'x'.repeat(31) + '\n' + block(9, 1), 'A', false],
  ['nine lines, then 20 ✅, 48 columns', lines(8) + '\n' + '✅'.repeat(20), 'A', true],
  ['ten lines, then 20 ✅, 49 columns', lines(9) + '\n' + '✅'.repeat(20), 'A', false],
  ['a 39-letter first label', lines(10), 'A'.repeat(39), true],
  ['a 40-letter first label', lines(10), 'A'.repeat(40), false],
  ['a first label of 19 中, 38 columns', lines(10), '中'.repeat(19), true],
  ['a first label of 20 中, 40 columns', lines(10), '中'.repeat(20), false],
  ['30 é then nine lines, 39 columns', 'é'.repeat(30) + '\n' + block(9, 1), 'A', true],
  ['a first label of 19 🚀, 38 columns', lines(10), '🚀'.repeat(19), true],
  ['a first label of 20 ✌, 40 columns', lines(10), '✌'.repeat(20), false],
  // A combining mark counts one column here and none in the engine: over, never short.
  ['a first label of 19 A̅, 38 columns', lines(10), 'A\u0305'.repeat(19), true],
  ['a first label of 20 A̅, 40 columns', lines(10), 'A\u0305'.repeat(20), false],
  // A lone carriage return breaks a line, as the engine counts it.
  ['ten one-letter lines broken by \\r', lines(10).replace(/\n/g, '\r'), 'A', true],
  ['eleven one-letter lines broken by \\r', lines(11).replace(/\n/g, '\r'), 'A', false],
  // \r\n is one break, and a break takes no column.
  ['ten one-letter lines broken by \\r\\n', lines(10).replace(/\n/g, '\r\n'), 'A', true],
  ['39 columns over ten lines broken by \\r', 'x'.repeat(30) + '\r' + block(9, 1).replace(/\n/g, '\r'), 'A', true],
  ['40 columns over ten lines broken by \\r', 'x'.repeat(31) + '\r' + block(9, 1).replace(/\n/g, '\r'), 'A', false],
] as const) {
  test(`above a dialog, what waits comes first, and a lost press then ${isShown ? 'fits' : 'is left out'}: ${name}`, withFolder, async ($, on) => {
    const w = world(on)
    raised(w, 'lost1', 'backend', 40, { question: lostQuestion })
    raised(w, 'n1', 'backend', 30, tall(label))
    await started($, w)
    const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
    await pressLosing(w, pane, 'lost1:0')
    expect(await texts(pane)).toContain('Your press here was not sent.')
    await pane.unmount()
    const ui = await $.ui.mount({ ...DIALOG, surface: 'vscode' })
    const shown = await texts(ui)
    const questions = shown.filter(t => t.startsWith('Which one?') || t === lostQuestion)
    expect(questions).toEqual(isShown ? ['Which one?\n- a\n- b\n- c\n- d', lostQuestion] : ['Which one?\n- a\n- b\n- c\n- d'])
    expect(shown.includes('Your press here was not sent.')).toBe(isShown)
    // It reads "elsewhere" here too, and fits or not exactly as the old words did.
    expect(shown.some(t => t.startsWith('Already answered elsewhere: “Hold it”'))).toBe(isShown)
    // Nothing that waits is left out, so there is no "more" line.
    expect(shown.some(t => t.startsWith('And '))).toBe(false)
    await ui.unmount()
  })
}

// Six lines and 397 characters: 15 rows with + as its marks, 16 with ✅, and
// beside a 14-row entry that one row is the 48th or the 49th.
const CHECKS = ['Ship v2.4 to prod today?', '✅ unit tests green', '✅ e2e green on staging', '✅ migration dry-run clean', '✅ rollback plan written']
const CONTEXT =
  'Context: the release train leaves at 16:00 and infra has the on-call slot this week, so if we hold it the next window is Thursday morning after the database maintenance, which pushes the customer demo back by two days and means the billing fix waits too. We could also split it in two.'
for (const mark of ['+', '✅']) {
  test(`above a dialog, a checklist marked ${mark} takes the columns the engine counts`, withFolder, async ($, on) => {
    const w = world(on)
    const question = [...CHECKS.map(line => line.replace('✅', mark)), CONTEXT].join('\n')
    raised(w, 'e1', 'backend', 20)
    raised(w, 'e2', 'infra', 10, { question })
    await started($, w)
    const ui = await $.ui.mount({ ...DIALOG, surface: 'vscode' })
    const shown = await texts(ui)
    expect(shown.filter(t => t.endsWith('Ship it?') || t.startsWith('Ship v2.4'))).toEqual(mark === '+' ? ['backend: Ship it?', question] : ['backend: Ship it?'])
    expect(shown.includes('And 1 more waiting. /captain-log shows them all.')).toBe(mark === '✅')
    await ui.unmount()
  })
}

test('above a dialog, a waiting entry too tall to fit leaves room for the rest', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'big', 'infra', 30, { question: 'x'.repeat(1400) })
  raised(w, 'small', 'backend', 20)
  await started($, w)
  const ui = await $.ui.mount({ ...DIALOG, surface: 'vscode' })
  const shown = await texts(ui)
  expect(shown[0]).toBe('Also waiting on you (2)')
  expect(shown.filter(t => t.endsWith('Ship it?') || t.startsWith('xxx'))).toEqual(['backend: Ship it?'])
  expect(shown).toContain('And 1 more waiting. /captain-log shows them all.')
  await ui.unmount()
})

test('above a dialog, one waiting entry too tall to fit alone still leaves the heading and the "more" line', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'big', 'backend', 5, { question: 'x'.repeat(1400) })
  await started($, w)
  const ui = await $.ui.mount({ ...DIALOG, surface: 'vscode' })
  expect(await texts(ui)).toEqual(['Also waiting on you (1)', 'And 1 more waiting. /captain-log shows them all.'])
  await ui.unmount()
})

test('above a dialog on All projects, this project comes first', withFolder, async ($, on) => {
  const w = world(on)
  switched(w, 'all')
  // 'atlas' sorts before 'my-app', so this project first isn't the projects' name order.
  raised(w, 'd-atlas', 'infra', 50, { project: '/projects/atlas' }, `${FOLDER}/atlas`)
  raised(w, 'd-here1', 'backend', 10)
  raised(w, 'd-here2', 'oracle', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...DIALOG, surface: 'vscode' })
  expect((await texts(ui)).filter(t => t.endsWith('Ship it?'))).toEqual(['backend: Ship it?', 'oracle: Ship it?'])
  await ui.unmount()
})

test('a question dialog with nothing waiting is drawn as it is', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 50)
  answered(w, 'd1', 'Ship it')
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...DIALOG, surface })
    expect((await texts(ui)).some(t => t.startsWith('Also waiting on you'))).toBe(false)
    await ui.unmount()
  }
})

test('above a question dialog the list keeps its plain rows: no entry is drawn as a card', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 50)
  raised(w, 'd-done', 'frontend', 40)
  answered(w, 'd-done', 'Ship it')
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...DIALOG, surface })
    // Every padding, margin, border and ground prop a Box takes: the plain rows keep
    // only the one-row margin above each option and above the field, which rowsOf counts.
    const framing = (await boxes(ui)).map(b => JSON.stringify(Object.fromEntries(Object.entries(b.props).filter(([p]) => /^(padding|margin|border)|^backgroundColor$/.test(p)))))
    expect(framing.filter(f => f !== '{}' && f !== '{"marginTop":1}')).toEqual([])
    // Beside the terminal's one line, each entry still opens with its plain asked line,
    // and the recommended option keeps its plain tag beside its button.
    if (surface !== 'terminal') {
      const shown = await texts(ui)
      expect(shown.slice(0, 2)).toEqual(['Also waiting on you (1)', `backend · my-app · ${calendar(new Date(NOW - 50 * 60_000).toISOString())}`])
      expect(shown).toContain(`frontend · my-app · ${calendar(new Date(NOW - 40 * 60_000).toISOString())}`)
      expect(shown.filter(t => t === 'Recommended')).toHaveLength(1)
      expect((await ui.find({ type: 'Box', key: 'd1:option:0' }))?.text).toBe('Ship itRecommendedIt goes out today.')
    }
    await ui.unmount()
  }
})

test('above a dialog on the terminal, the one line names the lanes as the status line does', withFolder, async ($, on) => {
  const w = world(on)
  switched(w, 'all')
  // Another project's, and the oldest: the status line names infra first.
  raised(w, 'd-other', 'infra', 50, { project: '/projects/other' }, OTHER)
  raised(w, 'd-here', 'backend', 10)
  await started($, w)
  expect(w.status.at(-1)).toBe('2 decisions waiting · infra, backend')
  const term = await $.ui.mount({ ...DIALOG, surface: 'terminal' })
  expect((await texts(term))[0]).toBe('Also waiting on you (2) · infra, backend')
  await term.unmount()
})

test('the pane reads the list a real read of the folder wrote', withFolder, async ($, on) => {
  // The pane repeats delivery.ts's reference and shape tag: a mismatch would
  // read the empty default here.
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await texts(ui)).slice(0, 3)).toEqual(['Waiting on you', '1', 'backend'])
  await ui.unmount()
})

test('the heading’s History button is the quieter grey, at the row’s right end, on every surface, whether or not anything waits', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 5)
  await started($, w)
  const check = async () => {
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const button = await ui.find({ type: 'Button', key: 'history' })
      expect(button?.props).toMatchObject({ label: 'History', variant: 'secondary', dimColor: true })
      // The heading row holds it, last.
      const rows = (await boxes(ui)).filter(b => b.children.some(c => (c as FoundElement).props?.label === 'History'))
      expect(rows.map(r => [r.text.startsWith('Waiting on you'), (r.children.at(-1) as FoundElement).props.label])).toEqual([[true, 'History']])
      await ui.unmount()
    }
  }
  await check()
  answered(w, 'd1', 'Ship it')
  await w.clock.advance(30_000)
  await check()
})

test('History on All projects shows every closed decision of every project, newest first by closing, else answering, else raising, each a read-only card in a waiting card’s frame, on every surface', withFolder, async ($, on) => {
  const w = redrawing(on)
  switched(w, 'all')
  closedSix(w)
  // Still waiting: in the waiting view only.
  raised(w, 'w1', 'backend', 5)
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const waitingFrame = frameOf(await ui.find({ type: 'Box', key: 'w1' }))
    await ui.press({ key: 'history' })
    expect(await texts(ui)).toEqual(SIX)
    const all = await boxes(ui)
    const cards = all.filter(b => b.key?.startsWith('history:'))
    expect(cards.map(b => b.key)).toEqual(['history:a', 'history:b', 'history:c', 'history:t', 'history:d', 'history:e'])
    for (const card of cards) expect(frameOf(card)).toEqual(waitingFrame)
    // No blue frame, no green or amber edge, no ground but the cards'; nothing to press but the quiet Clear history
    // and Back, and nothing to type in.
    expect(all.filter(b => b.props.borderColor !== undefined)).toEqual([])
    expect(all.filter(b => b.props.backgroundColor !== undefined && b.props.backgroundColor !== GROUND)).toEqual([])
    expect((await ui.findAll({ type: 'Button' })).map(b => [b.key, b.props.label, b.props.variant, b.props.dimColor])).toEqual([
      ['clear', 'Clear history', 'secondary', true],
      ['back', 'Back', 'secondary', true],
    ])
    expect(await ui.findAll({ type: 'Input' })).toEqual([])
    // The count a plain grey figure, in no box of its own, on every surface: nothing to take for a button.
    expect(all.filter(b => b.text === '6')).toEqual([])
    const drawn = await ui.findAll({ type: 'Text' })
    const style = (text: string) => drawn.filter(t => t.text === text).map(t => [t.props.size, t.props.weight, t.props.color])
    expect({
      heading: style('History'),
      count: style('6'),
      answer: style('You answered: “Hold it”'),
      record: style(`${calendar(ago(50))} · Not picked: Ship it`),
      alone: style(calendar(ago(40))),
      unanswered: style('Closed without an answer'),
      unpicked: style('Not picked: Hold it, Ship it'),
      question: style('backend: Ship it?'),
    }).toEqual({
      heading: [['heading', 'semibold', undefined]],
      count: [['caption', 'bold', SECONDARY]],
      answer: [['body', 'medium', TEXT]],
      record: [['footnote', undefined, SECONDARY]],
      alone: [['footnote', undefined, SECONDARY]],
      unanswered: [
        ['body', undefined, SECONDARY],
        ['body', undefined, SECONDARY],
      ],
      unpicked: [['footnote', undefined, SECONDARY]],
      question: [['body', 'semibold', TEXT]],
    })
    // The lane's chip as on a waiting card: outlined but on the terminal, where it is its words alone.
    const chips = all.filter(b => ['backend', 'infra', 'oracle', 'qa', 'doc-keeper', 'frontend'].includes(b.text))
    expect(chips.map(b => b.props.borderStyle)).toEqual(surface === 'terminal' ? [] : Array(6).fill('round'))
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('nothing closed: the History heading with no count and no Clear history, and one line saying so, on every surface', withFolder, async ($, on) => {
  const w = redrawing(on)
  // Answered and delivered, not yet closed: waiting on its lane, not in the history.
  raised(w, 'd1', 'backend', 50, { status: 'delivered' })
  answered(w, 'd1', 'Ship it')
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'history' })
    expect(await texts(ui)).toEqual(['History', 'No closed decisions in this project.'])
    expect((await boxes(ui)).filter(b => b.props.borderStyle !== undefined)).toEqual([])
    expect((await ui.findAll({ type: 'Text', text: 'No closed decisions in this project.' })).map(t => [t.props.size, t.props.color])).toEqual([['footnote', SECONDARY]])
    expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['back'])
    expect((await ui.find({ type: 'Button', key: 'back' }))?.props).toMatchObject({ label: 'Back', variant: 'secondary', dimColor: true })
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('past 25 closed decisions the history pages, newest first, with Older and Newer between pages, back to the first decision, on every surface', withFolder, async ($, on) => {
  const w = redrawing(on)
  const ids = closedThirty(w)
  await started($, w)
  const keysOf = (some: string[]) => some.map(id => `history:${id}`)
  const page = (shown: string[], caption: string, turn: string) => ({
    cards: keysOf(shown),
    caption: [[caption, 'footnote', SECONDARY]],
    buttons: [
      ['clear', 'secondary', true],
      ['back', 'secondary', true],
      [turn, 'secondary', true],
    ],
  })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const shown = async () => ({
      cards: await historyKeys(ui),
      caption: (await ui.findAll({ type: 'Text', text: / of 30$/ })).map(t => [t.text, t.props.size, t.props.color]),
      buttons: (await ui.findAll({ type: 'Button' })).map(b => [b.key, b.props.variant, b.props.dimColor]),
    })
    await ui.press({ key: 'history' })
    expect(await shown()).toEqual(page(ids.slice(0, 25), '1–25 of 30', 'older'))
    // The heading counts them all.
    expect((await texts(ui))[1]).toBe('30')
    await ui.press({ key: 'older' })
    expect(await shown()).toEqual(page(ids.slice(25), '26–30 of 30', 'newer'))
    // A read keeps the page shown.
    await w.clock.advance(30_000)
    expect(await shown()).toEqual(page(ids.slice(25), '26–30 of 30', 'newer'))
    await ui.press({ key: 'newer' })
    expect(await shown()).toEqual(page(ids.slice(0, 25), '1–25 of 30', 'older'))
    // Shown again, the history starts on its first page.
    await ui.press({ key: 'older' })
    await ui.press({ key: 'back' })
    await ui.press({ key: 'history' })
    expect(await shown()).toEqual(page(ids.slice(0, 25), '1–25 of 30', 'older'))
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('a read that finds fewer closed decisions than the page shown needs shows the last page left', withFolder, async ($, on) => {
  const w = redrawing(on)
  const ids = closedThirty(w)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  await ui.press({ key: 'older' })
  // Six files taken out of the folder by hand: 24 are left, one page.
  for (const id of ids.slice(0, 6)) w.files.delete(`${PROJECT}/${id}.json`)
  await w.clock.advance(30_000)
  expect(await historyKeys(ui)).toEqual(ids.slice(6).map(id => `history:${id}`))
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['clear', 'back'])
  await ui.unmount()
})

test('a second press of Older or Newer that lands before the redraw keeps the page within the history', withFolder, async ($, on) => {
  const w = redrawing(on)
  const ids = closedThirty(w)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  const shown = async () => ({ cards: await historyKeys(ui), caption: (await ui.findAll({ type: 'Text', text: / of 30$/ })).map(t => t.text) })
  // No redraw between the two presses: the second reaches the button drawn before the first, as a double click does.
  w.knobs.isRedrawn = false
  await ui.press({ key: 'older' })
  await ui.press({ key: 'older' })
  await ui.redraw()
  expect(await shown()).toEqual({ cards: ids.slice(25).map(id => `history:${id}`), caption: ['26–30 of 30'] })
  await ui.press({ key: 'newer' })
  await ui.press({ key: 'newer' })
  await ui.redraw()
  expect(await shown()).toEqual({ cards: ids.slice(0, 25).map(id => `history:${id}`), caption: ['1–25 of 30'] })
  await ui.unmount()
})

test('Back returns to the waiting view as it was, on every surface', withFolder, async ($, on) => {
  const w = redrawing(on)
  closedSix(w)
  raised(w, 'w1', 'backend', 40)
  raised(w, 'w2', 'infra', 30, THREE_OPTIONS)
  raised(w, 'w3', 'oracle', 20)
  answered(w, 'w3', 'Hold it')
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const before = await described(ui)
    expect(before.map(el => el.text)).toContain('Waiting on you')
    await ui.press({ key: 'history' })
    expect((await texts(ui))[0]).toBe('History')
    await ui.press({ key: 'back' })
    expect(await described(ui)).toEqual(before)
    await ui.unmount()
  }
})

test('a decision closed while the history is shown appears, newest first, at the next read and not before, on every surface', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'a', 'backend', 70, { status: 'closed', closedAt: ago(10) })
  await started($, w)
  for (const [i, surface] of SURFACES.entries()) {
    const id = `n${i}`
    raised(w, id, 'infra', 5)
    await w.clock.advance(30_000)
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'history' })
    const before = await historyKeys(ui)
    expect(before.includes(`history:${id}`)).toBe(false)
    // Its lane closes it now. Drawn again before the folder is read, the history is as it was.
    closedNow(w, id)
    await ui.redraw()
    expect(await historyKeys(ui)).toEqual(before)
    await w.clock.advance(30_000)
    expect(await historyKeys(ui)).toEqual([`history:${id}`, ...before])
    expect((await texts(ui))[1]).toBe(String(before.length + 1))
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('the waiting view never reads the closed decisions; the history reads them when it opens and at each read while shown', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c1', 'backend', 60, { status: 'closed', closedAt: ago(30) })
  answeredAgo(w, 'c1', 'Ship it', 40)
  raised(w, 'w1', 'infra', 10)
  raised(w, 'w2', 'oracle', 5)
  await started($, w)
  for (const surface of SURFACES) {
    for (const site of [PANE, BAND, DIALOG]) {
      const ui = await $.ui.mount({ ...site, surface })
      await ui.unmount()
    }
  }
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'w1:0' })
  await w.clock.advance(60_000)
  await $.command.run(CAPTAIN_LOG)
  expect(closedReads(w.reads)).toBe(0)
  await pane.press({ key: 'history' })
  expect(closedReads(w.reads)).toBe(1)
  await w.clock.advance(30_000)
  expect(closedReads(w.reads)).toBe(2)
  await pane.press({ key: 'back' })
  await w.clock.advance(60_000)
  expect(closedReads(w.reads)).toBe(2)
  await pane.unmount()
})

test('/captain-log returns to the waiting view', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c1', 'backend', 60, { status: 'closed', closedAt: ago(30) })
  raised(w, 'w1', 'infra', 10)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  expect((await texts(ui))[0]).toBe('History')
  await $.command.run(CAPTAIN_LOG)
  expect((await texts(ui)).slice(0, 3)).toEqual(['Waiting on you', '1', 'infra'])
  await ui.unmount()
})

test('/clear, /resume and a fork return to the waiting view, and no read after takes the closed decisions', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c1', 'backend', 60, { status: 'closed', closedAt: ago(30) })
  answeredAgo(w, 'c1', 'Ship it', 40)
  raised(w, 'w1', 'infra', 10)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  for (const source of ['clear', 'resume', 'fork'] as const) {
    await ui.press({ key: 'history' })
    expect((await texts(ui))[0]).toBe('History')
    await $.classic.SessionStart({ source })
    expect((await texts(ui)).slice(0, 3)).toEqual(['Waiting on you', '1', 'infra'])
    const before = closedReads(w.reads)
    await w.clock.advance(30_000)
    expect(closedReads(w.reads)).toBe(before)
  }
  await ui.unmount()
})

test('the history reads the folder the setting names, a leading ~ read as HOME', { options: { decisions_folder: '~/decisions' } }, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c1', 'backend', 60, { status: 'closed', closedAt: ago(30) })
  for (const [path, text] of [...w.files]) {
    w.files.delete(path)
    w.files.set(path.replace(FOLDER, '/home/owner/decisions'), text)
  }
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  expect(await historyKeys(ui)).toEqual(['history:c1'])
  await ui.unmount()
})

test('a history the folder can’t be read for is logged, and the waiting view stays, past the next read too', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'w1', 'infra', 10)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  w.knobs.listFails = 1
  await ui.press({ key: 'history' })
  // On This project the history lists this project's folder alone.
  expect(w.logs.filter(l => l.startsWith('captain-log: reading the history failed: ') && l.endsWith(`EACCES: ${PROJECT}`))).toHaveLength(1)
  expect((await texts(ui)).slice(0, 3)).toEqual(['Waiting on you', '1', 'infra'])
  // The next read, which lists the folder, opens no history the owner didn't press for again.
  await w.clock.advance(30_000)
  expect((await texts(ui)).slice(0, 3)).toEqual(['Waiting on you', '1', 'infra'])
  await ui.unmount()
})

test('a press on a decision its lane closed since the list was read sends nothing, and its card says so until a read moves it to the history', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'd1', 'backend', 50)
  await started($, w)
  // Closed without an answer after the list was read: the list still shows it waiting.
  closedNow(w, 'd1')
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'd1:0' })
  expect(w.files.has(`${PROJECT}/d1.answer.json`)).toBe(false)
  expect(w.runs).toEqual([])
  expect(w.logs).toContain('captain-log: backend closed d1 before the answer; nothing was sent')
  const said = await ui.findAll({ type: 'Text', text: 'Closed before your answer; nothing was sent.' })
  expect(said.map(t => t.props.color)).toEqual([SECONDARY])
  expect((await ui.find({ type: 'Box', key: 'd1' }))?.props.borderColor).toBeUndefined()
  expect((await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('d1:'))).toEqual([])
  expect(await ui.findAll({ type: 'Input' })).toEqual([])
  await w.clock.advance(30_000)
  expect(await ui.find({ type: 'Box', key: 'd1' })).toBeUndefined()
  await ui.press({ key: 'history' })
  expect(await historyKeys(ui)).toEqual(['history:d1'])
  expect(await texts(ui)).toContain('Closed without an answer')
  await ui.unmount()
})

test('a press that catches its decision’s file mid-write presses on, so no answer is dropped', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'd1', 'backend', 50)
  await started($, w)
  // A lane's rewrite of the file, caught halfway: it doesn't parse.
  w.files.set(`${PROJECT}/d1.json`, w.files.get(`${PROJECT}/d1.json`)!.slice(0, 20))
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'd1:0' })
  expect(JSON.parse(w.files.get(`${PROJECT}/d1.answer.json`)!).answer).toBe('Ship it')
  expect(w.logs.some(l => l.includes('before the answer'))).toBe(false)
  await ui.unmount()
})

test('hidden: a decision raised in this session reopens the pane at once, not at the next read', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, [])
  await started($, w)
  expect(w.opened).toEqual([])
  const raised = await $.tool.call({
    tool: 'mcp__captain-log__raise_decision',
    lane: 'backend',
    question: 'Ship?',
    options: [{ label: 'Ship it', changes: 'It goes out today.' }],
    recommended: 'Ship it',
  })
  expect(raised).toMatchObject({ result: expect.stringContaining('Raised decision') })
  expect(w.opened).toEqual(['captain-log'])
})

test('a read that fails after a raise or a close is logged, and the tool still reports what it wrote', withFolder, async ($, on) => {
  const w = world(on)
  await started($, w)
  w.knobs.listFails = 1
  const raised = await $.tool.call({
    tool: 'mcp__captain-log__raise_decision',
    lane: 'backend',
    question: 'Ship?',
    options: [{ label: 'Ship it', changes: 'It goes out today.' }],
    recommended: 'Ship it',
  })
  expect(raised).toMatchObject({ result: expect.stringContaining('Raised decision') })
  const id = /^Raised decision ([A-Za-z0-9-]+) for lane backend\.$/.exec(String((raised as { result?: unknown }).result))![1]!
  // The close finds the decision in this project's folder without listing it: only the read after the write does.
  w.knobs.listFailsOf = PROJECT
  expect(await $.tool.call({ tool: 'mcp__captain-log__close_decision', id, lane: 'backend' })).toMatchObject({
    result: `Closed decision ${id}. It had no answer, so there is nothing to record.`,
  })
  expect(w.logs.filter(l => l.startsWith('captain-log: reading the decisions folders failed'))).toHaveLength(2)
})

/** A drawn child's key: a child is a plain description, its key among its props. */
const keyOf = (child: unknown) => (child as { props?: { key?: string } }).props?.key

/** Every key in a drawn element and below it, in order. */
function keysIn(node: unknown): string[] {
  if (node === null || typeof node !== 'object') return []
  const { props, children = [] } = node as { props?: { key?: string }; children?: unknown[] }
  return [...(props?.key === undefined ? [] : [props.key]), ...children.flatMap(keysIn)]
}

/** The switch's two halves as drawn: each one's label, variant and whether it's the quieter grey. */
const halves = async (ui: { find: (q: { type: string; key: string }) => Promise<FoundElement | undefined> }) => {
  const drawn = []
  for (const key of ['all-projects', 'this-project']) {
    const half = await ui.find({ type: 'Button', key })
    drawn.push([half?.props.label, half?.props.variant, half?.props.dimColor === true])
  }
  return drawn
}
const ON_THIS = [
  ['All projects', 'secondary', true],
  ['This project', 'primary', false],
]
const ON_ALL = [
  ['All projects', 'primary', false],
  ['This project', 'secondary', true],
]

test('on All projects, this project is the one the session started in: a move of its root after the start moves nothing', withFolder, async ($, on) => {
  const w = world(on)
  switched(w, 'all')
  raised(w, 'd-other', 'infra', 50, { project: '/projects/other' }, OTHER)
  raised(w, 'd-here', 'backend', 10)
  await started($, w)
  // A /cd, or the host's change of directory, after the start.
  w.session.root = '/projects/other'
  for (const site of [PANE, DIALOG]) {
    const ui = await $.ui.mount({ ...site, surface: 'vscode' })
    expect((await texts(ui)).filter(t => t.endsWith('Ship it?'))).toEqual(['backend: Ship it?', 'infra: Ship it?'])
    await ui.unmount()
  }
})

test('This project by default: the pane, its count and lanes, the status line, the strip and the list above a dialog show this project’s folder alone, on every surface', withFolder, async ($, on) => {
  const w = world(on)
  // Hidden with all listed, so the strip above the message box shows the count.
  hidden(on, ['h1', 's2', 'o1'])
  raised(w, 'o1', 'infra', 50, { project: '/projects/other' }, OTHER)
  // Another project whose folder shares this one's name: its decisions are in this project's folder, so listed here.
  raised(w, 's2', 'qa', 30, { project: '/elsewhere/my-app' })
  raised(w, 'h1', 'backend', 10)
  await started($, w)
  expect(w.files.has(SCOPE_FILE)).toBe(false)
  expect(w.status.at(-1)).toBe('2 decisions waiting · qa, backend')
  for (const surface of SURFACES) {
    const pane = await $.ui.mount({ ...PANE, surface })
    const shown = await texts(pane)
    expect(shown.slice(0, 3)).toEqual(['Waiting on you', '2', 'qa, backend'])
    // This session's root first, then the folder's other project.
    expect(shown.filter(t => t.endsWith('Ship it?'))).toEqual(['backend: Ship it?', 'qa: Ship it?'])
    expect((await boxes(pane)).filter(b => b.key === 'h1' || b.key === 's2').map(b => b.key)).toEqual(['h1', 's2'])
    expect(await halves(pane)).toEqual(ON_THIS)
    await pane.unmount()
    const band = await $.ui.mount({ ...BAND, surface })
    expect(await texts(band)).toEqual(['2 decisions waiting · qa, backend'])
    await band.unmount()
    const dialog = await $.ui.mount({ ...DIALOG, surface })
    const above = await texts(dialog)
    if (surface === 'terminal') expect(above[0]).toBe('Also waiting on you (2) · qa, backend')
    else expect([above[0], ...above.filter(t => t.endsWith('Ship it?'))]).toEqual(['Also waiting on you (2)', 'backend: Ship it?', 'qa: Ship it?'])
    await dialog.unmount()
  }
})

test('the switch sits under the heading, and each press saves it in this project’s folder for the side bar, the list, its count and the status line following at once', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'o1', 'infra', 50, { project: '/projects/other' }, OTHER)
  raised(w, 'h1', 'backend', 10)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  // Under the heading's row, the two halves side by side.
  const block = (await boxes(ui)).find(b => keysIn(b.children[1]).join() === 'all-projects,this-project')
  expect(keysIn(block?.children[0])).toContain('history')
  expect((block?.children[1] as FoundElement).props.flexDirection).toBe('row')
  await ui.press({ key: 'all-projects' })
  expect(JSON.parse(w.files.get(SCOPE_FILE)!)).toEqual({ shape: 1, scope: 'all' })
  // Written whole to this session's temporary file, then renamed into place.
  expect(w.runs.at(-1)).toEqual(['mv', '-f', '--', `${PROJECT}/.scope.S-here.tmp`, SCOPE_FILE])
  expect([...w.files.keys()].some(p => p.endsWith('.tmp'))).toBe(false)
  expect(await halves(ui)).toEqual(ON_ALL)
  expect((await texts(ui)).slice(0, 3)).toEqual(['Waiting on you', '2', 'infra, backend'])
  expect(w.status.at(-1)).toBe('2 decisions waiting · infra, backend')
  await ui.press({ key: 'this-project' })
  expect(JSON.parse(w.files.get(SCOPE_FILE)!)).toEqual({ shape: 1, scope: 'project' })
  expect(await halves(ui)).toEqual(ON_THIS)
  expect((await texts(ui)).slice(0, 3)).toEqual(['Waiting on you', '1', 'backend'])
  expect(w.status.at(-1)).toBe('1 decision waiting · backend')
  await ui.unmount()
})

test('a flip in the side bar shows at the next read, and at once when the pane opens', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'o1', 'infra', 50, { project: '/projects/other' }, OTHER)
  raised(w, 'h1', 'backend', 10)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  switched(w, 'all')
  await ui.redraw()
  expect((await texts(ui)).slice(0, 2)).toEqual(['Waiting on you', '1'])
  await w.clock.advance(30_000)
  expect(await halves(ui)).toEqual(ON_ALL)
  expect((await texts(ui)).slice(0, 2)).toEqual(['Waiting on you', '2'])
  expect(w.status.at(-1)).toBe('2 decisions waiting · infra, backend')
  // Flipped back, then /captain-log before the next read.
  switched(w, 'project')
  await $.command.run(CAPTAIN_LOG)
  expect(await halves(ui)).toEqual(ON_THIS)
  expect((await texts(ui)).slice(0, 2)).toEqual(['Waiting on you', '1'])
  expect(w.status.at(-1)).toBe('1 decision waiting · backend')
  await ui.unmount()
})

test('the history and its count follow the switch, and a flip while it shows is read with the folders', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c-there', 'infra', 60, { status: 'closed', closedAt: ago(5), project: '/projects/other' }, OTHER)
  raised(w, 'c-here', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  expect(await historyKeys(ui)).toEqual(['history:c-here'])
  expect((await texts(ui)).slice(0, 2)).toEqual(['History', '1'])
  switched(w, 'all')
  await w.clock.advance(30_000)
  expect(await historyKeys(ui)).toEqual(['history:c-there', 'history:c-here'])
  expect((await texts(ui)).slice(0, 2)).toEqual(['History', '2'])
  await ui.unmount()
})

test('a switch that isn’t saved is logged, and the list stays as it was', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'o1', 'infra', 50, { project: '/projects/other' }, OTHER)
  raised(w, 'h1', 'backend', 10)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  w.knobs.runFails = { cmd: 'mv', stderr: 'mv: Permission denied' }
  await ui.press({ key: 'all-projects' })
  expect(w.logs.filter(l => l.startsWith('captain-log: the switch failed: ') && l.endsWith("the switch wasn't saved: mv exited 1: mv: Permission denied"))).toHaveLength(1)
  expect(w.files.has(SCOPE_FILE)).toBe(false)
  expect(await halves(ui)).toEqual(ON_THIS)
  expect((await texts(ui)).slice(0, 2)).toEqual(['Waiting on you', '1'])
  await ui.unmount()
})

test('on This project, a quiet line under the switch counts what waits in other projects, and pressing it shows them all, on every surface', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'h1', 'backend', 10)
  raised(w, 'o1', 'infra', 50, { project: '/projects/other' }, OTHER)
  raised(w, 'o2', 'oracle', 40, { project: '/projects/other' }, OTHER)
  // Answered, it waits on no one: not counted.
  raised(w, 'o3', 'qa', 30, { project: '/projects/other' }, OTHER)
  answered(w, 'o3', 'Ship it', OTHER)
  raised(w, 't1', 'infra', 20, { project: '/projects/third' }, `${FOLDER}/third`)
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Button', key: 'other-projects' }))?.props).toMatchObject({
      label: '3 more in other projects',
      variant: 'secondary',
      dimColor: true,
    })
    // The heading's last row: under the heading's own and the switch's.
    const block = (await boxes(ui)).find(b => b.children.length === 3 && keysIn(b.children[1]).join() === 'all-projects,this-project')
    expect([keysIn(block?.children[0]).includes('history'), keysIn(block?.children[2])]).toEqual([true, ['other-projects']])
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'other-projects' })
  expect(JSON.parse(w.files.get(SCOPE_FILE)!)).toEqual({ shape: 1, scope: 'all' })
  expect(await halves(ui)).toEqual(ON_ALL)
  // On All, no line: everything that waits is listed.
  expect(await ui.find({ type: 'Button', key: 'other-projects' })).toBeUndefined()
  expect((await texts(ui)).slice(0, 2)).toEqual(['Waiting on you', '4'])
  await ui.unmount()
})

test('no other-projects line when nothing waits in another project', withFolder, async ($, on) => {
  const w = world(on)
  raised(w, 'h1', 'backend', 10)
  raised(w, 'o1', 'infra', 50, { project: '/projects/other' }, OTHER)
  answered(w, 'o1', 'Ship it', OTHER)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ type: 'Button', key: 'other-projects' })).toBeUndefined()
  await ui.unmount()
})

test('Clear history asks first: the heading becomes the confirm line, with Delete and Cancel, and Cancel puts the heading back with nothing deleted, on every surface', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c1', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  answeredAgo(w, 'c1', 'Ship it', 20)
  raised(w, 'c2', 'infra', 50, { status: 'closed', closedAt: ago(5) })
  await started($, w)
  const before = [...w.files.keys()].sort()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'history' })
    // Beside Back, the quieter grey.
    const row = (await boxes(ui)).find(b => b.children.some(c => keyOf(c) === 'back'))
    expect((row?.children as FoundElement[]).map(c => [keyOf(c), c.props.label, c.props.variant, c.props.dimColor])).toEqual([
      ['clear', 'Clear history', 'secondary', true],
      ['back', 'Back', 'secondary', true],
    ])
    await ui.press({ key: 'clear' })
    const shown = await texts(ui)
    expect(shown[0]).toBe('Delete 2 closed decisions? This can’t be undone.')
    expect((await ui.findAll({ type: 'Text', text: shown[0]! })).map(t => [t.props.size, t.props.weight, t.props.color])).toEqual([['body', 'semibold', TEXT]])
    // The heading's place: no History, no count, no Back; the cards stay.
    expect(shown.slice(0, 2)).not.toContain('History')
    expect((await ui.findAll({ type: 'Button' })).map(b => [b.key, b.props.variant, b.props.dimColor === true])).toEqual([
      ['delete', 'primary', false],
      ['cancel', 'secondary', true],
    ])
    expect(await historyKeys(ui)).toEqual(['history:c2', 'history:c1'])
    await ui.press({ key: 'cancel' })
    expect((await texts(ui)).slice(0, 2)).toEqual(['History', '2'])
    expect([...w.files.keys()].sort()).toEqual(before)
    expect(w.runs.filter(r => r[0] === 'rm')).toEqual([])
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('Delete removes exactly the closed decisions the confirm counted, with their answers and claims, and the history then reads what is left', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c1', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  answeredAgo(w, 'c1', 'Ship it', 20)
  raised(w, 'c2', 'infra', 50, { status: 'closed', closedAt: ago(5) })
  // Waiting, answered and delivered: never touched.
  raised(w, 'w1', 'oracle', 40)
  answered(w, 'w1', 'Hold it')
  raised(w, 'd1', 'qa', 30, { status: 'delivered' })
  // Still waiting at the confirm; its lane closes it before Delete.
  raised(w, 'late', 'frontend', 20)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  await ui.press({ key: 'clear' })
  closedNow(w, 'late')
  await w.clock.advance(30_000)
  // Read with the folders, the history lists it; the confirm still names the two it counted.
  expect(await historyKeys(ui)).toEqual(['history:late', 'history:c2', 'history:c1'])
  expect((await texts(ui))[0]).toBe('Delete 2 closed decisions? This can’t be undone.')
  await ui.press({ key: 'delete' })
  // Every answer file and claim first, then every decision file.
  expect(w.runs.filter(r => r[0] === 'rm')).toEqual([
    ['rm', '-f', '--', `${PROJECT}/c2.answer.json`, `${PROJECT}/c2.closed.json`, `${PROJECT}/c1.answer.json`, `${PROJECT}/c1.closed.json`],
    ['rm', '-f', '--', `${PROJECT}/c2.json`, `${PROJECT}/c1.json`],
  ])
  expect([...w.files.keys()].sort()).toEqual([
    `${PROJECT}/d1.json`,
    `${PROJECT}/late.json`,
    `${PROJECT}/w1.answer.json`,
    `${PROJECT}/w1.json`,
  ])
  expect(await historyKeys(ui)).toEqual(['history:late'])
  expect((await texts(ui)).slice(0, 2)).toEqual(['History', '1'])
  await ui.press({ key: 'clear' })
  expect((await texts(ui))[0]).toBe('Delete 1 closed decision? This can’t be undone.')
  await ui.press({ key: 'delete' })
  expect(await texts(ui)).toEqual(['History', 'No closed decisions in this project.'])
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['back'])
  await ui.unmount()
})

test('on This project a clear removes this project’s closed decisions alone; on All, every project’s', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c-there', 'infra', 60, { status: 'closed', closedAt: ago(5), project: '/projects/other' }, OTHER)
  raised(w, 'c-here', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  await ui.press({ key: 'clear' })
  expect((await texts(ui))[0]).toBe('Delete 1 closed decision? This can’t be undone.')
  await ui.press({ key: 'delete' })
  expect(w.files.has(`${PROJECT}/c-here.json`)).toBe(false)
  expect(w.files.has(`${OTHER}/c-there.json`)).toBe(true)
  await ui.press({ key: 'back' })
  await ui.press({ key: 'all-projects' })
  await ui.press({ key: 'history' })
  expect(await historyKeys(ui)).toEqual(['history:c-there'])
  await ui.press({ key: 'clear' })
  await ui.press({ key: 'delete' })
  expect([...w.files.keys()].filter(p => p.endsWith('.json') && !p.endsWith('.scope.json'))).toEqual([])
  expect(await texts(ui)).toEqual(['History', 'No closed decisions.'])
  await ui.unmount()
})

test('the ✕, Back and /clear drop the confirm: the history opens again on its heading, and nothing is deleted', withFolder, async ($, on) => {
  // The ✕, and a press of Back drawn before the confirm, which lands before its redraw.
  for (const leave of ['✕', 'Back'] as const) {
    const pane = await direct()
    await pane.draw()
    await pane.press('History')
    expect(await pane.draw()).toEqual(['Clear history', 'Back'])
    await pane.press('Clear history')
    if (leave === '✕') {
      expect(await pane.draw()).toEqual(['Delete', 'Cancel'])
      expect(pane.texts()[0]).toEqual({ text: 'Delete 1 closed decision? This can’t be undone.', color: TEXT })
      await pane.close()
    } else await pane.press('Back')
    expect(await pane.draw()).toEqual(HEADING_BUTTONS)
    await pane.press('History')
    expect(await pane.draw()).toEqual(['Clear history', 'Back'])
    expect(pane.runs).toEqual([])
  }
  const w = redrawing(on)
  raised(w, 'c1', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  await ui.press({ key: 'clear' })
  await $.classic.SessionStart({ source: 'clear' })
  expect((await texts(ui))[0]).toBe('Waiting on you')
  await ui.press({ key: 'history' })
  expect((await texts(ui)).slice(0, 2)).toEqual(['History', '1'])
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['clear', 'back'])
  expect(w.files.has(`${PROJECT}/c1.json`)).toBe(true)
  await ui.unmount()
})

test('Clear history is greyed, its words alone, while a clear runs, and a second Delete before the redraw removes nothing more', async () => {
  const pane = await direct()
  await pane.draw()
  await pane.press('History')
  await pane.draw()
  await pane.press('Clear history')
  expect(await pane.draw()).toEqual(['Delete', 'Cancel'])
  const release = pane.holdRuns()
  const deleting = pane.press('Delete')
  await pane.press('Delete')
  expect(await pane.draw()).toEqual(['Back'])
  expect(pane.texts().slice(0, 3)).toEqual([
    { text: 'History', color: undefined },
    { text: '1', color: SECONDARY },
    { text: 'Clear history', color: SECONDARY },
  ])
  release()
  await deleting
  expect(pane.runs).toEqual([
    ['rm', '-f', '--', `${PROJECT}/c1.answer.json`, `${PROJECT}/c1.closed.json`],
    ['rm', '-f', '--', `${PROJECT}/c1.json`],
  ])
  expect(await pane.draw()).toEqual(['Back'])
  expect(pane.texts()).toEqual([
    { text: 'History', color: undefined },
    { text: 'No closed decisions in this project.', color: SECONDARY },
  ])
})

test('a clear that fails is logged, and the history shows what it left', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c1', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  answeredAgo(w, 'c1', 'Ship it', 20)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  await ui.press({ key: 'clear' })
  w.knobs.runFails = { cmd: 'rm', stderr: 'rm: Permission denied' }
  await ui.press({ key: 'delete' })
  expect(w.logs.filter(l => l.startsWith('captain-log: clearing the history failed: ') && l.endsWith('the clear stopped: rm exited 1: rm: Permission denied'))).toHaveLength(1)
  expect(w.files.has(`${PROJECT}/c1.answer.json`)).toBe(true)
  expect(await historyKeys(ui)).toEqual(['history:c1'])
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['clear', 'back'])
  await ui.unmount()
})

test('on All, each read of the history lists the project folders again, so a project’s folder made since it opened is read too', withFolder, async ($, on) => {
  const w = redrawing(on)
  switched(w, 'all')
  raised(w, 'c-here', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  expect(await historyKeys(ui)).toEqual(['history:c-here'])
  // A session in a third project raises a decision there, and its lane closes it.
  raised(w, 'c-third', 'infra', 5, { status: 'closed', closedAt: ago(1), project: '/projects/third' }, `${FOLDER}/third`)
  await w.clock.advance(30_000)
  expect(await historyKeys(ui)).toEqual(['history:c-third', 'history:c-here'])
  await ui.unmount()
})

test('hidden on This project: a waiting decision raised in another project leaves the pane hidden, one raised here reopens it', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, [])
  await started($, w)
  raised(w, 'o1', 'infra', 0, { project: '/projects/other' }, OTHER)
  await w.clock.advance(30_000)
  expect(w.opened).toEqual([])
  raised(w, 'h1', 'backend', 0)
  await w.clock.advance(30_000)
  expect(w.opened).toEqual(['captain-log'])
})

/** A waiting decision as a read lists it: read from `folder`, recording `project`. */
const entryOf = (id: string, lane: string, minutesAgo: number, folder: string, project: string) => ({
  shape: 1,
  id,
  project,
  lane,
  sessionId: `S-${lane}`,
  raisedAt: ago(minutesAgo),
  question: `${lane}: Ship it?`,
  options: [
    { label: 'Hold it', changes: 'It waits a week.' },
    { label: 'Ship it', changes: 'It goes out today.' },
  ],
  recommended: 'Ship it',
  status: 'open',
  folder,
  answer: null,
})

/**
 * The session's state as a reload finds it with the pane hidden: the ids its ✕ kept, and `captain-log.list` as the
 * last read wrote it, with delivery.ts's shape tag. Each is kept until its first write after the reload. A test's hooks
 * take each event once, so this stands in for `hidden` too.
 */
function reloadedHidden(on: On, seen: string[], entries: unknown[]) {
  const kept = new Map<string, unknown>([
    ['seenAtHide', seen],
    ['list', { shape: 'list-4', value: entries }],
  ])
  on('state.set', (_, e, next) => {
    if (e.plugin === 'captain-log') kept.delete(e.key)
    return next(e)
  })
  on('state.get', (_, e, next) =>
    e.plugin === 'captain-log' && kept.has(e.key) ? { value: { value: kept.get(e.key), version: 1 } } : next(e),
  )
}

/**
 * `captain-log.projectRoot` held by the test, as the host holds the session's state, so the test can lose it as a
 * host that dropped the session's state would. Writes keep `ifVersion`, as the host does.
 */
function heldRoot(on: On) {
  const held = { value: undefined as unknown, version: 0 }
  const isRoot = (e: { plugin: string; key: string }) => e.plugin === 'captain-log' && e.key === 'projectRoot'
  on('state.get', (_, e, next) => (isRoot(e) ? { value: { value: held.value, version: held.version } } : next(e)))
  on('state.set', (_, e, next) => {
    if (!isRoot(e)) return next(e)
    if (e.ifVersion !== undefined && e.ifVersion !== held.version) return { value: { isSet: false as const, version: held.version } }
    held.value = e.value
    held.version += 1
    return { value: { isSet: true as const, version: held.version } }
  })
  return {
    /** The session's state lost. */
    lose: () => {
      held.value = undefined
      held.version = 0
    },
  }
}

test('a read of the history under way when Delete is pressed is dropped, and Clear history stays greyed until the clear’s own read is drawn', async () => {
  const pane = await direct()
  await pane.draw()
  await pane.press('History')
  await pane.draw()
  await pane.press('Clear history')
  expect(await pane.draw()).toEqual(['Delete', 'Cancel'])
  // A read of the folders has listed c1, and is reading its file, when Delete is pressed.
  const parked = pane.holdRead(`${PROJECT}/c1.json`)
  const reading = pane.read()
  await parked.reached
  // Closed by its lane after the count: the clear leaves it, and the clear's own read lists it.
  pane.files.set(
    `${PROJECT}/late.json`,
    JSON.stringify({
      shape: 1,
      id: 'late',
      project: ROOT,
      lane: 'qa',
      sessionId: 'S-qa',
      raisedAt: ago(10),
      question: 'Late?',
      options: [{ label: 'Go', changes: 'g.' }],
      recommended: 'Go',
      status: 'closed',
      closedAt: ago(1),
    }),
  )
  const listing = pane.hold()
  const deleting = pane.press('Delete')
  await listing.reached
  // The files are gone and the clear's own read is under way: Clear history is still its greyed words alone.
  expect(await pane.draw()).toEqual(['Back'])
  expect(pane.texts().filter(t => t.text === 'Clear history')).toEqual([{ text: 'Clear history', color: SECONDARY }])
  listing.release()
  await deleting
  const questions = () => pane.texts().map(t => t.text).filter(t => t.endsWith('?'))
  expect(await pane.draw()).toEqual(['Clear history', 'Back'])
  expect(questions()).toEqual(['Late?'])
  // The read begun before the clear ends last, with c1 as it read it: dropped.
  parked.release()
  await reading
  expect(await pane.draw()).toEqual(['Clear history', 'Back'])
  expect(questions()).toEqual(['Late?'])
})

test('a flip of the switch in the side bar drops a confirm of Clear history, whose count was of the list shown before', withFolder, async ($, on) => {
  const w = redrawing(on)
  switched(w, 'all')
  raised(w, 'c-there', 'infra', 60, { status: 'closed', closedAt: ago(5), project: '/projects/other' }, OTHER)
  raised(w, 'c-here', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  await ui.press({ key: 'clear' })
  expect((await texts(ui))[0]).toBe('Delete 2 closed decisions? This can’t be undone.')
  switched(w, 'project')
  const before = [...w.files.keys()].sort()
  await w.clock.advance(30_000)
  expect((await texts(ui)).slice(0, 2)).toEqual(['History', '1'])
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['clear', 'back'])
  expect([...w.files.keys()].sort()).toEqual(before)
  await ui.unmount()
})

test('a flip of the switch in the side bar before Delete, with no read since, removes nothing: the confirm is gone, and the history the switch shows now is under its heading', withFolder, async ($, on) => {
  const w = redrawing(on)
  switched(w, 'all')
  raised(w, 'c-there', 'infra', 60, { status: 'closed', closedAt: ago(5), project: '/projects/other' }, OTHER)
  raised(w, 'c-here', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  await ui.press({ key: 'clear' })
  expect((await texts(ui))[0]).toBe('Delete 2 closed decisions? This can’t be undone.')
  // The side bar flips to This project, and Delete comes before the next read of the folders.
  switched(w, 'project')
  const before = [...w.files.keys()].sort()
  await ui.press({ key: 'delete' })
  expect([...w.files.keys()].sort()).toEqual(before)
  expect((await texts(ui)).slice(0, 2)).toEqual(['History', '1'])
  expect(await historyKeys(ui)).toEqual(['history:c-here'])
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['clear', 'back'])
  // Pressed again, Clear history counts, and Delete removes, what This project shows.
  await ui.press({ key: 'clear' })
  expect((await texts(ui))[0]).toBe('Delete 1 closed decision? This can’t be undone.')
  await ui.press({ key: 'delete' })
  expect([w.files.has(`${OTHER}/c-there.json`), w.files.has(`${PROJECT}/c-here.json`)]).toEqual([true, false])
  await ui.unmount()
})

test('on All, History pressed, then This project before the history is read: the read for All is dropped, the history is this project’s, and a clear removes this project’s alone', async () => {
  const questions = (pane: Awaited<ReturnType<typeof direct>>) => pane.texts().map(t => t.text).filter(t => t.endsWith('?'))
  const pane = await direct()
  await pane.draw()
  await pane.press('All projects')
  await pane.draw()
  // History's read for All is reading the other project's decision when This project is pressed.
  const parked = pane.holdRead(`${OTHER}/c2.json`)
  const opening = pane.press('History')
  await parked.reached
  // What waits is still the drawing on screen: its This project half is pressed.
  await pane.press('This project')
  parked.release()
  await opening
  expect(await pane.draw()).toEqual(['Clear history', 'Back'])
  expect(questions(pane)).toEqual(['Ship?'])
  await pane.press('Clear history')
  await pane.draw()
  expect(pane.texts()[0]!.text).toBe('Delete 1 closed decision? This can’t be undone.')
  await pane.press('Delete')
  expect([pane.files.has(`${OTHER}/c2.json`), pane.files.has(`${PROJECT}/c1.json`)]).toEqual([true, false])
})

test('History pressed after Back while a clear runs is kept: the clear reads the history again once it ends, and it is drawn', async () => {
  const pane = await direct()
  await pane.draw()
  await pane.press('History')
  await pane.draw()
  await pane.press('Clear history')
  await pane.draw()
  const release = pane.holdRuns()
  const deleting = pane.press('Delete')
  await pane.draw()
  await pane.press('Back')
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
  // History's own read is reading this project's decision before the clear removes it.
  const parked = pane.holdRead(`${PROJECT}/c1.json`)
  const opening = pane.press('History')
  await parked.reached
  release()
  await deleting
  parked.release()
  await opening
  // The history the clear read again, with nothing left in it; History's own read, begun before the removal, dropped.
  expect(await pane.draw()).toEqual(['Back'])
  expect(pane.texts().map(t => t.text)).toEqual(['History', 'No closed decisions in this project.'])
})

test('a switch that can’t be read as the pane starts is logged, and the pane opens anyway', async () => {
  captured()
  const logs: string[] = []
  const opened: string[] = []
  const $ = {
    state: stateOver(new Map()),
    command: { register: async () => ({ command: 'captain-log' }) },
    // No root pinned, and the session's root can't be read: this project's folder can't be named.
    session: {
      root: async () => {
        throw new Error('EIO: the session’s root')
      },
    },
    ui: {
      open: async (spec: { id: string }) => {
        opened.push(spec.id)
        return { isPlaced: true }
      },
      invalidate: () => undefined,
      log: (text: string) => {
        logs.push(text)
      },
      status: () => undefined,
    },
  }
  await startPane($ as never)
  expect(logs).toEqual(['captain-log: reading the switch failed: Error: EIO: the session’s root'])
  expect(opened).toEqual(['captain-log'])
})

test('a switch that can’t be read at /captain-log is logged, and the pane opens anyway', async () => {
  const { of } = captured()
  const logs: string[] = []
  const opened: string[] = []
  const $ = {
    state: stateOver(new Map()),
    // No root pinned, and the session's root can't be read: this project's folder can't be named.
    session: {
      root: async () => {
        throw new Error('EIO: the session’s root')
      },
    },
    ui: {
      open: async (spec: { id: string }) => {
        opened.push(spec.id)
        return { isPlaced: true }
      },
      invalidate: () => undefined,
      log: (text: string) => {
        logs.push(text)
      },
      status: () => undefined,
    },
  }
  const ran = await of('command.run')[0]!($)
  expect(logs).toEqual(['captain-log: reading the switch failed: Error: EIO: the session’s root'])
  expect(opened).toEqual(['captain-log'])
  expect(ran).toEqual({ text: "Captain's Log opened." })
})

test('History whose own read fails is logged, and the next read opens no history', async () => {
  const pane = await direct()
  pane.files.set(SCOPE_FILE, JSON.stringify({ shape: 1, scope: 'project' }))
  await pane.draw()
  pane.knob.failLists = 1
  await pane.press('History')
  expect(pane.logs.filter(l => l.startsWith('captain-log: reading the history failed: '))).toHaveLength(1)
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
  await pane.read()
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
})

test('History pressed during a clear whose read again on its behalf fails: what waits stays, and the next read opens no history', async () => {
  const pane = await direct()
  // Keeps this project's folder present after the clear, so the clear's read again lists it.
  pane.files.set(SCOPE_FILE, JSON.stringify({ shape: 1, scope: 'project' }))
  await pane.draw()
  await pane.press('History')
  await pane.draw()
  await pane.press('Clear history')
  await pane.draw()
  const release = pane.holdRuns()
  const deleting = pane.press('Delete')
  await pane.draw()
  await pane.press('Back')
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
  const parked = pane.holdRead(`${PROJECT}/c1.json`)
  const opening = pane.press('History')
  await parked.reached
  // The clear's own read again can't list the folder.
  pane.knob.failLists = 1
  release()
  await deleting
  parked.release()
  await opening
  expect(pane.logs.filter(l => l.startsWith('captain-log: reading the history failed: '))).toHaveLength(1)
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
  await pane.read()
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
})

test('History pressed, its read dropped by a flip in the side bar, and the timer read’s read again fails: what waits stays, and the next read opens no history', async () => {
  const pane = await direct()
  pane.files.set(SCOPE_FILE, JSON.stringify({ shape: 1, scope: 'project' }))
  await pane.draw()
  const parked = pane.holdRead(`${PROJECT}/c1.json`)
  const opening = pane.press('History')
  await parked.reached
  // The side bar flips to All; the timer's read runs, and its listing of the main folder fails, which read.ts logs.
  pane.files.set(SCOPE_FILE, JSON.stringify({ shape: 1, scope: 'all' }))
  pane.knob.failLists = 1
  await expect(pane.read()).rejects.toThrow('EACCES')
  parked.release()
  await opening
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
  await pane.read()
  expect(await pane.draw()).toEqual(HEADING_BUTTONS)
})

test('History reads the switch before the folders, so it opens, and a clear of it acts, on the list the side bar shows now', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'c-there', 'infra', 60, { status: 'closed', closedAt: ago(5), project: '/projects/other' }, OTHER)
  raised(w, 'c-here', 'backend', 60, { status: 'closed', closedAt: ago(10) })
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  // The side bar flips to All, with no read of the folders since.
  switched(w, 'all')
  await ui.press({ key: 'history' })
  expect(await historyKeys(ui)).toEqual(['history:c-there', 'history:c-here'])
  await ui.press({ key: 'clear' })
  expect((await texts(ui))[0]).toBe('Delete 2 closed decisions? This can’t be undone.')
  await ui.press({ key: 'delete' })
  expect([w.files.has(`${OTHER}/c-there.json`), w.files.has(`${PROJECT}/c-here.json`)]).toEqual([false, false])
  await ui.unmount()
})

test('a read after a press of the switch that fails is logged, and the press still settles', withFolder, async ($, on) => {
  // No redraw reaches the kit: the switch pressed is the one drawn before History's redraw, as a quick second press is.
  const w = world(on)
  raised(w, 'h1', 'backend', 10)
  await started($, w)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'history' })
  // On All the history lists the main folder, which can't be listed now.
  w.knobs.listFails = 1
  await ui.press({ key: 'all-projects' })
  expect(JSON.parse(w.files.get(SCOPE_FILE)!)).toEqual({ shape: 1, scope: 'all' })
  expect(w.logs.filter(l => l.startsWith('captain-log: updating the pane after the switch failed: ') && l.endsWith(`EACCES: ${FOLDER}`))).toHaveLength(1)
  await ui.unmount()
})

test('after a reload with the pane hidden, the switch is read before anything draws: the strip and the list above a dialog follow it', withFolder, async ($, on) => {
  // This test's own load of the plugin stands for the reload: its copy of the module starts on This project, and the
  // project's file says All.
  const w = world(on)
  reloadedHidden(on, ['h1', 'o1'], [entryOf('o1', 'infra', 50, OTHER, '/projects/other'), entryOf('h1', 'backend', 10, PROJECT, ROOT)])
  switched(w, 'all')
  // The session's start runs again at the reload; the read it sets off hasn't run.
  await $.session.start(START)
  const band = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await texts(band)).toEqual(['2 decisions waiting · infra, backend'])
  await band.unmount()
  const dialog = await $.ui.mount({ ...DIALOG, surface: 'terminal' })
  expect((await texts(dialog))[0]).toBe('Also waiting on you (2) · infra, backend')
  await dialog.unmount()
})

test('on This project the empty lines say so of this project, under the count of what waits elsewhere, on every surface', withFolder, async ($, on) => {
  const w = redrawing(on)
  raised(w, 'o1', 'infra', 50, { project: '/projects/other' }, OTHER)
  raised(w, 'c-there', 'oracle', 60, { status: 'closed', closedAt: ago(5), project: '/projects/other' }, OTHER)
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toEqual(['Waiting on you', 'Nothing is waiting on you in this project.'])
    expect((await ui.find({ type: 'Button', key: 'other-projects' }))?.props.label).toBe('1 more in other projects')
    await ui.press({ key: 'history' })
    expect(await texts(ui)).toEqual(['History', 'No closed decisions in this project.'])
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('on All the empty lines say so of every project, on every surface', withFolder, async ($, on) => {
  const w = redrawing(on)
  switched(w, 'all')
  await started($, w)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toEqual(['Waiting on you', 'Nothing is waiting on you.'])
    await ui.press({ key: 'history' })
    expect(await texts(ui)).toEqual(['History', 'No closed decisions.'])
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('hidden on All projects: the strip counts every project’s, and a waiting decision raised in another project reopens the pane', withFolder, async ($, on) => {
  const w = world(on)
  hidden(on, ['h1', 'o1'])
  switched(w, 'all')
  raised(w, 'o1', 'infra', 50, { project: '/projects/other' }, OTHER)
  raised(w, 'h1', 'backend', 10)
  await started($, w)
  expect(w.opened).toEqual([])
  const band = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await texts(band)).toEqual(['2 decisions waiting · infra, backend'])
  await band.unmount()
  raised(w, 'o2', 'oracle', 0, { project: '/projects/other' }, OTHER)
  await w.clock.advance(30_000)
  expect(w.opened).toEqual(['captain-log'])
})

test('/clear after the root moved keeps the pinned root, and pins the root where the session is if the session’s state lost it', withFolder, async ($, on) => {
  const w = world(on)
  const root = heldRoot(on)
  raised(w, 'h1', 'backend', 20)
  raised(w, 'o1', 'infra', 10, { project: '/projects/other' }, OTHER)
  await started($, w)
  const thisProject = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
    const questions = (await texts(ui)).filter(t => t.endsWith('Ship it?'))
    await ui.unmount()
    return questions
  }
  // A /cd, then /clear: the session's state kept the root pinned at the start.
  w.session.root = '/projects/other'
  await $.classic.SessionStart({ source: 'clear' })
  expect(await thisProject()).toEqual(['backend: Ship it?'])
  // A host that lost the session's state by the /clear: pinned where the session is, and a later /cd moves nothing.
  root.lose()
  await $.classic.SessionStart({ source: 'clear' })
  w.session.root = '/projects/third'
  expect(await thisProject()).toEqual(['infra: Ship it?'])
})

test('each direct() pane starts on This project, whatever switch an earlier one left this file’s copy of the module on', async () => {
  const lines = (pane: Awaited<ReturnType<typeof direct>>) => pane.texts().map(t => t.text).filter(t => t.startsWith('Nothing is waiting'))
  const first = await direct()
  await first.draw()
  await first.press('All projects')
  await first.draw()
  expect(lines(first)).toEqual(['Nothing is waiting on you.'])
  // The next pane's first drawing, before any read of its folder could set the switch.
  const second = await direct()
  await second.draw()
  expect(lines(second)).toEqual(['Nothing is waiting on you in this project.'])
})
