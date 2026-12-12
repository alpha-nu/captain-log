import { atom, update } from 'claude-code'
import type { EngineInterface as Dollar } from 'claude-code'
import type { DecisionEntry } from '../types'
import { readClaim, readWhere, writeDecision } from './store'

/**
 * `captain-log.list`, written only here. pane.tsx reads it through an atom of its
 * own, since the validator takes a state source only from the reading file:
 * that atom's key and shape tag must stay this one's, 'list-4'.
 */
const list = atom({ plugin: 'captain-log', key: 'list' } as const, [] as DecisionEntry[], { shape: 'list-4' })

/** Every 30 seconds, as the spec sets the read. */
export const READ_EVERY_MS = 30_000

let running: Promise<void> = Promise.resolve()

/**
 * Reads `folders`, writes `captain-log.list` and, with `deliver`, delivers each
 * answer due to this session. Calls run one at a time, so two can't both
 * deliver the same answer. A tool call reads without delivering: the engine
 * refuses a turn asked for from inside a tool call, and the answer, marked
 * sent, would then never arrive.
 */
export function refresh($: Dollar, folders: readonly string[], deliver = true): Promise<void> {
  running = running.then(
    () => pass($, folders, deliver),
    () => pass($, folders, deliver),
  )
  return running
}

/**
 * One read: every decision that isn't closed, for the list, and this session's closed decisions not yet sent, for
 * delivery alone. An answer is sent to the session that raised its decision once (`sentAt`); one marked `delivered`
 * was sent before `sentAt` was recorded.
 */
async function pass($: Dollar, folders: readonly string[], deliver: boolean): Promise<void> {
  const me = await $.session.id()
  const read = await readWhere($, folders, f => f.status !== 'closed' || (f.sessionId === me && f.sentAt === undefined))
  const entries: DecisionEntry[] = []
  for (const entry of read) {
    const due = deliver && entry.answer !== null && entry.sessionId === me && entry.sentAt === undefined
    const sent = due && entry.status !== 'delivered' ? await send($, entry, me) : null
    const shown = sent ?? entry
    if (shown.status !== 'closed') entries.push(shown)
  }
  await update($, list, () => entries)
}

/**
 * Sends `entry`'s answer to this session, its raiser, and returns the entry as written, or null when nothing is sent.
 * A decision another session of the lane closed first is sent too, saying not to record it; one this session closed,
 * or one closed before claims were made, is not. `sentAt` goes on disk before the turn is asked for: the turn starts
 * only once the session is idle, and a read before then must not ask again.
 */
async function send($: Dollar, entry: DecisionEntry, me: string): Promise<DecisionEntry | null> {
  const { folder, answer, ...file } = entry
  if (answer === null) return null
  const another = file.status === 'closed'
  if (another) {
    const claim = await readClaim($, folder, file.id)
    if (claim === 'none' || claim.by === me) return null
  }
  const written = {
    ...file,
    status: file.status === 'open' ? ('delivered' as const) : file.status,
    sentAt: new Date(await $.clock.now()).toISOString(),
  }
  await writeDecision($, folder, written)
  // Never awaited: the turn starts only once the session is idle. A turn that
  // doesn't start leaves the answer in its file, where list_decisions finds it.
  const unstarted = (why: string) =>
    $.ui.log(`captain-log: the answer to ${file.id} is recorded, but its turn didn't start: ${why}`)
  $.prompt.submit({ text: turnText(file.id, file.lane, file.question, answer.answer, another) }).then(
    result => {
      if (result.drop !== undefined) unstarted(result.drop)
    },
    (error: unknown) => unstarted(String(error)),
  )
  return { ...written, folder, answer }
}

/** The answer's message (the owner's words, 2026-12-11): close it first, or if another session did, don't record it. */
function turnText(id: string, lane: string, question: string, answer: string, closedByAnother: boolean): string {
  return [
    `The owner answered decision ${id} from the Captain's Log: "${answer}"`,
    `The question was: ${question}`,
    closedByAnother
      ? `Another session of lane ${lane} closed it first and records the answer. Don't record it again.`
      : `Close it first with close_decision, lane ${lane}: its reply says whether you record the answer.`,
  ].join('\n\n')
}
