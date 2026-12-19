import { existsSync } from 'node:fs'
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { DecisionEntry, DecisionFile, DecisionOption } from '../../../../plugins/captain-log/types'
import { CONTROL, SHAPE, allFolders, answerPath, closedPath, decisionPath, projectFolder, readDecision, readOpen } from '../core/folder'

/** Where a call runs: the main folder, the session's project root and session id, and the clock. */
export type Context = { main: string; root: string; sessionId: string; now: () => Date }

/** A tool's answer: its text, and whether it refused. */
export type Reply = { text: string; isError: boolean }

const ok = (text: string): Reply => ({ text, isError: false })
const refuse = (text: string): Reply => ({ text, isError: true })

const LANE = {
  type: 'string',
  description:
    "Who is asking: your role if you have one, such as backend; otherwise this project's folder name. Give the same " +
    'text every time: closing the decision needs it.',
}

/** The three tools, under the plugin's names. */
export const TOOLS = [
  {
    name: 'raise_decision',
    description:
      "Put a decision to the owner on the Captain's Log, in place of a question dialog. Its reply gives a command to " +
      "run in the background: it ends once the owner answers, and list_decisions then shows the owner's words.",
    inputSchema: {
      type: 'object',
      properties: {
        lane: LANE,
        question: { type: 'string', description: 'The question, in plain words.' },
        options: {
          type: 'array',
          description: 'The options, the one you recommend first if you recommend one.',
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
        recommended: {
          type: 'string',
          description: "The label of the option you recommend. Only when you have a real preference: otherwise leave it out.",
        },
      },
      required: ['lane', 'question', 'options'],
    },
  },
  {
    name: 'close_decision',
    description:
      'Close a decision of your lane once the owner has answered it, before you record the answer: its reply says ' +
      'whether this session records it. A closed decision leaves the list for the history.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: "The decision's id." }, lane: LANE },
      required: ['id', 'lane'],
    },
  },
  {
    name: 'list_decisions',
    description:
      "List your lane's decisions in this project that aren't closed, each with the owner's answer once given. Call " +
      'it first in a new or reopened conversation and after /clear, and again when a waiting command ends or the ' +
      'owner says they answered. Close each answered one with close_decision before anything else: its reply says ' +
      'whether you record the answer. For each one still waiting, tell the owner which decision you are waiting on, ' +
      'and run the waiting command it gives, in the background.',
    inputSchema: { type: 'object', properties: { lane: LANE }, required: ['lane'] },
  },
]

/** The server's instructions, and the `decisions` prompt's text. */
export const RULES = [
  "Captain's Log: put every question for the owner with raise_decision, in place of the question dialog.",
  "- Your lane: your role if you have one, such as backend; otherwise this project's folder name. Give the same text every time.",
  '- First, in a new or reopened conversation and after /clear, call list_decisions.',
  '- After a raise, run the waiting command its reply gives, in the background. When it ends, call list_decisions.',
  "- Close each answered decision with close_decision before anything else. Record the owner's words only if its reply says you record them.",
  '- Word a question so it makes sense read on its own; give each option what choosing it changes. Recommend one only when you have a real preference: put it first, with no "(Recommended)".',
  "- Never write, edit or delete the Captain's Log's files yourself.",
].join('\n')

/** What the plugin enabled leaves the server: no tools, and why. */
export const VIEWER =
  "The Captain's Log plugin is enabled here, and its own tools serve this session: this server offers none."

const RECORD =
  "Record the owner's words exactly, with the date, where the work that needed them is tracked, such as its task " +
  'row, plan or notes. If nothing tracks it, quote them in your reply.'

const CLOSED = {
  first: (id: string) => `Closed decision ${id}. You closed it first, so you record the answer. ${RECORD}`,
  unanswered: (id: string) => `Closed decision ${id}. It had no answer, so there is nothing to record.`,
  byAnother: (id: string, lane: string) =>
    `Decision ${id} was already closed by another session of lane ${lane}, which records the answer. Don't record ` +
    'it again.',
  byYou: (id: string) =>
    `Decision ${id} is already closed: you closed it, so you record the answer if you haven't yet.`,
}

/** A text as one shell word. */
const quoted = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`

/** How to wait for decision `id`: a background command that ends once it is answered, or closed without an answer. */
export function waitingCommand(folder: string, id: string): string {
  return (
    `until [ -e ${quoted(answerPath(folder, id))} ] || grep -q '"status": "closed"' ${quoted(decisionPath(folder, id))}; ` +
    `do sleep 5; done; echo "Captain's Log: decision ${id} is answered or closed. Call list_decisions."`
  )
}

function howToWait(folder: string, id: string): string {
  return (
    `Run this in the background, described as "Waiting on decision ${id}: when it ends, call list_decisions". ` +
    `It ends once the owner answers, or the decision is closed.\n${waitingCommand(folder, id)}`
  )
}

/** The plugin's id: the raise's time to the second, the lane, and six random letters or digits. */
function newId(lane: string, raisedAt: string): string {
  const time = raisedAt.replace(/[^0-9]/g, '').slice(0, 14)
  return `${time}-${lane.replace(/[^A-Za-z0-9-]/g, '-')}-${Math.random().toString(36).slice(2, 8)}`
}

export async function raise(
  ctx: Context,
  { lane, question, options, recommended }: { lane: string; question: string; options: DecisionOption[]; recommended?: string },
): Promise<Reply> {
  if (options.length === 0) return refuse('A decision needs at least one option.')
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
    return refuse(
      `${field} holds U+${code}, a control character, such as the ESC that opens a terminal colour code; take it ` +
        'out and raise the decision again.',
    )
  }
  if (recommended !== undefined && !options.some(o => o.label === recommended)) {
    return refuse(`"${recommended}" isn't one of the options' labels; name one of them, or leave recommended out.`)
  }
  const folder = projectFolder(ctx.main, ctx.root)
  const raisedAt = ctx.now().toISOString()
  const id = newId(lane, raisedAt)
  const file: DecisionFile = {
    shape: SHAPE,
    id,
    project: ctx.root,
    lane,
    sessionId: ctx.sessionId,
    raisedAt,
    question,
    options,
    recommended,
    status: 'open',
  }
  await mkdir(folder, { recursive: true })
  await writeFile(decisionPath(folder, id), `${JSON.stringify(file, null, 2)}\n`, { flag: 'wx' })
  return ok(`Raised decision ${id} for lane ${lane}.\n\n${howToWait(folder, id)}`)
}

/** The session the claim on decision `id` names, or null when there is none. */
async function claimant(folder: string, id: string): Promise<string | null> {
  try {
    return (JSON.parse(await readFile(closedPath(folder, id), 'utf8')) as { sessionId?: string }).sessionId ?? null
  } catch {
    return null
  }
}

/** Links the claim on closing decision `id`, create-only, as the plugin does: true when this call made it. */
async function claim(folder: string, id: string, sessionId: string): Promise<boolean> {
  const temp = `${folder}/${id}.closed.${sessionId}.tmp`
  await writeFile(temp, `${JSON.stringify({ shape: SHAPE, sessionId }, null, 2)}\n`)
  try {
    await link(temp, closedPath(folder, id))
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  } finally {
    await rm(temp, { force: true })
  }
}

export async function close(ctx: Context, { id, lane }: { id: string; lane: string }): Promise<Reply> {
  const own = projectFolder(ctx.main, ctx.root)
  let folder = own
  let file = await readDecision(own, id)
  for (const other of file === null ? await allFolders(ctx.main) : []) {
    file = await readDecision(other, id)
    if (file !== null) {
      folder = other
      break
    }
  }
  if (file === null) return refuse(`No decision ${id}.`)
  if (file.lane !== lane) return refuse(`Decision ${id} is ${file.lane}'s; a lane closes only its own.`)
  if (file.status === 'closed') {
    return refuse((await claimant(folder, id)) === ctx.sessionId ? CLOSED.byYou(id) : CLOSED.byAnother(id, file.lane))
  }
  const mine = await claim(folder, id, ctx.sessionId)
  const closed: DecisionFile = { ...file, status: 'closed', closedAt: ctx.now().toISOString() }
  await writeFile(decisionPath(folder, id), `${JSON.stringify(closed, null, 2)}\n`)
  if (!mine) return ok(CLOSED.byAnother(id, file.lane))
  return ok(existsSync(answerPath(folder, id)) ? CLOSED.first(id) : CLOSED.unanswered(id))
}

/** A text's line breaks, each followed by the indent of a numbered entry's lines. */
const indented = (text: string) => text.replace(/\r\n|\r|\n/g, '\n   ')

export async function list(ctx: Context, { lane }: { lane: string }): Promise<Reply> {
  const folder = projectFolder(ctx.main, ctx.root)
  const listed = (await readOpen([folder])).filter(d => d.project === ctx.root && d.lane === lane)
  return ok(listText(lane, listed))
}

/** As the plugin lists them, with no mark for this session's, and each waiting one's command. */
function listText(lane: string, decisions: readonly DecisionEntry[]): string {
  if (decisions.length === 0) return `Lane ${lane} has no decisions in this project that aren't closed.`
  const head =
    decisions.length === 1
      ? `Lane ${lane} has 1 decision in this project that isn't closed:`
      : `Lane ${lane} has ${decisions.length} decisions in this project that aren't closed, oldest first:`
  const items = decisions.map((d, i) =>
    [
      `${i + 1}. ${d.id}, raised ${d.raisedAt}`,
      `   Question: ${indented(d.question)}`,
      d.answer === null
        ? `   Waiting for the owner's answer. ${indented(howToWait(d.folder, d.id))}`
        : `   Answered ${d.answer.answeredAt}: "${indented(d.answer.answer)}"`,
    ].join('\n'),
  )
  return [head, ...items].join('\n\n')
}
