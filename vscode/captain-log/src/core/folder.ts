import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import type { AnswerFile, DecisionEntry, DecisionFile, Scope, ScopeFile, Shape } from '../../../../plugins/captain-log/types'

/**
 * A decision's file name: `<id>.json`, the id letters, digits and dashes only, so an answer file or a press's
 * temporary file is never read as a decision. Written as the plugin's store.ts writes it; a test compares the two.
 */
export const DECISION_NAME = /^([A-Za-z0-9-]+)\.json$/

/** The shape every file is written in. Its type is the contract's `Shape`, so it can't differ from the plugin's. */
export const SHAPE: Shape = 1

/**
 * A control character other than tab, newline or carriage return, the plugin's set (store.ts): a typed answer is sent
 * without them, and every answer is read without them. A test compares the two.
 */
export const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/

/** A text without its control characters: a pasted colour code keeps its visible "[31m" and loses only the ESC. */
export function withoutControls(text: string): string {
  return text.replace(new RegExp(CONTROL, 'g'), '')
}

/** The folder a setting names, a leading `~` read as the home folder. */
export function folderOf(setting: string): string {
  if (setting !== '~' && !setting.startsWith('~/')) return setting
  return `${homedir()}${setting.slice(1)}`
}

/** The setting's default, the plugin's `decisions_folder` default: the main folder, one folder per project inside it. */
export const DEFAULT_FOLDER = '~/.claude/captain-log'

/**
 * The main folder: the one the setting names when it is absolute once `~` is read, otherwise the default's, with
 * `refused` set so the caller can say so. A relative path would be read from the extension host's own folder while the
 * watcher's `Uri.file` took it from the file system's root, so the two would disagree.
 */
export function folderFrom(setting: string): { folder: string; refused: boolean } {
  const folder = folderOf(setting)
  return isAbsolute(folder) ? { folder, refused: false } : { folder: folderOf(DEFAULT_FOLDER), refused: true }
}

/**
 * A project's folder: the folder named as the last part of the project's root, inside the main folder, as the
 * plugin's `ownFolder` names it from the session's pinned root. Here the root is the window's first folder.
 */
export function projectFolder(main: string, root: string): string {
  return `${main}/${root.slice(root.lastIndexOf('/') + 1)}`
}

/**
 * Every project's folder: each directory directly inside the main folder, as the plugin's `allFolders` lists them. A
 * file there, or a link, is no project. A main folder that isn't there has none, and is left uncreated.
 */
export async function allFolders(main: string): Promise<string[]> {
  try {
    return (await readdir(main, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => `${main}/${e.name}`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export const decisionPath = (folder: string, id: string) => `${folder}/${id}.json`
export const answerPath = (folder: string, id: string) => `${folder}/${id}.answer.json`
/** The claim of the session that closed a decision first. Its dot keeps it out of `DECISION_NAME`. */
export const closedPath = (folder: string, id: string) => `${folder}/${id}.closed.json`
/** A project folder's switch. Its leading dot keeps it out of `DECISION_NAME`, so no read takes it for a decision. */
export const scopePath = (folder: string) => `${folder}/.scope.json`

/** The text of a file, parsed; null when it doesn't parse, as when caught mid-write, or isn't there. */
async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    // Skipped until the next read: a file another session is still writing parses then.
    return null
  }
}

/**
 * A file, parsed, when its shape is `SHAPE`, or it has none: written before shapes were recorded, it is in this shape,
 * and reads as it, with `shape` set. Null for a file of any other shape, as for one that doesn't parse. The plugin's
 * `readShaped`.
 */
async function readShaped<T extends { shape: Shape }>(path: string): Promise<T | null> {
  const file = await readJson<Omit<T, 'shape'> & { shape?: unknown }>(path)
  if (file === null || (file.shape !== undefined && file.shape !== SHAPE)) return null
  return { ...file, shape: SHAPE } as T
}

export function readDecision(folder: string, id: string): Promise<DecisionFile | null> {
  return readShaped<DecisionFile>(decisionPath(folder, id))
}

/** A decision's answer file, parsed and without its control characters, since any window may have written it. */
export async function readAnswer(folder: string, id: string): Promise<AnswerFile | null> {
  const answer = await readShaped<AnswerFile>(answerPath(folder, id))
  return answer === null ? null : { ...answer, answer: withoutControls(answer.answer) }
}

/**
 * Every decision in `folder` whose status `keep` takes, each with its answer once one parses in a shape this surface
 * reads, and the folder it was read
 * from. An entry's id is its file's name, never the id the file records, so a path built from it stays in the folder,
 * as in the plugin's read. A folder that isn't there reads as empty and is left uncreated, as the plugin's read leaves it: a path typed
 * into Settings is saved at each pause, and every half-typed prefix would otherwise become a folder.
 */
async function readFolder(folder: string, keep: (status: DecisionFile['status']) => boolean): Promise<DecisionEntry[]> {
  let names: Set<string>
  try {
    names = new Set(await readdir(folder))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const entries: DecisionEntry[] = []
  for (const name of names) {
    const id = DECISION_NAME.exec(name)?.[1]
    if (id === undefined) continue
    const file = await readDecision(folder, id)
    if (file === null || !keep(file.status)) continue
    const answer = names.has(`${id}.answer.json`) ? await readAnswer(folder, id) : null
    entries.push({ ...file, id, folder, answer })
  }
  return entries
}

/**
 * Every decision in `folders` that isn't closed, oldest first, each with its answer once one exists: the plugin's
 * `readAll`.
 */
export async function readOpen(folders: readonly string[]): Promise<DecisionEntry[]> {
  const entries = (await Promise.all(folders.map(f => readFolder(f, status => status !== 'closed')))).flat()
  return entries.sort((a, b) => a.raisedAt.localeCompare(b.raisedAt))
}

/**
 * Every closed decision in `folders`, with its answer or none, newest first: by when it closed, else when it was
 * answered, else when it was raised, since a file closed before `closedAt` was recorded has none. The plugin's
 * `readClosed`.
 */
export async function readClosed(folders: readonly string[]): Promise<DecisionEntry[]> {
  const at = (e: DecisionEntry) => e.closedAt ?? e.answer?.answeredAt ?? e.raisedAt
  const entries = (await Promise.all(folders.map(f => readFolder(f, status => status === 'closed')))).flat()
  return entries.sort((a, b) => at(b).localeCompare(at(a)))
}

/**
 * Deletes the closed decisions `entries` names, each from its own folder, as the plugin's `clearClosed` does: every
 * answer file and close's claim first, then every decision file. A clear stopped between the two leaves closed
 * decisions with neither, which the history still lists and the next clear removes; the other order could leave an
 * answer file or a claim that no read lists and no clear finds. One file at a time, so the first that can't be removed
 * stops the clear there. A file already gone, as when the plugin cleared it first, or a claim no close made, is no
 * error. The entries are those `readClosed` returned, so each id is a file name that matched `DECISION_NAME` and no path
 * leaves its folder.
 */
export async function clearClosed(entries: readonly Pick<DecisionEntry, 'id' | 'folder'>[]): Promise<void> {
  const beside = entries.flatMap(e => [answerPath(e.folder, e.id), closedPath(e.folder, e.id)])
  const decisions = entries.map(e => decisionPath(e.folder, e.id))
  for (const path of [...beside, ...decisions]) await rm(path, { force: true })
}

/** The switch in a project's folder: "This project" unless its file says All projects. The plugin's `readScope`. */
export async function readScope(folder: string): Promise<Scope> {
  return (await readShaped<ScopeFile>(scopePath(folder)))?.scope === 'all' ? 'all' : 'project'
}

/**
 * Sets the switch in a project's folder, to the file the plugin's `writeScope` writes: whole, to a temporary file of
 * this write's own, then renamed over the old one in one step, so no read sees half of it and two writes in flight never
 * share a temporary file. Unlike the plugin's, writes aren't queued, so two in flight can land in either order; a caller
 * awaits each before the next. The project's folder is made first when it isn't there, as the plugin's write makes it:
 * a project with no decision yet has none.
 */
export async function writeScope(folder: string, scope: Scope): Promise<void> {
  const file: ScopeFile = { shape: SHAPE, scope }
  const temp = `${folder}/.scope.${randomBytes(8).toString('hex')}.tmp`
  await mkdir(folder, { recursive: true })
  await writeFile(temp, `${JSON.stringify(file, null, 2)}\n`)
  await rename(temp, scopePath(folder))
}
