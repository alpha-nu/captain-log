import type { EngineInterface as Dollar, On } from 'claude-code'
import type { DecisionOption } from '../types'
import { readNow } from './read'
import { CONTROL, SHAPE, allFolders, newId, ownFolder, projectRootOf, readDecision, writeDecision } from './store'
import type { Settings } from './store'

const RAISE = 'mcp__captain-log__raise_decision'
const CLOSE = 'mcp__captain-log__close_decision'

/** Declares both tools; called at `session.start`, where a registration first binds. */
export async function registerTools($: Dollar): Promise<void> {
  await $.tool.register({
    name: 'raise_decision',
    description:
      "Put a decision to the owner on the Captain's Log, in place of a question dialog. The owner's answer " +
      "arrives later as a message from the Captain's Log, quoting their words.",
    inputSchema: {
      type: 'object',
      properties: {
        lane: { type: 'string', description: 'Your role, such as backend.' },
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
    description: "Close a decision of your lane once its answer is quoted into its task row. It leaves the list.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: "The decision's id." },
        lane: { type: 'string', description: 'Your role, such as backend.' },
      },
      required: ['id', 'lane'],
    },
    isDeferred: false,
  })
}

/**
 * Serves both tools: a raise writes into this session's project folder, and a close finds the decision in whichever
 * project's folder holds it and writes there. After each write, every project's folder is read again and the pane and
 * the status line updated from it, as the timer's read does, without delivering.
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
    return { result: `Raised decision ${id}. The owner's answer will arrive as a message from the Captain's Log.` }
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
    await writeDecision($, dir, { ...file, status: 'closed', closedAt: new Date(await $.clock.now()).toISOString() })
    await readNow($, settings, false)
    return { result: `Closed decision ${id}.` }
  }).catch((_$, _e, next) => ({ deny: `close_decision failed: ${next.error.message ?? next.error.kind}` }))
}
