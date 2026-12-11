import type { DecisionEntry, Scope } from '../../../../plugins/captain-log/types'
import { allFolders, projectFolder, readOpen, readScope } from './folder'
import { lanesOf, ordered, waiting } from './order'

/**
 * Where a window stands: its project's folder inside the main folder, and that folder's switch. A window with no folder
 * open has no project, so it shows All projects and has no switch to flip.
 */
export type Place = { own: string; scope: Scope } | { own: undefined; scope: 'all' }

/**
 * This window's place: `root`, its first folder, names its project's folder, and the switch is read from that folder's
 * `.scope.json` each time, since the plugin's pane can flip it.
 */
export async function placeOf(main: string, root: string | undefined): Promise<Place> {
  if (root === undefined) return { own: undefined, scope: 'all' }
  const own = projectFolder(main, root)
  return { own, scope: await readScope(own) }
}

/** Whether two reads stood in the same place: the same project's folder, with the switch the same way. */
export function samePlace(a: Place, b: Place): boolean {
  return a.own === b.own && a.scope === b.scope
}

/** What one read of the open decisions found: the place it read for, the decisions it shows, and the waiting elsewhere. */
export type Found = {
  place: Place
  /** `readOpen`'s list within the switch: this project's folder on This project, every project's on All. */
  entries: DecisionEntry[]
  /**
   * Every open decision the read found, whether the switch shows it or not: on This project, this project's and every
   * other project's folder read; on All, `entries`. A decision the switch hides still waits, so what was typed into its
   * card, or what a press on it found, is kept for when it shows again.
   */
  everywhere: DecisionEntry[]
  /** On This project, the decisions waiting in every other project's folder; 0 on All. */
  elsewhere: number
  /** On This project, the other projects' folders that couldn't be read, with why: left out of the count, and logged. */
  skipped: { folder: string; reason: string }[]
}

/** An error's words. */
export function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Reads the open decisions of the main folder `main` for a window whose first folder is `root`: on This project its
 * project's folder, and every other project's folder only to count what waits there; on All every project's folder.
 * Another project's folder that can't be read is skipped, so it never stops this project's list; a failure to read this
 * project's folder, or any folder on All, rejects, and the last good read stays shown.
 */
export async function readWaiting(main: string, root: string | undefined): Promise<Found> {
  const place = await placeOf(main, root)
  const all = await allFolders(main)
  if (place.scope === 'all') {
    const entries = await readOpen(all)
    return { place, entries, everywhere: entries, elsewhere: 0, skipped: [] }
  }
  const skipped: Found['skipped'] = []
  const other = (folder: string) =>
    readOpen([folder]).catch((error: unknown) => {
      skipped.push({ folder, reason: reasonOf(error) })
      return []
    })
  const [entries, ...others] = await Promise.all([
    readOpen([place.own]),
    ...all.filter(f => f !== place.own).map(other),
  ])
  const rest = others.flat()
  return { place, entries, everywhere: [...entries, ...rest], elsewhere: waiting(rest).length, skipped }
}

/**
 * The words beside the WAITING view's title, VS Code's `TreeView.description`: "This project", with the decisions
 * waiting in other projects after it when there are any ("This project · 3 more in other projects"). Undefined on All
 * projects, which shows no words there.
 */
export function descriptionOf(scope: Scope, elsewhere: number): string | undefined {
  if (scope === 'all') return undefined
  return elsewhere === 0 ? 'This project' : `This project · ${elsewhere} more in other projects`
}

/**
 * The WAITING view's title-bar toggle, as its context key: the scope shown, whose toggle offers the other, or 'none' in a
 * window with no folder open, which has no project and offers no toggle.
 */
export type Toggle = Scope | 'none'

/** The icon's badge: the count of decisions waiting, and the status line's words as its tooltip. */
export type Badge = { value: number; tooltip: string }

/** One WAITING row: the lane, then the question on one line, the whole question in its tooltip. */
export type Row = { id: string; label: string; description: string; tooltip: string }

/**
 * The badge for `entries`, `readOpen`'s list: its tooltip is the plugin's status line word for word, "2 decisions
 * waiting · backend, infra", the lanes in the read's order, so every window names them alike. Undefined when nothing
 * waits, which removes the badge.
 */
export function badgeOf(entries: DecisionEntry[]): Badge | undefined {
  const open = waiting(entries)
  if (open.length === 0) return undefined
  return {
    value: open.length,
    tooltip: `${open.length} ${open.length === 1 ? 'decision' : 'decisions'} waiting · ${lanesOf(open)}`,
  }
}

/**
 * The WAITING rows, one per decision waiting, in the list's order (`project`'s decisions first). A row draws on one
 * line, so the question's line breaks read as spaces there; its tooltip keeps the question as written.
 */
export function rowsOf(entries: DecisionEntry[], project: string | undefined): Row[] {
  return waiting(ordered(entries, project)).map(e => ({
    id: e.id,
    label: e.lane,
    description: e.question.replace(/\s*[\r\n]+\s*/g, ' '),
    tooltip: e.question,
  }))
}

/**
 * Tickets for reads of the folder. Each read takes one as it starts, and applies what it found only while its ticket
 * is still the newest, so a read finishing late never overwrites a newer one.
 */
export function newest(): { start: () => number; isCurrent: (ticket: number) => boolean } {
  let last = 0
  return { start: () => ++last, isCurrent: ticket => ticket === last }
}

/**
 * What one read shows, all from its one list within the switch: the badge from `readOpen`'s order, the rows from the
 * list's, and the WAITING view's words and toggle. The extension applies them from one call, so the badge never takes
 * the rows' project-first order and no count disagrees with its list.
 */
export function viewOf(
  found: Found,
  project: string | undefined,
): { badge: Badge | undefined; rows: Row[]; description: string | undefined; toggle: Toggle } {
  const { place, entries, elsewhere } = found
  return {
    badge: badgeOf(entries),
    rows: rowsOf(entries, project),
    description: descriptionOf(place.scope, elsewhere),
    toggle: place.own === undefined ? 'none' : place.scope,
  }
}
