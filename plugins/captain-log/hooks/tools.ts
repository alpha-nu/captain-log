import type { EngineInterface as Dollar, On } from 'claude-code'
import type { DecisionEntry, DecisionOption } from '../types'
import { readNow } from './read'
import {
  CONTROL,
  SHAPE,
  allFolders,
  answerPath,
  claimClose,
  newId,
  ownFolder,
  projectRootOf,
  readAll,
  readClaim,
  readDecision,
  writeDecision,
} from './store'
import type { Settings } from './store'

const RAISE = 'mcp__captain-log__raise_decision'
const CLOSE = 'mcp__captain-log__close_decision'
const LIST = 'mcp__captain-log__list_decisions'

/** The lane field, the same on all three tools: a close and a list match it word for word. */
const LANE = {
  type: 'string',
  description:
    "Who is asking: your role if you have one, such as backend; otherwise this project's folder name. Give the same " +
    'text every time: closing the decision needs it.',
} as const

/** Declares the three tools; called at `session.start`, where a registration first binds. */
export async function registerTools($: Dollar): Promise<void> {
  await $.tool.register({
    name: 'raise_decision',
    description:
      "Put a decision to the owner on the Captain's Log, in place of a question dialog. The owner's answer comes " +
      "back to this session as a message from the Captain's Log, quoting their words; after a restart, /clear or " +
      '/resume, list_decisions finds it.',
    inputSchema: {
      type: 'object',
      properties: {
        lane: LANE,
        question: { type: 'string', description: 'The question, in plain words.' },
        options: {
          type: 'array',
          description: 'The options, recommended one first.',
          items: {
            type: 'object',
            properties: {
              label: {
                type: 'string',
                description:
                  'The words on its button, sent as the answer when pressed. The list tags the recommended ' +
                  'option itself, so the label carries no "(Recommended)".',
              },
              changes: { type: 'string', description: 'What choosing it changes.' },
            },
            required: ['label', 'changes'],
          },
        },
        recommended: { type: 'string', description: "The recommended option's label." },
      },
      required: ['lane', 'question', 'options', 'recommended'],
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'close_decision',
    description:
      'Close a decision of your lane once the owner has answered it, before you record the answer: its reply says ' +
      'whether this session records it. A closed decision leaves the list for the history.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: "The decision's id." },
        lane: LANE,
      },
      required: ['id', 'lane'],
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'list_decisions',
    description:
      "List your lane's decisions in this project that aren't closed, each with the owner's answer once given. " +
      'Call it first after a restart, /clear or /resume, and again when the owner says they answered. Close each ' +
      'answered one with close_decision before anything else: its reply says whether you record the answer. For ' +
      'each one still waiting, tell the owner which decision you are waiting on. Leave the ones raised by this ' +
      'session: their answers come to this session as a message.',
    inputSchema: {
      type: 'object',
      properties: { lane: LANE },
      required: ['lane'],
    },
    isDeferred: false,
  })
}

/** What a session that closes a decision does with its answer, decision 4's words. */
const RECORD =
  "Record the owner's words exactly, with the date, where the work that needed them is tracked, such as its task " +
  'row, plan or notes. If nothing tracks it, quote them in your reply.'

/** `close_decision`'s replies, the owner's words (2026-12-11). */
const CLOSED = {
  first: (id: string) => `Closed decision ${id}. You closed it first, so you record the answer. ${RECORD}`,
  byAnother: (id: string, lane: string) =>
    `Decision ${id} was already closed by another session of lane ${lane}, which records the answer. Don't record ` +
    'it again.',
  byYou: (id: string) =>
    `Decision ${id} is already closed: you closed it, so you record the answer if you haven't yet.`,
  unanswered: (id: string) => `Closed decision ${id}. It had no answer, so there is nothing to record.`,
  before: (id: string) =>
    `Decision ${id} was already closed, and whoever closed it recorded the answer. Don't record it again.`,
}

/**
 * Serves the three tools: a raise writes into this session's project folder; a close finds the decision in whichever
 * project's folder holds it and writes there; a list reads this project's folder alone. After a raise or a close, every
 * project's folder is read again and the pane and the status line updated from it, as the timer's read does, without
 * delivering. A list reads nothing more: with delivery on, a read would ask for a turn, which the engine refuses inside
 * a tool call.
 */
export function serveTools(on: On, settings: Settings): void {
  on('tool.run', { tool: RAISE }, async ($, e) => {
    const { lane, question, options, recommended } = e as unknown as {
      lane: string
      question: string
      options: DecisionOption[]
      recommended: string
    }
    if (options.length === 0) return { deny: 'A decision needs at least one option.' }
    const texts: [string, string][] = [
      ['The lane', lane],
      ['The question', question],
      ...options.flatMap((o, i): [string, string][] => [
        [`Option ${i + 1}'s label`, o.label],
        [`Option ${i + 1}'s changes`, o.changes],
      ]),
    ]
    for (const [field, text] of texts) {
      const hit = CONTROL.exec(text)
      if (hit === null) continue
      const code = hit[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
      return {
        deny:
          `${field} holds U+${code}, a control character, such as the ESC that opens a terminal colour code; ` +
          'take it out and raise the decision again.',
      }
    }
    if (!options.some(o => o.label === recommended)) {
      return { deny: `"${recommended}" isn't one of the options' labels; name the recommended one.` }
    }
    const dir = await ownFolder($, settings)
    const raisedAt = new Date(await $.clock.now()).toISOString()
    const id = newId(lane, raisedAt)
    await writeDecision($, dir, {
      shape: SHAPE,
      id,
      project: await projectRootOf($),
      lane,
      sessionId: await $.session.id(),
      raisedAt,
      question,
      options,
      recommended,
      status: 'open',
    })
    await readNow($, settings, false)
    return { result: `Raised decision ${id} for lane ${lane}.` }
  }).catch((_$, _e, next) => ({ deny: `raise_decision failed: ${next.error.message ?? next.error.kind}` }))

  on('tool.run', { tool: CLOSE }, async ($, e) => {
    const { id, lane } = e as unknown as { id: string; lane: string }
    // This project's folder first, and only when the id isn't there every other: a later session of the lane, started
    // in another folder, still closes what an earlier one raised. An id is unique across folders.
    const own = await ownFolder($, settings)
    let dir = own
    let file = await readDecision($, own, id)
    if (file === null) {
      for (const other of await allFolders($, settings)) {
        if (other === own) continue
        file = await readDecision($, other, id)
        if (file !== null) {
          dir = other
          break
        }
      }
    }
    if (file === null) return { deny: `No decision ${id}.` }
    if (file.lane !== lane) return { deny: `Decision ${id} is ${file.lane}'s; a lane closes only its own.` }
    const me = await $.session.id()
    // Already closed: refused, and the claim says who records the answer.
    if (file.status === 'closed') {
      const claim = await readClaim($, dir, id)
      if (claim === 'none') return { deny: CLOSED.before(id) }
      return { deny: claim.by === me ? CLOSED.byYou(id) : CLOSED.byAnother(id, file.lane) }
    }
    // Closing is the claim: of two sessions closing at once only one links it, and only that one records the answer.
    const mine = await claimClose($, dir, id, me)
    await writeDecision($, dir, { ...file, status: 'closed', closedAt: new Date(await $.clock.now()).toISOString() })
    await readNow($, settings, false)
    if (!mine) return { result: CLOSED.byAnother(id, file.lane) }
    return { result: (await $.fs.exists(answerPath(dir, id))) ? CLOSED.first(id) : CLOSED.unanswered(id) }
  }).catch((_$, _e, next) => ({ deny: `close_decision failed: ${next.error.message ?? next.error.kind}` }))

  on('tool.run', { tool: LIST }, async ($, e) => {
    const { lane } = e as unknown as { lane: string }
    const root = await projectRootOf($)
    const me = await $.session.id()
    const listed = (await readAll($, [await ownFolder($, settings)])).filter(d => d.project === root && d.lane === lane)
    return { result: listText(lane, listed, me) }
  }).catch((_$, _e, next) => ({ deny: `list_decisions failed: ${next.error.message ?? next.error.kind}` }))
}

/** A text's line breaks, each followed by the indent of a numbered entry's lines. */
const indented = (text: string) => text.replace(/\r\n|\r|\n/g, '\n   ')

/**
 * `list_decisions`'s reply, the owner's layout (2026-12-11): a line saying how many, then each decision, oldest first,
 * numbered, with its id, when it was raised, whether it is this session's and not yet sent, its question, and its
 * answer or that it waits.
 */
export function listText(lane: string, decisions: readonly DecisionEntry[], me: string): string {
  if (decisions.length === 0) return `Lane ${lane} has no decisions in this project that aren't closed.`
  const head =
    decisions.length === 1
      ? `Lane ${lane} has 1 decision in this project that isn't closed:`
      : `Lane ${lane} has ${decisions.length} decisions in this project that aren't closed, oldest first:`
  const items = decisions.map((d, i) =>
    [
      `${i + 1}. ${d.id}, raised ${d.raisedAt}${d.sessionId === me && d.status === 'open' ? ', by this session' : ''}`,
      `   Question: ${indented(d.question)}`,
      d.answer === null
        ? "   Waiting for the owner's answer."
        : `   Answered ${d.answer.answeredAt}: "${indented(d.answer.answer)}"`,
    ].join('\n'),
  )
  return [head, ...items].join('\n\n')
}
