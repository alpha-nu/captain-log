import { atom, read, update } from 'claude-code'
import type { EngineInterface as Dollar, ProcessRunResult, Register, RenderNode, UiOpenResult } from 'claude-code'
import type { AnswerFile, DecisionEntry, Scope } from '../types'
import { refresh } from './delivery'
import {
  SHAPE,
  allFolders,
  answerPath,
  clearClosed,
  ownFolder,
  pinProject,
  projectRootOf,
  readClosed,
  readDecision,
  readScope,
  withoutControls,
  writeScope,
} from './store'
import type { Settings } from './store'

/** The pane's id: the key `ui.open`, `ui.close` and the `ui.render` hook share. */
export const PANE = 'captain-log'
const TITLE = "Captain's Log"

/**
 * The list delivery.ts writes, read here. The validator takes only a source
 * written in this file, so the reference and its shape tag are repeated:
 * they must match delivery.ts's word for word, and the pane's tests read
 * what a real read of the folder wrote.
 */
const list = atom({ plugin: 'captain-log', key: 'list' } as const, [] as DecisionEntry[], { shape: 'list-4' })

/** Every unclosed id read, every project's, when the owner closed the pane with its ✕; null while it's shown. */
const seenAtHide = atom({ plugin: 'captain-log', key: 'seenAtHide' } as const, null as string[] | null)
/** Decisions whose press in this session lost the race to link the answer file. */
const lost = atom({ plugin: 'captain-log', key: 'lost' } as const, [] as string[])
/**
 * This session's project root as pinned at its start: store.ts's, repeated here as `list` is, so a drawing that reads
 * it is drawn again once the root is pinned. Its reference and default must match store.ts's.
 */
const projectRoot = atom({ plugin: 'captain-log', key: 'projectRoot' } as const, null as string | null)

/** The plugin's setting, as `registerPane` was given it: `afterRead`, which read.ts calls with `$` alone, needs it too. */
let setting: Settings
/**
 * This project's switch as last read from `.scope.json` in its folder, which the side bar shares: read again at each
 * read of the folders and as the pane opens, so a flip in the side bar shows here within one read.
 */
let scope: Scope = 'project'

/** Decisions with a press under way here: a second press on one sends nothing. */
const pressing = new Set<string>()
/** Decisions whose answer file this module linked: its own answer never reads as one given elsewhere. */
const linkedHere = new Set<string>()
/** Decisions a press here found closed by their lane: nothing was sent, and their cards say so. */
const closedAtPress = new Set<string>()

/**
 * Whether the pane shows its history in place of what waits: from the press of History, though what waits stays drawn
 * until the history's first read lands, to the next change of view. Which view shows is this session's own and never
 * stored, so a reload shows what waits.
 */
let isHistory = false
/** Closed decisions as a read of the history listed them, newest first, with the switch they were read under. */
type Listed = { scope: Scope; entries: DecisionEntry[] }
/** The history as last read; null from a press of History until its first read lands. */
let closed: Listed | null = null
/** The history's page, from 1, the newest first. */
let page = 1
/**
 * Counts the changes of view, of the switch, and the clears: a read of the history takes effect only if none came
 * after it began.
 */
let epoch = 0
/**
 * The history as it was when Clear history was pressed, which Delete removes: the confirm line names its count; null
 * while the History heading shows.
 */
let confirming: Listed | null = null
/** Whether a clear runs: Clear history is greyed until it ends. */
let isClearing = false

/** History cards drawn at most at once: the engine keeps only so much text in one tree. */
const HISTORY_PAGE = 25

/**
 * Sets the pane back to what waits, on its first page of history: a change of
 * view, so a read of the history begun before it is dropped, and a confirm of
 * Clear history with it. A press that found its decision closed is forgotten: a
 * read takes that decision off the list. Every caller redraws, or draws next
 * anyway; the tests call it to start from what waits.
 */
export function toWaiting(): void {
  epoch += 1
  isHistory = false
  page = 1
  confirming = null
  closedAtPress.clear()
}

/** The list as the switch shows it: this project's folder alone on This project, every project's on All. */
function inScope(entries: DecisionEntry[], own: string): DecisionEntry[] {
  return scope === 'project' ? entries.filter(e => e.folder === own) : entries
}

/** The folders the switch shows: this project's alone on This project, every project's folder on All. */
async function foldersInScope($: Dollar): Promise<string[]> {
  return scope === 'project' ? [await ownFolder($, setting)] : allFolders($, setting)
}

/**
 * Where this session stands: its project root as pinned at its start, which puts this project's decisions first,
 * and its project's folder, which This project shows. Only reads, so a drawing may call it; the pane's own read of
 * the pinned root is what draws that drawing again once the root is pinned.
 */
async function hereOf($: Dollar): Promise<{ root: string; own: string }> {
  await read($, projectRoot)
  return { root: await projectRootOf($), own: await ownFolder($, setting) }
}

/**
 * Reads this project's switch again, as the side bar may have flipped it. A change drops every read of the history
 * under way, and a confirm of Clear history, each of the list the switch showed before; every caller then reads the
 * history again if it is shown, or asked for. It sets the status line's count to the list the switch now shows, and
 * draws the pane, the strip and the list above a dialog again.
 */
async function rereadScope($: Dollar): Promise<void> {
  const own = await ownFolder($, setting)
  const stored = await readScope($, own)
  if (stored === scope) return
  scope = stored
  epoch += 1
  confirming = null
  $.ui.status(countLine(inScope(await read($, list), own)))
  $.ui.invalidate('ui.render')
}

/** `wanted` as a page of a history of `total`: from 1 to its last page, one page when it's empty. */
function pageWithin(wanted: number, total: number): number {
  return Math.min(Math.max(wanted, 1), Math.max(1, Math.ceil(total / HISTORY_PAGE)))
}

/**
 * Above a question dialog the engine takes at most 48 rows on desktop, VS
 * Code and mobile, counted at 40 columns, and refuses a taller tree (the
 * `AskUserQuestion` props in the types); the terminal shows only its last
 * screenful, 12 rows, so 48 is right for VS Code only. How it counts, measured under the plugin test kit at
 * 2.1.332: a text, or a button's label, takes a row per line plus one for
 * every 40 columns it spans, newlines left out; a typed-answer field takes 1;
 * a box adds its gap once per child, and its top and bottom margins; the
 * dialog's own card takes none.
 */
const DIALOG_ROWS = 48
const DIALOG_COLUMNS = 40

/**
 * The characters up to U+FFFF the engine counts two columns wide, as the first
 * and last of each run: Unicode's East Asian Wide and Fullwidth, and the few
 * more a sweep of every other one measured two wide, 2026-11-28 (✌ and ㉈
 * among them). A character past U+FFFF is two UTF-16 units, which the engine
 * never counts wider. A combining mark counts one here and at most one there,
 * but for the two this lists, U+302E and U+302F, which the engine counts two.
 */
const WIDE: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f], [0x17a4, 0x17a4], [0x17d8, 0x17d8], [0x231a, 0x231b], [0x2329, 0x232a], [0x23e9, 0x23ec],
  [0x23f0, 0x23f0], [0x23f3, 0x23f3], [0x25fd, 0x25fe], [0x2614, 0x2615], [0x261d, 0x261d], [0x2630, 0x2637],
  [0x2648, 0x2653], [0x267f, 0x267f], [0x268a, 0x268f], [0x2693, 0x2693], [0x26a1, 0x26a1], [0x26aa, 0x26ab],
  [0x26bd, 0x26be], [0x26c4, 0x26c5], [0x26ce, 0x26ce], [0x26d4, 0x26d4], [0x26ea, 0x26ea], [0x26f2, 0x26f3],
  [0x26f5, 0x26f5], [0x26f9, 0x26fa], [0x26fd, 0x26fd], [0x2705, 0x2705], [0x270a, 0x270d], [0x2728, 0x2728],
  [0x274c, 0x274c], [0x274e, 0x274e], [0x2753, 0x2755], [0x2757, 0x2757], [0x2795, 0x2797], [0x27b0, 0x27b0],
  [0x27bf, 0x27bf], [0x2b1b, 0x2b1c], [0x2b50, 0x2b50], [0x2b55, 0x2b55], [0x2e3a, 0x2e3b], [0x2e80, 0x2e99],
  [0x2e9b, 0x2ef3], [0x2f00, 0x2fd5], [0x2ff0, 0x3029], [0x302e, 0x303e], [0x3041, 0x3096], [0x309b, 0x30ff],
  [0x3105, 0x312f],
  [0x3131, 0x318e], [0x3190, 0x31e5], [0x31ef, 0x321e], [0x3220, 0xa48c], [0xa490, 0xa4c6], [0xa960, 0xa97c],
  [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe10, 0xfe19], [0xfe30, 0xfe52], [0xfe54, 0xfe66], [0xfe68, 0xfe6b],
  [0xff01, 0xff60], [0xffe0, 0xffe6]
]

/** The columns a text spans as the engine counts them. */
function columnsOf(text: string): number {
  let columns = text.length
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i)
    if (WIDE.some(([first, last]) => unit >= first && unit <= last)) columns += 1
  }
  return columns
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Nov 27, 13:40", in this machine's time. */
function when(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A project's name: the last part of its root folder. */
function projectName(root: string): string {
  return root.split('/').filter(Boolean).pop() ?? root
}

function waiting(entries: DecisionEntry[]): DecisionEntry[] {
  return entries.filter(e => e.answer === null)
}

/** "backend, infra": each asking lane once, in the entries' order. */
function lanesOf(entries: DecisionEntry[]): string {
  return [...new Set(entries.map(e => e.lane))].join(', ')
}

/** "2 decisions waiting · backend, infra"; undefined when nothing waits. */
function countLine(entries: DecisionEntry[]): string | undefined {
  const open = waiting(entries)
  if (open.length === 0) return undefined
  return `${open.length} ${open.length === 1 ? 'decision' : 'decisions'} waiting · ${lanesOf(open)}`
}

/** This project's decisions first, each group oldest first, as the read left them. */
function ordered(entries: DecisionEntry[], root: string): DecisionEntry[] {
  return [...entries.filter(e => e.project === root), ...entries.filter(e => e.project !== root)]
}

/** The recommended option first, the rest in the order the lane gave them. */
function optionsOf(entry: DecisionEntry) {
  const first = entry.options.filter(o => o.label === entry.recommended)
  return [...first, ...entry.options.filter(o => o.label !== entry.recommended)]
}

/** A line break as the engine counts one: a lone carriage return breaks a line too. */
const BREAK = /\r\n|\r|\n/g

/** Rows the engine counts for a text above a question dialog. */
function textRows(text: string): number {
  return text.split(BREAK).length + Math.floor(columnsOf(text.replace(BREAK, '')) / DIALOG_COLUMNS)
}

/** Rows the engine counts for a tree drawn above a question dialog, the dialog's own `card` taking none. */
function rowsOf(node: RenderNode, card: RenderNode): number {
  if (node === card) return 0
  if (typeof node === 'string') return textRows(node)
  switch (node.type) {
    case 'Text':
      return textRows((node.children ?? []).join(''))
    case 'Button':
      return textRows(node.props.label)
    case 'Input':
      return 1
    case 'Box': {
      const children = node.children ?? []
      const { gap = 0, marginTop = 0, marginBottom = 0 } = node.props ?? {}
      const inside = children.reduce((rows, child) => rows + rowsOf(child, card), 0)
      return inside + Number(gap) * children.length + Number(marginTop) + Number(marginBottom)
    }
    default:
      throw new Error(`captain-log: no row count for a ${node.type} above a question dialog`)
  }
}

/** "my-app · Nov 27, 13:40": the asking project and when it asked. */
function placeLine(entry: DecisionEntry): string {
  return `${projectName(entry.project)} · ${when(entry.raisedAt)}`
}

function askedLine(entry: DecisionEntry): string {
  return `${entry.lane} · ${placeLine(entry)}`
}

/**
 * The pane's colours, named by the person's theme so the cards read in a light
 * theme and a dark one. A waiting card's edge, and the lane's outlined chip,
 * take no colour: a Box border with none draws the theme's widget border. Two
 * raw colours stay: the count's white figure, as on the theme's button blue in
 * both default themes, and a lost press's amber, which the theme's `warning`
 * is not in VS Code.
 */
const PAINT = {
  /**
   * A card's ground, and the strip's above the message box: VS Code's name for its editor ground, which no
   * engine key names; a surface that doesn't know it draws its own, and the card's border and theme text keep it readable.
   */
  ground: 'userMessageBackground',
  /** A card's main words: its question, and the recommended option's tag and what it changes. */
  text: 'text',
  /** A card's other words: its project and when, and every line under the main ones. */
  secondary: 'inactive',
  /** The count beside the heading, and its figure. */
  count: 'suggestion',
  countText: '#FFFFFF',
  /** The recommended option's frame. */
  pickEdge: 'suggestion',
  /** An answered card's edge, and that of a card whose press here lost. */
  answered: 'success',
  lost: '#CCA700',
} as const

/**
 * Opens the pane: `isPlaced` once a surface draws it, else why it doesn't.
 * The strip above the message box asks again whether it's drawn, since an
 * open writes nothing it reads.
 */
async function openPane($: Dollar): Promise<UiOpenResult> {
  try {
    return await $.ui.open({ id: PANE, title: TITLE })
  } catch (error) {
    $.ui.log(`captain-log: opening the pane failed: ${String(error)}`)
    return { isPlaced: false, reason: String(error) }
  } finally {
    $.ui.invalidate('ui.render')
  }
}

/** Whether a surface draws the pane now, as the engine records it. */
async function isDrawn($: Dollar): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced)
}

/**
 * Opens the pane on what waits and, once a surface draws it, forgets the hide.
 * The switch is read first, so the pane opens on the list the side bar shows.
 * Undrawn, as in a terminal too narrow for an unasked pane, it stays hidden, so
 * a later read asks again. Every caller shows what waits: /captain-log, Show,
 * and a reopen for a waiting decision not read at the ✕, so the history gives way.
 * A switch that can't be read is logged, and the pane opens on the one the
 * module holds.
 */
async function show($: Dollar): Promise<UiOpenResult> {
  toWaiting()
  try {
    await rereadScope($)
  } catch (error) {
    $.ui.log(`captain-log: reading the switch failed: ${String(error)}`)
  }
  const opened = await openPane($)
  if (opened.isPlaced) await update($, seenAtHide, () => null)
  return opened
}

/**
 * The pane's part of the session's start, called from the plugin's one
 * `session.start` hook in register.tsx: a plugin may hook `session.start` only
 * once without a matcher. It registers /captain-log, which runs at once even
 * while Claude is working, reads the switch, and opens the pane unless the
 * owner hid it, which a module reload keeps. The switch is read before anything
 * draws, hidden or not: a reload sets the module's copy back to This project,
 * and the strip and the list above a dialog draw from it too. A switch that
 * can't be read is logged, and the pane opens on the one the module holds.
 */
export async function startPane($: Dollar): Promise<void> {
  await $.command.register({
    name: 'captain-log',
    description: 'Show the decisions waiting on you',
    immediate: true,
  })
  try {
    await rereadScope($)
  } catch (error) {
    $.ui.log(`captain-log: reading the switch failed: ${String(error)}`)
  }
  if ((await read($, seenAtHide)) === null) await openPane($)
}

/**
 * Runs after each read of the folders (read.ts: register.tsx's timers, and each
 * raise and close in tools.ts), after a press and after a flip of the switch:
 * the switch read again, the count in the status line, and a hidden pane
 * reopened for a waiting decision in the switch's scope not read when the owner
 * hid it, each from the list as the switch shows it. It reads `captain-log.list` and never
 * writes it. While the pane shows the history, it reads the closed decisions
 * again, so one closed meanwhile appears, on the page shown or the last one left.
 */
export async function afterRead($: Dollar): Promise<void> {
  await rereadScope($)
  const all = await read($, list)
  const entries = inScope(all, await ownFolder($, setting))
  $.ui.status(countLine(entries))
  const ids = await read($, lost)
  if (ids.some(id => !all.some(e => e.id === id))) {
    await update($, lost, kept => kept.filter(id => all.some(e => e.id === id)))
  }
  const seen = await read($, seenAtHide)
  if (seen !== null && waiting(entries).some(e => !seen.includes(e.id))) await show($)
  if (isHistory) await rereadHistory($)
}

/**
 * The closed decisions read for the history, from the folders the switch shows now, which are listed again each time,
 * so a project's folder made since the history opened is read too. Taken, with the switch they were read under, only
 * if neither the view nor the switch has changed, and no clear has ended, since the read began. A read that fails
 * before any list has landed since History was pressed sets the pane back to what waits, as before the press, so no
 * later read opens the history unbidden; the failure reaches the caller, which logs it.
 */
async function rereadHistory($: Dollar): Promise<void> {
  const begun = epoch
  const under = scope
  let entries: DecisionEntry[]
  try {
    entries = await readClosed($, await foldersInScope($))
  } catch (error) {
    if (closed === null) isHistory = false
    throw error
  }
  if (epoch !== begun) return
  closed = { scope: under, entries }
  page = pageWithin(page, entries.length)
  $.ui.invalidate('ui.render')
}

/**
 * The history in place of what waits, on its first page, asked for at the press: what waits stays drawn until the
 * history's first read lands, so it is drawn with what it read, and not at all if the view changes first, as when the
 * ✕ or /captain-log comes while it reads. A read dropped by a change of the switch or by a clear is followed by the
 * history's next, which a clear ending makes at once, so the press is never lost to either. The switch is read before
 * the folders, so the history, and a clear of it, cover the folders the side bar shows now. A history that can't be
 * read is logged, and what waits stays, as before the press.
 */
async function openHistory($: Dollar): Promise<void> {
  epoch += 1
  isHistory = true
  closed = null
  page = 1
  try {
    await rereadScope($)
    await rereadHistory($)
  } catch (error) {
    $.ui.log(`captain-log: reading the history failed: ${String(error)}`)
    // The switch's read can fail here too, before the history's read that would set the pane back.
    if (closed === null) isHistory = false
  }
}

/** Clear history pressed: the heading becomes the confirm line, which names the closed decisions the history lists now. */
function askClear($: Dollar): void {
  confirming = closed
  $.ui.invalidate('ui.render')
}

/** Cancel pressed: the History heading again. */
function cancelClear($: Dollar): void {
  confirming = null
  $.ui.invalidate('ui.render')
}

/**
 * Delete pressed: removes exactly the closed decisions the confirm line counted, each with its answer; then the
 * history is read again, if it shows or History was pressed meanwhile, so it shows what is left, or what closed since
 * the count. The switch is read first: unless it is the one the counted list was read under, nothing is removed, and
 * the history read again is the one the switch shows now, under its heading, for Clear history to be pressed again.
 * Clear history stays greyed until that read is drawn, so it is never pressable over the decisions just removed. A
 * read of the history begun before the clear ended may have listed what it removed: the clear counts as a change, so
 * that read is dropped. A second press of Delete before the redraw finds the confirm gone and removes nothing more.
 */
async function clearHistory($: Dollar): Promise<void> {
  const named = confirming
  if (named === null) return
  confirming = null
  isClearing = true
  $.ui.invalidate('ui.render')
  try {
    await rereadScope($)
    if (scope === named.scope) await clearClosed($, named.entries)
  } catch (error) {
    $.ui.log(`captain-log: clearing the history failed: ${String(error)}`)
  }
  epoch += 1
  try {
    if (isHistory) await rereadHistory($)
  } catch (error) {
    $.ui.log(`captain-log: reading the history failed: ${String(error)}`)
  }
  isClearing = false
  $.ui.invalidate('ui.render')
}

/**
 * The switch, or the other-projects line, pressed: saved in this project's folder, where the side bar reads it, then
 * read back with the list, as a flip in the side bar is. A switch that isn't saved stays as it was.
 */
async function switchTo($: Dollar, wanted: Scope): Promise<void> {
  try {
    await writeScope($, await ownFolder($, setting), wanted)
  } catch (error) {
    $.ui.log(`captain-log: the switch failed: ${String(error)}`)
  }
  try {
    await afterRead($)
  } catch (error) {
    $.ui.log(`captain-log: updating the pane after the switch failed: ${String(error)}`)
  }
}

/** What waits, in place of the history. */
function closeHistory($: Dollar): void {
  toWaiting()
  $.ui.invalidate('ui.render')
}

/**
 * Another page of the history: `by` 1 for older decisions, -1 for newer. A
 * second press before the redraw reaches the button drawn before the first, so
 * the page stays within the history.
 */
function turnPage($: Dollar, by: number): void {
  page = pageWithin(page + by, closed?.entries.length ?? 0)
  $.ui.invalidate('ui.render')
}

/**
 * Records the owner's words as `<id>.answer.json`, created only if it isn't
 * there: written to a temporary file of this session's, then linked into
 * place, and `ln` refuses a target that exists. Then one read, so the list
 * shows the answer, and the raising session, if it is this one, gets it now.
 *
 * The list may be a read old, so a decision its lane has closed since can
 * still be pressed: an answer to it would never be delivered. Nothing is
 * linked, and its card says so, with no read after, which would take the card
 * off the list; the next read moves it to the history.
 */
async function press($: Dollar, entry: DecisionEntry, words: string): Promise<void> {
  if (pressing.has(entry.id)) return
  pressing.add(entry.id)
  try {
    const folder = entry.folder
    // A file caught mid-write reads as null, as a lane's rewrite of it looks: pressed on, so no answer is dropped. A
    // file of a shape this session doesn't read reads as null too, and is pressed on alike.
    if ((await readDecision($, folder, entry.id))?.status === 'closed') {
      closedAtPress.add(entry.id)
      $.ui.log(`captain-log: ${entry.lane} closed ${entry.id} before the answer; nothing was sent`)
      $.ui.invalidate('ui.render')
      return
    }
    const target = answerPath(folder, entry.id)
    let linking: ProcessRunResult | null = null
    if (!(await $.fs.exists(target))) {
      const temp = `${folder}/${entry.id}.answer.${await $.session.id()}.tmp`
      const answer: AnswerFile = { shape: SHAPE, answer: words, answeredAt: new Date(await $.clock.now()).toISOString() }
      await $.fs.write(temp, `${JSON.stringify(answer, null, 2)}\n`)
      linking = await $.process.run(['ln', temp, target])
      await $.process.run(['rm', '-f', temp])
      if (linking.exitCode === 0) linkedHere.add(entry.id)
    }
    if (!linkedHere.has(entry.id)) {
      // An answer file this module didn't link was given elsewhere. With none
      // there, the link failed for some other reason: nothing was sent, and the
      // buttons stay.
      if (await $.fs.exists(target)) await update($, lost, ids => (ids.includes(entry.id) ? ids : [...ids, entry.id]))
      else $.ui.log(`captain-log: the answer to ${entry.id} wasn't recorded: ln exited ${linking?.exitCode}: ${linking?.stderr.trim()}`)
    }
    await refresh($, await allFolders($, setting))
    await afterRead($)
  } catch (error) {
    $.ui.log(`captain-log: recording the answer to ${entry.id} failed: ${String(error)}`)
  } finally {
    pressing.delete(entry.id)
  }
}

type Elements = ReturnType<Dollar['ui']['resolve']>

/**
 * What differs by surface. The terminal draws whole rows and a border a cell
 * wide and a row tall; desktop and VS Code draw part of a row, and a border as
 * a hairline. `indent` lines the options outside the recommended one's box up
 * with its button: the box's padding plus its border. The lane's outlined
 * chip would take a row above and below on the terminal, so there the lane
 * is its words alone.
 */
type Layout = {
  indent: number
  pickPaddingY: number
  optionGap: number
  stripPaddingY: number
  isLaneOutlined: boolean
  /** Between the heading's rows: the heading, the switch, the other-projects line; and the confirm line's two. */
  headingGap: number
  /** Between the switch's two buttons: the terminal's `[ label ]` buttons need a cell to read as two. */
  switchGap: number
}

function layoutOf(surface: string): Layout {
  return surface === 'terminal'
    ? { indent: 2, pickPaddingY: 0, optionGap: 0, stripPaddingY: 0, isLaneOutlined: false, headingGap: 0, switchGap: 1 }
    : { indent: 1, pickPaddingY: 0.5, optionGap: 0.4, stripPaddingY: 0.5, isLaneOutlined: true, headingGap: 0.4, switchGap: 0.5 }
}

/** A card's frame: the theme's message ground, edged with its widget border unless a card colours it. */
const frame = { flexDirection: 'column', gap: 1, backgroundColor: PAINT.ground, borderStyle: 'round', paddingX: 2, paddingY: 1 } as const

/** A card's head: the asking lane's chip, the project and when, then the question. */
function askedTree(els: Elements, entry: DecisionEntry, layout: Layout) {
  const { Box, Text } = els
  const lane = (
    <Text size="caption" weight="semibold" color={PAINT.text}>
      {entry.lane}
    </Text>
  )
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" alignItems="center" gap={1}>
        {layout.isLaneOutlined ? (
          <Box borderStyle="round" paddingX={1}>
            {lane}
          </Box>
        ) : (
          lane
        )}
        <Text size="caption" color={PAINT.secondary}>
          {placeLine(entry)}
        </Text>
      </Box>
      <Text size="body" weight="semibold" color={PAINT.text}>
        {entry.question}
      </Text>
    </Box>
  )
}

/**
 * One decision as a card in the pane: the asking lane's chip, the project and
 * when, the question, then its options and the typed-answer field. Once there
 * is an answer it stands in their place, the edge green, or amber when this
 * window's press lost to an answer given elsewhere. A decision a press here
 * found closed by its lane says so in their place.
 *
 * The recommended option sits in a box of its own; the others have none.
 */
function cardTree($: Dollar, els: Elements, entry: DecisionEntry, isLost: boolean, layout: Layout) {
  const { Box, Text, Button, Input } = els
  const asked = askedTree(els, entry, layout)
  if (entry.answer !== null) {
    const { answer, answeredAt } = entry.answer
    return (
      <Box key={entry.id} {...frame} borderColor={isLost ? PAINT.lost : PAINT.answered}>
        {asked}
        <Box flexDirection="column">
          {isLost ? (
            <Text color="warning">{`Already answered elsewhere: “${answer}” · ${when(answeredAt)}`}</Text>
          ) : (
            <Text color="success">{`You answered: “${answer}” · ${when(answeredAt)}`}</Text>
          )}
          <Text size="footnote" color={PAINT.secondary}>
            {isLost ? 'Your press here was not sent.' : `Sent to ${entry.lane}. It leaves this list once ${entry.lane} closes it.`}
          </Text>
        </Box>
      </Box>
    )
  }
  if (closedAtPress.has(entry.id)) {
    return (
      <Box key={entry.id} {...frame}>
        {asked}
        <Text size="body" color={PAINT.secondary}>
          Closed before your answer; nothing was sent.
        </Text>
      </Box>
    )
  }
  return (
    <Box key={entry.id} {...frame}>
      {asked}
      <Box flexDirection="column" rowGap={layout.optionGap}>
        {optionsOf(entry).map((option, i) => {
          const isPick = option.label === entry.recommended
          // The others' buttons are the quieter grey, so the recommended one leads.
          const button = (
            <Button
              key={`${entry.id}:${i}`}
              label={option.label}
              variant={isPick ? 'primary' : 'secondary'}
              dimColor={!isPick}
              onPress={() => press($, entry, option.label)}
            />
          )
          return isPick ? (
            <Box
              key={`${entry.id}:option:${i}`}
              flexDirection="column"
              borderStyle="round"
              borderColor={PAINT.pickEdge}
              paddingX={1}
              paddingY={layout.pickPaddingY}
            >
              <Box flexDirection="row" alignItems="center" gap={1}>
                {button}
                <Text size="caption" weight="semibold" color={PAINT.text}>
                  ★ Recommended
                </Text>
              </Box>
              <Text size="footnote" color={PAINT.text}>
                {option.changes}
              </Text>
            </Box>
          ) : (
            <Box key={`${entry.id}:option:${i}`} flexDirection="column" paddingX={layout.indent}>
              <Box flexDirection="row">{button}</Box>
              <Text size="footnote" color={PAINT.secondary}>
                {option.changes}
              </Text>
            </Box>
          )
        })}
      </Box>
      <Box key={`${entry.id}:typed`} flexDirection="row">
        <Box flexGrow={1} flexDirection="column">
          <Input
            key={`${entry.id}:answer`}
            placeholder="Or type your answer and press Enter"
            submitLabel="send"
            onSubmit={value => {
              const words = withoutControls(value)
              return words.trim() === '' ? undefined : press($, entry, words)
            }}
          />
        </Box>
      </Box>
    </Box>
  )
}

/**
 * The pane: the heading, with the count of what waits and the lanes that ask
 * beside it, or a line saying nothing waits (in this project, on This
 * project), and the History button at the row's right end, the lanes wrapping
 * under the heading in a narrow pane; under it the switch, All projects | This
 * project, the one shown the primary button, and on This project the line
 * counting what waits in other projects, which switches to All projects; then a
 * card for each decision listed, answered ones included, which wait on no one
 * and so aren't counted. `entries` and `lanes` are the list as the switch shows
 * it, `others` what waits outside it.
 */
function paneTree(
  $: Dollar,
  els: Elements,
  entries: DecisionEntry[],
  lanes: string,
  shownScope: Scope,
  others: number,
  lostIds: string[],
  layout: Layout,
) {
  const { Box, Text, Button } = els
  const open = waiting(entries).length
  // The switch's half for `to`: the primary button while it's shown, else the quieter grey.
  const half = (key: string, label: string, to: Scope) => (
    <Button
      key={key}
      label={label}
      variant={shownScope === to ? 'primary' : 'secondary'}
      dimColor={shownScope !== to}
      onPress={() => switchTo($, to)}
    />
  )
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column" gap={layout.headingGap}>
        <Box flexDirection="row" alignItems="center" gap={1}>
          <Box flexDirection="row" flexWrap="wrap" flexGrow={1} alignItems="center" justifyContent="space-between" columnGap={1}>
            <Box flexDirection="row" alignItems="center" gap={1}>
              <Text size="heading" weight="semibold">
                Waiting on you
              </Text>
              {open > 0 && (
                <Box backgroundColor={PAINT.count} paddingX={1}>
                  <Text size="caption" weight="bold" color={PAINT.countText}>
                    {String(open)}
                  </Text>
                </Box>
              )}
            </Box>
            {open > 0 && (
              <Text size="caption" dimColor>
                {lanes}
              </Text>
            )}
          </Box>
          <Button key="history" label="History" variant="secondary" dimColor onPress={() => openHistory($)} />
        </Box>
        <Box flexDirection="row" alignItems="center" columnGap={layout.switchGap}>
          {half('all-projects', 'All projects', 'all')}
          {half('this-project', 'This project', 'project')}
        </Box>
        {others > 0 && (
          <Box flexDirection="row">
            <Button
              key="other-projects"
              label={`${others} more in other projects`}
              variant="secondary"
              dimColor
              onPress={() => switchTo($, 'all')}
            />
          </Box>
        )}
      </Box>
      {open === 0 && (
        <Text size="footnote" dimColor>
          {shownScope === 'project' ? 'Nothing is waiting on you in this project.' : 'Nothing is waiting on you.'}
        </Text>
      )}
      {entries.map(entry => cardTree($, els, entry, lostIds.includes(entry.id), layout))}
    </Box>
  )
}

/**
 * One closed decision, read-only, in a waiting card's frame: its head, then
 * the answer given and when, with the options not picked, or that it closed
 * without one, straight under the question. No button, no field, and no
 * coloured edge. An answer picks the option whose label it is, spaces at
 * either end aside, so a typed answer of a label's words picks that option.
 */
function historyCardTree(els: Elements, entry: DecisionEntry, layout: Layout) {
  const { Box, Text } = els
  const { answer } = entry
  const unpicked = entry.options.filter(o => o.label.trim() !== answer?.answer.trim()).map(o => o.label)
  const notPicked = `Not picked: ${unpicked.join(', ')}`
  return (
    <Box key={`history:${entry.id}`} {...frame}>
      <Box flexDirection="column">
        {askedTree(els, entry, layout)}
        {answer === null ? (
          <Box flexDirection="column">
            <Text size="body" color={PAINT.secondary}>
              Closed without an answer
            </Text>
            <Text size="footnote" color={PAINT.secondary}>
              {notPicked}
            </Text>
          </Box>
        ) : (
          <Box flexDirection="column">
            <Text size="body" weight="medium" color={PAINT.text}>
              {`You answered: “${answer.answer}”`}
            </Text>
            <Text size="footnote" color={PAINT.secondary}>
              {unpicked.length === 0 ? when(answer.answeredAt) : `${when(answer.answeredAt)} · ${notPicked}`}
            </Text>
          </Box>
        )}
      </Box>
    </Box>
  )
}

/**
 * The history in the pane's body: the heading, with the count of what's
 * closed beside it, a plain grey figure that no one takes for a button, and
 * Clear history and Back at the row's right end; then one page of closed
 * decisions as read-only cards, newest first, or a line saying none is closed
 * (in this project, on This project). Past one page, a footer says which are
 * shown, with Newer and Older to the pages either side, so the history reaches
 * back to the first decision.
 *
 * Clear history shows only while there is something to clear, and is greyed,
 * its words alone, while a clear runs. Pressed, the heading becomes the confirm
 * line, naming the count `confirm` holds, with Delete and Cancel under it.
 */
function historyTree(
  $: Dollar,
  els: Elements,
  entries: DecisionEntry[],
  shownPage: number,
  confirm: readonly DecisionEntry[] | null,
  isClearRunning: boolean,
  shownScope: Scope,
  layout: Layout,
) {
  const { Box, Text, Button } = els
  const first = (shownPage - 1) * HISTORY_PAGE
  const shown = entries.slice(first, first + HISTORY_PAGE)
  const heading =
    confirm === null ? (
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
        <Box flexDirection="row" alignItems="center" gap={1}>
          <Text size="heading" weight="semibold">
            History
          </Text>
          {entries.length > 0 && (
            <Text size="caption" weight="bold" color={PAINT.secondary}>
              {String(entries.length)}
            </Text>
          )}
        </Box>
        <Box flexDirection="row" alignItems="center" gap={1}>
          {isClearRunning ? (
            <Text color={PAINT.secondary}>Clear history</Text>
          ) : (
            entries.length > 0 && <Button key="clear" label="Clear history" variant="secondary" dimColor onPress={() => askClear($)} />
          )}
          <Button key="back" label="Back" variant="secondary" dimColor onPress={() => closeHistory($)} />
        </Box>
      </Box>
    ) : (
      <Box flexDirection="column" gap={layout.headingGap}>
        <Text size="body" weight="semibold" color={PAINT.text}>
          {`Delete ${confirm.length} closed ${confirm.length === 1 ? 'decision' : 'decisions'}? This can’t be undone.`}
        </Text>
        <Box flexDirection="row" alignItems="center" gap={1}>
          <Button key="delete" label="Delete" variant="primary" onPress={() => clearHistory($)} />
          <Button key="cancel" label="Cancel" variant="secondary" dimColor onPress={() => cancelClear($)} />
        </Box>
      </Box>
    )
  return (
    <Box flexDirection="column" gap={1}>
      {heading}
      {entries.length === 0 && (
        <Text size="footnote" color={PAINT.secondary}>
          {shownScope === 'project' ? 'No closed decisions in this project.' : 'No closed decisions.'}
        </Text>
      )}
      {shown.map(entry => historyCardTree(els, entry, layout))}
      {entries.length > HISTORY_PAGE && (
        <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
          <Text size="footnote" color={PAINT.secondary}>
            {`${first + 1}–${first + shown.length} of ${entries.length}`}
          </Text>
          <Box flexDirection="row" alignItems="center" gap={1}>
            {shownPage > 1 && <Button key="newer" label="Newer" variant="secondary" dimColor onPress={() => turnPage($, -1)} />}
            {first + shown.length < entries.length && (
              <Button key="older" label="Older" variant="secondary" dimColor onPress={() => turnPage($, 1)} />
            )}
          </Box>
        </Box>
      )}
    </Box>
  )
}

/**
 * One decision above a question dialog, in plain rows: who asks and when, the
 * question, then its buttons, or the answer once there is one. No border or
 * padding, so `rowsOf` counts the tree as drawn.
 */
function dialogEntryTree($: Dollar, els: Elements, entry: DecisionEntry, isLost: boolean) {
  const { Box, Text, Button, Input } = els
  const asked = askedLine(entry)
  if (entry.answer !== null) {
    const { answer, answeredAt } = entry.answer
    return (
      <Box key={entry.id} flexDirection="column">
        <Text dimColor>{asked}</Text>
        <Text bold>{entry.question}</Text>
        {isLost ? (
          <Text color="warning">{`Already answered elsewhere: “${answer}” · ${when(answeredAt)}`}</Text>
        ) : (
          <Text color="success">{`You answered: “${answer}” · ${when(answeredAt)}`}</Text>
        )}
        <Text dimColor>
          {isLost ? 'Your press here was not sent.' : `Sent to ${entry.lane}. It leaves this list once ${entry.lane} closes it.`}
        </Text>
      </Box>
    )
  }
  return (
    <Box key={entry.id} flexDirection="column">
      <Text dimColor>{asked}</Text>
      <Text bold>{entry.question}</Text>
      {optionsOf(entry).map((option, i) => (
        <Box key={`${entry.id}:option:${i}`} flexDirection="column" marginTop={1}>
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Button
              key={`${entry.id}:${i}`}
              label={option.label}
              variant={option.label === entry.recommended ? 'primary' : 'secondary'}
              dimColor={option.label !== entry.recommended}
              onPress={() => press($, entry, option.label)}
            />
            {option.label === entry.recommended && <Text dimColor>Recommended</Text>}
          </Box>
          <Text dimColor>{option.changes}</Text>
        </Box>
      ))}
      <Box key={`${entry.id}:typed`} marginTop={1}>
        <Input
          key={`${entry.id}:answer`}
          placeholder="Or type your answer and press Enter"
          submitLabel="send"
          onSubmit={value => {
            const words = withoutControls(value)
            return words.trim() === '' ? undefined : press($, entry, words)
          }}
        />
      </Box>
    </Box>
  )
}

/** The list above a question dialog: the heading with the count of what waits, then each decision shown. */
function dialogListTree($: Dollar, els: Elements, entries: DecisionEntry[], lostIds: string[], open: number) {
  const { Box, Text } = els
  return (
    <Box flexDirection="column" gap={1}>
      <Text bold>{`Also waiting on you (${open})`}</Text>
      {entries.length === 0 ? false : entries.map(entry => dialogEntryTree($, els, entry, lostIds.includes(entry.id)))}
    </Box>
  )
}

/** The pane, the count above the message box, the list above a question dialog, and /captain-log. */
export const registerPane: Register = (on, options) => {
  setting = { decisionsFolder: String(options.decisions_folder) }

  on('command.run', { command: 'captain-log' }, async $ => {
    const opened = await show($)
    return { text: opened.isPlaced ? "Captain's Log opened." : `Captain's Log didn't open: ${opened.reason}` }
  })

  // The owner's ✕ hides the pane. The decisions read by then are kept, so a
  // waiting decision read later reopens it, even one raised just before the ✕.
  // The list is taken as the ✕ found it and kept once the pane is gone, so the
  // strip that write redraws finds it gone. A hidden pane shows no history, so
  // the ✕ sets it back to what waits, and no read takes the closed decisions.
  on('ui.close', async ($, e, next) => {
    const isHide = e.id === PANE && e.origin.kind === 'person'
    const ids = isHide ? (await read($, list)).map(entry => entry.id) : []
    const closed = await next(e)
    if (isHide) {
      toWaiting()
      await update($, seenAtHide, () => ids)
    }
    return closed
  })

  // /clear, /resume and a fork don't start the session again, and a /clear
  // ends the one that registered /captain-log: the pane's start runs here too,
  // on what waits, as at a session's start. The project's root is pinned first,
  // as at a session's start: the first pin wins, so a root kept in the
  // session's state stays, and one the state lost is pinned where the session
  // is now, so a later /cd doesn't move this project's folder.
  on('classic.SessionStart', async ($, e, next) => {
    if (e.source === 'clear' || e.source === 'resume' || e.source === 'fork') {
      toWaiting()
      await pinProject($)
      await startPane($)
    }
    return next(e)
  })

  // The history reads no state: its reads of the folder ask for the redraw, as
  // a change of the switch does.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    if (isHistory && closed !== null) {
      return historyTree($, els, closed.entries, page, confirming?.entries ?? null, isClearing, closed.scope, layoutOf(e.surface))
    }
    const all = await read($, list)
    const { root, own } = await hereOf($)
    const listed = inScope(all, own)
    const others = scope === 'project' ? waiting(all).filter(entry => entry.folder !== own).length : 0
    const lanes = lanesOf(waiting(listed))
    return paneTree($, els, ordered(listed, root), lanes, scope, others, await read($, lost), layoutOf(e.surface))
  })

  // With the pane not drawn, hidden by its ✕ or waiting for a surface wide
  // enough: the count and a Show button above the message box. The hide is read
  // so that the ✕ redraws this.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    await read($, seenAtHide)
    if (e.props.hasSurvey || (await isDrawn($))) return next(e)
    const line = countLine(inScope(await read($, list), await ownFolder($, setting)))
    if (line === undefined) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    return (
      <Box
        flexDirection="row"
        alignItems="center"
        gap={1}
        backgroundColor={PAINT.ground}
        paddingX={1}
        paddingY={layoutOf(e.surface).stripPaddingY}
      >
        <Text>{line}</Text>
        <Button key="show" label="Show" onPress={() => show($)} />
      </Box>
    )
  })

  // A question dialog hides the strip above the message box, and an inline pane
  // with it, so what waits is drawn above the dialog's card as well.
  on('ui.render', { component: 'AskUserQuestion' }, async ($, e, next) => {
    const { root, own } = await hereOf($)
    const listed = inScope(await read($, list), own)
    const entries = ordered(listed, root)
    const open = waiting(entries)
    if (open.length === 0) return next(e)
    const card = await next(e)
    const els = $.ui.resolve(e)
    const { Box, Text } = els
    // The terminal gives the tree 12 rows: one line there, its lanes the status line's.
    if (e.surface === 'terminal') {
      return (
        <Box flexDirection="column">
          <Text dimColor>{`Also waiting on you (${open.length}) · ${lanesOf(waiting(listed))}`}</Text>
          {card}
        </Box>
      )
    }
    const lostIds = await read($, lost)
    const drawn = (shown: DecisionEntry[]) => {
      const unshown = open.filter(entry => !shown.includes(entry)).length
      return (
        <Box flexDirection="column" gap={1}>
          {dialogListTree($, els, shown, lostIds, open.length)}
          {unshown > 0 && <Text dimColor>{`And ${unshown} more waiting. /captain-log shows them all.`}</Text>}
          {card}
        </Box>
      )
    }
    // What waits, each entry in order that still fits, so one too tall to fit
    // leaves room for the rest; what's answered only once all that waits is in.
    const fits = (candidate: DecisionEntry[]) => rowsOf(drawn(candidate), card) <= DIALOG_ROWS
    const shown: DecisionEntry[] = []
    for (const entry of open) if (fits([...shown, entry])) shown.push(entry)
    if (shown.length === open.length) {
      for (const entry of entries.filter(e => e.answer !== null)) if (fits([...shown, entry])) shown.push(entry)
    }
    return drawn(shown)
  })
}
