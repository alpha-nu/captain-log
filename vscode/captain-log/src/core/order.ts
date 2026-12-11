import type { DecisionEntry } from '../../../../plugins/captain-log/types'

/**
 * The list's order, the pane's: the decisions of `project` (this window's project root, undefined when the window has
 * no folder open) first, then the rest, each group in the order `readOpen` leaves them, oldest first.
 */
export function ordered(entries: DecisionEntry[], project: string | undefined): DecisionEntry[] {
  return [...entries.filter(e => e.project === project), ...entries.filter(e => e.project !== project)]
}

/** The decisions waiting on the owner: those with no answer yet. The count, the badge and their lanes count these. */
export function waiting(entries: DecisionEntry[]): DecisionEntry[] {
  return entries.filter(e => e.answer === null)
}

/**
 * "backend, infra": each asking lane once, in the entries' order. Give it the read's order (`readOpen`'s, oldest
 * first), never `ordered`'s list with this window's project first: the plugin's status line, list heading and line
 * above a dialog all name the lanes in the order `readAll` returns, so every window names them alike.
 */
export function lanesOf(entries: DecisionEntry[]): string {
  return [...new Set(entries.map(e => e.lane))].join(', ')
}
