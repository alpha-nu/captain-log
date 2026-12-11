import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DecisionFile } from '../../../../plugins/captain-log/types'

/** Runs `body` on a fresh temporary decisions folder, removed after. */
export async function withFolder(body: (folder: string) => Promise<void>): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), 'captain-log-'))
  try {
    await body(folder)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

export const OPTIONS: DecisionFile['options'] = [
  { label: 'Ship it', changes: 'It goes out today.' },
  { label: '  Hold <it> & “wait” ', changes: 'It waits a week.' },
  { label: 'Ask again', changes: 'Nothing changes yet.' },
]

/** A decision as a lane writes it, with `fields` over the defaults. */
export function decisionFile(id: string, fields: Partial<DecisionFile> = {}): DecisionFile {
  return {
    shape: 1,
    id,
    project: '/projects/my-app',
    lane: 'backend',
    sessionId: 'S1',
    raisedAt: '2026-11-28T09:00:00.000Z',
    question: `${id}?`,
    options: OPTIONS,
    recommended: OPTIONS[0].label,
    status: 'open',
    ...fields,
  }
}

/** Writes a decision's file into the folder, as its lane's store writes it. */
export async function writeDecisionFile(folder: string, id: string, fields: Partial<DecisionFile> = {}): Promise<void> {
  await writeFile(join(folder, `${id}.json`), `${JSON.stringify(decisionFile(id, fields), null, 2)}\n`)
}

/** Writes an answer file into the folder, as another window's press would have linked it. */
export async function writeAnswerFile(folder: string, id: string, answer: string, answeredAt: string): Promise<void> {
  await writeFile(join(folder, `${id}.answer.json`), `${JSON.stringify({ shape: 1, answer, answeredAt }, null, 2)}\n`)
}

/** Writes a close's claim into the folder, as the session that closed first would have linked it. */
export async function writeClaimFile(folder: string, id: string, sessionId = 'S1'): Promise<void> {
  await writeFile(join(folder, `${id}.closed.json`), `${JSON.stringify({ shape: 1, sessionId }, null, 2)}\n`)
}
