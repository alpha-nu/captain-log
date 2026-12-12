import { atom, read, update } from 'claude-code'
import type { EngineInterface as Dollar } from 'claude-code'
import type { AnswerFile, ClosedFile, DecisionEntry, DecisionFile, DecisionId, Scope, ScopeFile, Shape } from '../types'

/** A decision's file name: `<id>.json`, the id letters, digits and dashes only. */
const DECISION_NAME = /^([A-Za-z0-9-]+)\.json$/

/** The shape every file is written in. Its type is the contract's `Shape`, so it can't differ from the extension's. */
export const SHAPE: Shape = 1

/**
 * A control character other than tab, newline or carriage return: the set the engine's text check refuses as an escape
 * sequence. The engine refuses a whole drawn tree when any text holds one, so a decision carrying one would blank the
 * pane in every window. A lane quoting terminal output brings them (a colour code's ESC). The engine also refuses
 * U+10EEEE, and an image-cell combining mark that opens a text or follows U+2800, which text a lane writes doesn't carry.
 */
export const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/

/**
 * A text without its control characters. What's left is what a field showed: a pasted colour code keeps its visible
 * "[31m" and loses only the ESC.
 */
export function withoutControls(text: string): string {
  return text.replace(new RegExp(CONTROL, 'g'), '')
}

/** The folder a setting names, a leading `~` read as HOME. */
async function folderOf($: Dollar, setting: string): Promise<string> {
  if (setting !== '~' && !setting.startsWith('~/')) return setting
  return `${await $.env.get('HOME')}${setting.slice(1)}`
}

/** The plugin's setting: `decisions_folder`, the main folder, holding one folder of decisions per project. */
export type Settings = { decisionsFolder: string }

/**
 * This session's project root, as it was when the session started. A `/cd`, the host's change of directory or a
 * worktree move later moves `$.session.root()`; the pinned root keeps every decision of the session in one project
 * folder, each recording that project, so "This project" lists them together. The session's state keeps it across a
 * reload, which runs `session.start` again.
 */
const projectRoot = atom({ plugin: 'captain-log', key: 'projectRoot' } as const, null as string | null)

/** Pins this session's project root, once: `session.start` calls it before anything can move the root. */
export async function pinProject($: Dollar): Promise<void> {
  const root = await $.session.root()
  await update($, projectRoot, kept => kept ?? root)
}

/** This session's project root as pinned at its start. Only reads, so a drawing may call it. */
export async function projectRootOf($: Dollar): Promise<string> {
  return (await read($, projectRoot)) ?? (await $.session.root())
}

/** This session's project folder: the folder named as the last part of its pinned root, inside the main folder. */
export async function ownFolder($: Dollar, settings: Settings): Promise<string> {
  const root = await projectRootOf($)
  return `${await folderOf($, settings.decisionsFolder)}/${root.slice(root.lastIndexOf('/') + 1)}`
}

/** Every project's folder: each directory directly inside the main folder. A file there, or a link, is no project. */
export async function allFolders($: Dollar, settings: Settings): Promise<string[]> {
  const main = await folderOf($, settings.decisionsFolder)
  if (!(await $.fs.exists(main))) return []
  return (await $.fs.list(main)).filter(e => e.kind === 'dir').map(e => `${main}/${e.name}`)
}

export const decisionPath = (folder: string, id: DecisionId) => `${folder}/${id}.json`
export const answerPath = (folder: string, id: DecisionId) => `${folder}/${id}.answer.json`
/** The claim of the session that closed a decision first. Its dot keeps it out of `DECISION_NAME`. */
export const closedPath = (folder: string, id: DecisionId) => `${folder}/${id}.closed.json`
/** A project folder's switch. Its leading dot keeps it out of `DECISION_NAME`, so no read takes it for a decision. */
export const scopePath = (folder: string) => `${folder}/.scope.json`

/** A new id: the time it was raised, the lane, and six random characters. */
export function newId(lane: string, raisedAt: string): DecisionId {
  const time = raisedAt.replace(/[^0-9]/g, '').slice(0, 14)
  const who = lane.replace(/[^A-Za-z0-9-]/g, '-')
  return `${time}-${who}-${Math.random().toString(36).slice(2, 8)}`
}

/** The text of a file, parsed; null when it doesn't parse, as when caught mid-write. */
async function readJson<T>($: Dollar, path: string): Promise<T | null> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    // Skipped until the next read: a file another session is still writing
    // parses then.
    return null
  }
}

/**
 * A file, parsed, when its shape is `SHAPE`, or it has none: written before shapes were recorded, it is in this shape,
 * and reads as it, with `shape` set. Null for a file of any other shape, as for one that doesn't parse.
 */
async function readShaped<T extends { shape: Shape }>($: Dollar, path: string): Promise<T | null> {
  const file = await readJson<Omit<T, 'shape'> & { shape?: unknown }>($, path)
  if (file === null || (file.shape !== undefined && file.shape !== SHAPE)) return null
  return { ...file, shape: SHAPE } as T
}

export async function readDecision($: Dollar, folder: string, id: DecisionId): Promise<DecisionFile | null> {
  return readShaped<DecisionFile>($, decisionPath(folder, id))
}

export async function writeDecision($: Dollar, folder: string, file: DecisionFile): Promise<void> {
  await $.fs.write(decisionPath(folder, file.id), `${JSON.stringify(file, null, 2)}\n`)
}

/**
 * Every decision in `folder` whose file `keep` takes, each with its answer once one parses in a shape this surface
 * reads, and the folder it was read from. An entry's id is its file's name, never the id the file records, so a path
 * built from it stays in the folder. Any window may have written the answer, so it is read without its control
 * characters, and every pane, the status line and delivery get it clean. Only a kept decision's answer file is read.
 */
async function readFolder($: Dollar, folder: string, keep: (file: DecisionFile) => boolean): Promise<DecisionEntry[]> {
  if (!(await $.fs.exists(folder))) return []
  const names = new Set((await $.fs.list(folder)).map(e => e.name))
  const entries: DecisionEntry[] = []
  for (const name of names) {
    const id = DECISION_NAME.exec(name)?.[1]
    if (id === undefined) continue
    const file = await readDecision($, folder, id)
    if (file === null || !keep(file)) continue
    const answer = names.has(`${id}.answer.json`) ? await readShaped<AnswerFile>($, answerPath(folder, id)) : null
    entries.push({ ...file, id, folder, answer: answer === null ? null : { ...answer, answer: withoutControls(answer.answer) } })
  }
  return entries
}

/** Every decision in `folders` whose file `keep` takes, oldest first, each with its answer once one exists. */
export async function readWhere(
  $: Dollar,
  folders: readonly string[],
  keep: (file: DecisionFile) => boolean,
): Promise<DecisionEntry[]> {
  const entries = (await Promise.all(folders.map(f => readFolder($, f, keep)))).flat()
  return entries.sort((a, b) => a.raisedAt.localeCompare(b.raisedAt))
}

/** Every decision in `folders` that isn't closed, oldest first, each with its answer once one exists. */
export function readAll($: Dollar, folders: readonly string[]): Promise<DecisionEntry[]> {
  return readWhere($, folders, file => file.status !== 'closed')
}

/**
 * Every closed decision in `folders`, with its answer or none, newest first: by when it closed, else when it was answered, else
 * when it was raised, since a file closed before `closedAt` was recorded has none. Only the history view reads it.
 */
export async function readClosed($: Dollar, folders: readonly string[]): Promise<DecisionEntry[]> {
  const at = (e: DecisionEntry) => e.closedAt ?? e.answer?.answeredAt ?? e.raisedAt
  const entries = (await Promise.all(folders.map(f => readFolder($, f, file => file.status === 'closed')))).flat()
  return entries.sort((a, b) => at(b).localeCompare(at(a)))
}

/**
 * Deletes the closed decisions `entries` names, each from its own folder, as the owner's clear does: every answer file
 * and close's claim first, then every decision file. A clear stopped between the two leaves closed decisions with
 * neither, which the history still lists and the next clear removes; the other order could leave an answer file or a
 * claim that no read lists and no clear finds. `-f`: a file already gone, as when the other surface cleared it first,
 * or a claim no close made, is no error. The entries are those `readClosed` returned, so each id is a file name that
 * matched `DECISION_NAME` and no path leaves its folder. No status is read again. `$.fs` deletes nothing, so `rm`
 * runs, with no shell.
 */
export async function clearClosed($: Dollar, entries: readonly { id: DecisionId; folder: string }[]): Promise<void> {
  const beside = entries.flatMap(e => [answerPath(e.folder, e.id), closedPath(e.folder, e.id)])
  const decisions = entries.map(e => decisionPath(e.folder, e.id))
  for (const paths of [beside, decisions]) {
    const removed = await $.process.run(['rm', '-f', '--', ...paths])
    if (removed.exitCode !== 0) throw new Error(`the clear stopped: rm exited ${removed.exitCode}: ${removed.stderr.trim()}`)
  }
}

/** Who closed a decision first: the session its claim names, or `none` for one closed before claims were made. */
export type Claim = { by: string } | 'none'

export async function readClaim($: Dollar, folder: string, id: DecisionId): Promise<Claim> {
  const claim = await readShaped<ClosedFile>($, closedPath(folder, id))
  return claim === null ? 'none' : { by: claim.sessionId }
}

/**
 * Claims the close of `id` for `sessionId`, as a press records an answer: the claim is written to a temporary file, then
 * linked into place, and `ln` refuses one that exists, so only one session's claim is made. True when this call made it.
 */
export async function claimClose($: Dollar, folder: string, id: DecisionId, sessionId: string): Promise<boolean> {
  const temp = `${folder}/${id}.closed.${sessionId}.tmp`
  const claim: ClosedFile = { shape: SHAPE, sessionId }
  await $.fs.write(temp, `${JSON.stringify(claim, null, 2)}\n`)
  const linking = await $.process.run(['ln', temp, closedPath(folder, id)])
  await $.process.run(['rm', '-f', temp])
  return linking.exitCode === 0
}

/** The switch in a project's folder: "This project" unless its file says All projects. */
export async function readScope($: Dollar, folder: string): Promise<Scope> {
  return (await readShaped<ScopeFile>($, scopePath(folder)))?.scope === 'all' ? 'all' : 'project'
}

/** This module's switch writes, run one at a time. */
let scopeWriting: Promise<void> = Promise.resolve()

/**
 * Sets the switch in a project's folder. Writes run one at a time, so the last toggle renames last and wins, and two
 * never share this session's temporary file. Each failure reaches its own caller; the queue only waits for it.
 */
export function writeScope($: Dollar, folder: string, scope: Scope): Promise<void> {
  const write = scopeWriting.then(() => renameScope($, folder, scope))
  scopeWriting = write.then(
    () => undefined,
    () => undefined,
  )
  return write
}

/**
 * The switch's file, whole, to a temporary file of this session's, then `mv` renames it over the old one in one step,
 * so no read sees half of it. `$.fs` renames nothing.
 */
async function renameScope($: Dollar, folder: string, scope: Scope): Promise<void> {
  const file: ScopeFile = { shape: SHAPE, scope }
  const temp = `${folder}/.scope.${await $.session.id()}.tmp`
  await $.fs.write(temp, `${JSON.stringify(file, null, 2)}\n`)
  const moved = await $.process.run(['mv', '-f', '--', temp, scopePath(folder)])
  if (moved.exitCode !== 0) throw new Error(`the switch wasn't saved: mv exited ${moved.exitCode}: ${moved.stderr.trim()}`)
}
