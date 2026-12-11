import type { DecisionEntry, Scope } from '../../../../plugins/captain-log/types'
import { projectName, when } from './cards'
import { allFolders, readClosed } from './folder'
import { newest, placeOf, samePlace, type Place } from './view'

/** What a read of the history found: the place it read for, and the closed decisions within that place's switch. */
export type Listed = { place: Place; entries: DecisionEntry[] }

/**
 * The closed decisions of the main folder `main` for a window whose first folder is `root`, within the switch read
 * afresh: its project's folder on This project, every project's on All. What the history lists, with the place it was
 * read for, so a clear can tell whether the switch has moved since.
 */
export async function readHistoryIn(main: string, root: string | undefined): Promise<Listed> {
  const place = await placeOf(main, root)
  return { place, entries: await readClosed(place.scope === 'all' ? await allFolders(main) : [place.own]) }
}

/**
 * What a clear deletes of `listed`, the history its confirm counted, with the switch read again as `now` just before it
 * deletes: exactly the decisions the confirm counted while the place is the same, and nothing once the switch has moved
 * (or this window's project changed), as the pane's clear does. The history then reads again, and the owner clears what
 * the new list shows.
 */
export function toClear(listed: Listed, now: Place): DecisionEntry[] {
  return samePlace(listed.place, now) ? listed.entries : []
}

/**
 * `task`, run only when no run of it is under way: a second call while one runs, as a double click on Clear history
 * while its confirm opens, does nothing. The run is marked at the call, before anything is awaited.
 */
export function alone(task: () => Promise<void>): () => Promise<void> {
  let isRunning = false
  return async () => {
    if (isRunning) return
    isRunning = true
    try {
      await task()
    } finally {
      isRunning = false
    }
  }
}

/**
 * The clear's confirm, VS Code's modal warning: its line naming the count the history lists as it opens, the line
 * under it, and its one button (VS Code adds Cancel).
 */
export function clearPrompt(count: number): { message: string; detail: string; button: string } {
  return {
    message: `Delete ${count} closed ${count === 1 ? 'decision' : 'decisions'}?`,
    detail: 'This can’t be undone.',
    button: 'Delete',
  }
}

/** History cards drawn at once, the pane's page: the newest 25 first, then the next 25, back to the first decision. */
export const HISTORY_PAGE = 25

/** `wanted` as a page of a history of `total`: from 1 to its last page, one page when it's empty. The pane's. */
export function pageWithin(wanted: number, total: number): number {
  return Math.min(Math.max(wanted, 1), Math.max(1, Math.ceil(total / HISTORY_PAGE)))
}

/**
 * The page after a press of Older, the next older decisions, or Newer, within the history: a second press before the
 * page redraws reaches the button drawn before the first, so the page is kept within it.
 */
export function turnedPage(page: number, turn: 'older' | 'newer', total: number): number {
  return pageWithin(page + (turn === 'older' ? 1 : -1), total)
}

/** One closed decision, read-only: who asked, from where and when, the question, and how it closed. */
export type HistoryCard = {
  id: string
  lane: string
  /** The asking project's folder name and when it asked, as a waiting card has them: "My.App · Nov 27, 14:10". */
  place: string
  question: string
  /** Whether an answer was given: its line then reads as the question does, a record; otherwise it reads in grey. */
  isAnswered: boolean
  /** "You answered: “…”", or "Closed without an answer". */
  outcome: string
  /**
   * The line under it: when it was answered, then the options not picked ("Nov 27, 14:31 · Not picked: …"), the date
   * alone when no option is left; with no answer, the options alone ("Not picked: …").
   */
  detail: string
}

/** The words the page draws on the history's buttons. */
export const HISTORY_WORDS = { newer: 'Newer', older: 'Older' } as const

/** The line shown when nothing has closed, as the switch reads: in this project, or anywhere. */
export const NO_HISTORY: Record<Scope, string> = {
  project: 'No closed decisions in this project.',
  all: 'No closed decisions.',
}

/** The HISTORY view's page: one page of closed decisions, newest first, and past one page, which are shown. */
export type HistoryModel = {
  /** The page shown, from 1, within the history. */
  page: number
  /** The line shown when nothing has closed; null otherwise. */
  empty: string | null
  cards: HistoryCard[]
  /**
   * Past one page: "<first>–<last> of <total>", and whether Newer and Older show; null while the history fits one
   * page, as the pane has it.
   */
  footer: { caption: string; hasNewer: boolean; hasOlder: boolean } | null
  words: typeof HISTORY_WORDS
}

/** What the HISTORY page sends the extension: a page either side, or that it listens. */
export type HistoryMessage = { type: 'older' } | { type: 'newer' } | { type: 'ready' }

/** What the extension sends the HISTORY page: the model after every read and every turn. */
export type ToHistoryPage = { type: 'model'; model: HistoryModel }

/**
 * One closed decision as the pane's history card has it. An answer picks the option whose label it is, spaces at either
 * end aside, so a typed answer of a label's words picks that option; a typed answer that is no option's leaves every
 * option not picked, and so does closing without an answer.
 */
function historyCardOf(entry: DecisionEntry): HistoryCard {
  const { answer } = entry
  const unpicked = entry.options.filter(o => o.label.trim() !== answer?.answer.trim()).map(o => o.label)
  const notPicked = `Not picked: ${unpicked.join(', ')}`
  const asked = {
    id: entry.id,
    lane: entry.lane,
    place: `${projectName(entry.project)} · ${when(entry.raisedAt)}`,
    question: entry.question,
  }
  if (answer === null) return { ...asked, isAnswered: false, outcome: 'Closed without an answer', detail: notPicked }
  return {
    ...asked,
    isAnswered: true,
    outcome: `You answered: “${answer.answer}”`,
    detail: unpicked.length === 0 ? when(answer.answeredAt) : `${when(answer.answeredAt)} · ${notPicked}`,
  }
}

/**
 * The HISTORY view's page for `entries`, `readClosed`'s list within the switch `scope`, which is newest first, on page
 * `wanted`, kept within the history. The cards keep the list's order.
 */
export function historyOf(entries: readonly DecisionEntry[], wanted: number, scope: Scope): HistoryModel {
  const shownPage = pageWithin(wanted, entries.length)
  const first = (shownPage - 1) * HISTORY_PAGE
  const shown = entries.slice(first, first + HISTORY_PAGE)
  return {
    page: shownPage,
    empty: entries.length === 0 ? NO_HISTORY[scope] : null,
    cards: shown.map(historyCardOf),
    footer:
      entries.length > HISTORY_PAGE
        ? {
            caption: `${first + 1}–${first + shown.length} of ${entries.length}`,
            hasNewer: shownPage > 1,
            hasOlder: first + shown.length < entries.length,
          }
        : null,
    words: HISTORY_WORDS,
  }
}

/** The HISTORY view's state in the extension, kept apart from VS Code so its behaviour is tested under Node. */
export type HistoryState = {
  /** The view shows, first or again: it opens on the newest page, and draws nothing till a read applies. */
  shown(): void
  /** The view hides or goes: its history is let go, and a read still running is dropped. */
  hidden(): void
  /** A read's ticket as it starts, while the view shows; null while it's hidden, when nothing reads. */
  reading(): number | null
  /**
   * What a read found, applied only if no read started after it and the view hasn't hidden since: whether it applied.
   * The page shown stays, kept within the history should it have shrunk.
   */
  applied(found: Listed, ticket: number): boolean
  /** A press of Older or Newer: the page either side, kept within the history. */
  turn(dir: 'older' | 'newer'): void
  /**
   * The folder changed, or a clear removed what the history listed: the history goes at once, the view back on its
   * first page, and a read begun before never applies, so it can't bring back what went.
   */
  cleared(): void
  /**
   * The closed decisions the history lists and the place they were read for, its last read's; null till one applies. A
   * clear takes them as its confirm opens.
   */
  listed(): Listed | null
  /** The page to draw; null till a read has applied since the view showed. */
  model(): HistoryModel | null
}

/**
 * The HISTORY view's state: the closed decisions its last read found, whether a read has applied since it showed, and
 * the page shown. Only the newest-started read applies, and a hide drops every read begun before it.
 */
export function historyState(): HistoryState {
  const reads = newest()
  let isShown = false
  /** The last read's history, null till one applies since the view showed. */
  let found: Listed | null = null
  let page = 1
  return {
    shown() {
      isShown = true
      found = null
      page = 1
    },
    hidden() {
      isShown = false
      found = null
      // A read begun before the hide is no longer the newest, so it never applies.
      reads.start()
    },
    reading: () => (isShown ? reads.start() : null),
    applied(listed, ticket) {
      if (!reads.isCurrent(ticket)) return false
      found = listed
      page = pageWithin(page, listed.entries.length)
      return true
    },
    turn(dir) {
      page = turnedPage(page, dir, found?.entries.length ?? 0)
    },
    cleared() {
      if (found !== null) found = { place: found.place, entries: [] }
      page = 1
      reads.start()
    },
    listed: () => found,
    model: () => (found === null ? null : historyOf(found.entries, page, found.place.scope)),
  }
}

/**
 * A message from the HISTORY page; null for anything else. Only its type is kept: the page asks for the page either
 * side and never names one, so the extension keeps which page shows.
 */
export function historyMessageFrom(raw: unknown): HistoryMessage | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { type } = raw as Record<string, unknown>
  return type === 'older' || type === 'newer' || type === 'ready' ? { type } : null
}
