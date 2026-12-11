import type { DecisionEntry, Scope } from '../../../../plugins/captain-log/types'
import { lanesOf, ordered, waiting } from './order'
import type { Outcome } from './press'
import type { Found } from './view'

/**
 * What a card shows: buttons and a field while it waits; the answer once one is read, amber only when a press in this
 * window lost to an answer given first elsewhere; or, when a press here found its decision closed by its lane, that
 * nothing was sent.
 */
export type CardState = 'waiting' | 'answered' | 'lost' | 'closed-before'

/**
 * One option's button: its words, what it changes, its index in the decision file's `options`, and the message its press
 * sends, which names that index.
 */
export type CardOption = {
  label: string
  changes: string
  fileIndex: number
  isRecommended: boolean
  message: Extract<Message, { type: 'option' }>
}

export type Card = {
  id: string
  lane: string
  /** The asking project's folder name. */
  project: string
  /** When it was asked, as the pane writes it: "Nov 30, 16:52". */
  date: string
  /** The two together, as the pane's card writes them: "My.App · Nov 30, 16:52". */
  place: string
  question: string
  /** The recommended option first, the rest in the file's order. */
  options: CardOption[]
  state: CardState
  /** The answer and when it was given, once one is read; null while it waits and when it closed before the press. */
  said: string | null
  /** The line under the answer, or that nothing was sent; null while it waits. */
  note: string | null
}

/** The words the page draws around the cards, the same on every card. */
export const WORDS = {
  title: 'Waiting on you',
  recommended: '★ Recommended',
  placeholder: 'Or type your answer',
  send: '↵ send',
} as const

/** The line under the heading when nothing waits, as the switch reads: in this project, or anywhere. */
export const NOTHING_WAITING: Record<Scope, string> = {
  project: 'Nothing is waiting on you in this project.',
  all: 'Nothing is waiting on you.',
}

/** The ANSWER view's page: the heading, the line when nothing waits, and the cards. */
export type Model = {
  /** The decisions waiting and the lanes asking, as the badge counts them; 0 and '' when nothing waits. */
  heading: { count: number; lanes: string }
  /** The line under the heading when nothing waits; null otherwise. */
  empty: string | null
  cards: Card[]
  /**
   * Every decision still waiting, its card shown or hidden by the switch: the page keeps what was typed for these alone,
   * so flipping the switch never drops words not yet sent.
   */
  waitingIds: string[]
  words: typeof WORDS
}

/** What the page sends the extension. */
export type Message =
  | { type: 'option'; id: string; index: number }
  | { type: 'typed'; id: string; text: string }
  | { type: 'ready' }

/** What the extension sends the page: the model after every read, a press done, or a card to bring into view. */
export type ToPage = { type: 'model'; model: Model } | { type: 'settled'; id: string } | { type: 'reveal'; id: string }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Nov 27, 13:40", in this machine's time, as the plugin's pane writes it; a time that doesn't parse, as written. */
export function when(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A project's name: the last part of its root folder, as the pane names it. */
export function projectName(root: string): string {
  return root.split('/').filter(Boolean).pop() ?? root
}

/**
 * The options as buttons: the recommended one first, the rest in the order the lane gave them. Each press names the
 * option's index in the file, never its place on the page.
 */
function optionsOf(entry: DecisionEntry): CardOption[] {
  const all = entry.options.map((o, fileIndex) => ({
    label: o.label,
    changes: o.changes,
    fileIndex,
    isRecommended: o.label === entry.recommended,
  }))
  return [...all.filter(o => o.isRecommended), ...all.filter(o => !o.isRecommended)].map(o => ({
    ...o,
    message: { type: 'option' as const, id: entry.id, index: o.fileIndex },
  }))
}

/**
 * One decision as a card. Its answer, once read, decides that it's answered, whichever window gave it; until a read
 * has caught up, the answer this window's press linked or found stands in. It reads as lost only when this window's own
 * press found it given first. A press here that found the decision closed says so until the next read takes it off.
 */
function cardOf(entry: DecisionEntry, pressed: Outcome | undefined): Card {
  const asked = {
    id: entry.id,
    lane: entry.lane,
    project: projectName(entry.project),
    date: when(entry.raisedAt),
    place: `${projectName(entry.project)} · ${when(entry.raisedAt)}`,
    question: entry.question,
    options: optionsOf(entry),
  }
  const given = entry.answer ?? (pressed?.kind === 'answered' || pressed?.kind === 'lost' ? pressed.answer : null)
  if (given !== null) {
    const { answer, answeredAt } = given
    return pressed?.kind === 'lost'
      ? {
          ...asked,
          state: 'lost',
          said: `Already answered elsewhere: “${answer}” · ${when(answeredAt)}`,
          note: 'Your press here was not sent.',
        }
      : {
          ...asked,
          state: 'answered',
          said: `You answered: “${answer}” · ${when(answeredAt)}`,
          note: `Sent to ${entry.lane}. It leaves this list once ${entry.lane} records it.`,
        }
  }
  if (pressed?.kind === 'closed-before') {
    return { ...asked, state: 'closed-before', said: null, note: 'Closed before your answer; nothing was sent.' }
  }
  return { ...asked, state: 'waiting', said: null, note: null }
}

/**
 * The ANSWER view's page for what a read found: its `entries`, `readOpen`'s list within the switch. The heading counts
 * what waits and names the lanes in the read's order, as the badge does; the cards follow the list's order (`project`'s
 * first, each group oldest first), the answered ones included. `local` holds what this window's presses found, by
 * decision id.
 */
export function cardsOf(found: Found, project: string | undefined, local: ReadonlyMap<string, Outcome>): Model {
  const { place, entries, everywhere } = found
  const open = waiting(entries)
  return {
    heading: { count: open.length, lanes: lanesOf(open) },
    empty: open.length === 0 ? NOTHING_WAITING[place.scope] : null,
    cards: ordered(entries, project).map(entry => cardOf(entry, local.get(entry.id))),
    waitingIds: everywhere.filter(entry => cardOf(entry, local.get(entry.id)).state === 'waiting').map(e => e.id),
    words: WORDS,
  }
}

/**
 * Forgets what this window's presses found for the decisions no read lists any more, in this project or any other:
 * closed since, or gone. One the switch hides is still listed, so a press that lost still reads as lost when it shows
 * again.
 */
export function forget(local: Map<string, Outcome>, everywhere: readonly DecisionEntry[]): void {
  const listed = new Set(everywhere.map(e => e.id))
  for (const id of local.keys()) if (!listed.has(id)) local.delete(id)
}

/**
 * The decision a message from the page names, if it names one: a press refused, as on a card the switch has just
 * hidden, still gets its card's buttons back.
 */
export function namedId(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { id } = raw as Record<string, unknown>
  return typeof id === 'string' ? id : null
}

/**
 * A message from the page, checked against `entries`, the list it was drawn from; null for anything else. An option
 * names its index in the decision file's `options`, a whole number within them: the label sent is the extension's own,
 * read from that index, and an index such as "length" or 1.5 would write an answer file with no answer, which stops
 * every session's read.
 */
export function messageFrom(raw: unknown, entries: readonly DecisionEntry[]): Message | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { type, id, index, text } = raw as Record<string, unknown>
  if (type === 'ready') return { type: 'ready' }
  if (type !== 'option' && type !== 'typed') return null
  const entry = entries.find(e => e.id === id)
  if (entry === undefined) return null
  if (type === 'typed') return typeof text === 'string' ? { type: 'typed', id: entry.id, text } : null
  if (!Number.isInteger(index)) return null
  const at = index as number
  return at >= 0 && at < entry.options.length ? { type: 'option', id: entry.id, index: at } : null
}
