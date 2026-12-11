import { atom, update } from 'claude-code'
import type { EngineInterface as Dollar } from 'claude-code'
import type { DecisionEntry } from '../types'
import { readAll, writeDecision } from './store'

/**
 * `captain-log.list`, written only here. pane.tsx reads it through an atom of its
 * own, since the validator takes a state source only from the reading file:
 * that atom's key and shape tag must stay this one's, 'list-2'.
 */
const list = atom({ plugin: 'captain-log', key: 'list' } as const, [] as DecisionEntry[], { shape: 'list-2' })

/** Every 30 seconds, as the spec sets the read. */
export const READ_EVERY_MS = 30_000

let running: Promise<void> = Promise.resolve()

/**
 * Reads `folders`, writes `captain-log.list` and, with `deliver`, delivers each
 * answer due to this session. Calls run one at a time, so two can't both
 * deliver the same answer. A tool call reads without delivering: the engine
 * refuses a turn asked for from inside a tool call, and the answer, marked
 * delivered, would then never arrive.
 */
export function refresh($: Dollar, folders: readonly string[], deliver = true): Promise<void> {
  running = running.then(
    () => pass($, folders, deliver),
    () => pass($, folders, deliver),
  )
  return running
}

async function pass($: Dollar, folders: readonly string[], deliver: boolean): Promise<void> {
  const me = await $.session.id()
  const entries: DecisionEntry[] = []
  for (const entry of await readAll($, folders)) {
    if (!deliver || entry.answer === null || entry.status !== 'open' || entry.sessionId !== me) {
      entries.push(entry)
      continue
    }
    const { answer, folder, ...file } = entry
    // `delivered` goes on disk before the turn is asked for: the turn starts
    // only once the session is idle, and a read before then must not ask again.
    await writeDecision($, folder, { ...file, status: 'delivered' })
    entries.push({ ...entry, status: 'delivered' })
    // Never awaited: the turn starts only once the session is idle. A turn that
    // doesn't start leaves the answer in its file, where the lane's restart
    // steps find it.
    const unstarted = (why: string) =>
      $.ui.log(`captain-log: the answer to ${entry.id} is recorded, but its turn didn't start: ${why}`)
    $.prompt.submit({ text: turnText(entry.id, entry.question, answer.answer) }).then(
      result => {
        if (result.drop !== undefined) unstarted(result.drop)
      },
      (error: unknown) => unstarted(String(error)),
    )
  }
  await update($, list, () => entries)
}

function turnText(id: string, question: string, answer: string): string {
  return [
    `The owner answered decision ${id} from the Captain's Log: "${answer}"`,
    `The question was: ${question}`,
    'Quote the answer into its task row with the date, then close the decision with close_decision.',
  ].join('\n\n')
}
