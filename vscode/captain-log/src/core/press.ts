import { randomBytes } from 'node:crypto'
import { access, link, unlink, writeFile } from 'node:fs/promises'
import type { AnswerFile, DecisionEntry } from '../../../../plugins/captain-log/types'
import { SHAPE, answerPath, readAnswer, readDecision, withoutControls } from './folder'

/**
 * What the owner pressed: an option, by its index in the decision's `options` in the file's order (each button carries
 * its own, so the list's order, recommended first, never maps back), or the words typed in the field.
 */
export type Words = { option: number } | { typed: string }

export type Outcome =
  /** Nothing sent and nothing to show: the typed words were blank, or a press on this decision is under way here. */
  | { kind: 'none' }
  /**
   * The answer file is linked: by this press, with its words, or by an earlier press in this window, read back (null
   * only if that file no longer parses, or is of a shape this window doesn't read).
   */
  | { kind: 'answered'; answer: AnswerFile | null }
  /**
   * Another window answered first: its answer, read back, or null when that file doesn't parse or is of a shape this
   * window doesn't read.
   */
  | { kind: 'lost'; answer: AnswerFile | null }
  /** Its lane closed the decision before the press: nothing was linked. */
  | { kind: 'closed-before' }
  /** Nothing was linked, for `reason`: the buttons stay. */
  | { kind: 'failed'; reason: string }

/** Decisions with a press under way in this window: a second press on one sends nothing. */
const pressing = new Set<string>()
/** The answer files this window linked, by path: its own answer never reads as one given elsewhere. */
const linkedHere = new Set<string>()

/**
 * A press's own temporary file, `<id>.answer.<random>.tmp`, new for every press. A name used twice would share the
 * linked answer's inode, so the next write to it would rewrite the answer. It never ends in `.json`, so no read of the
 * folder takes it for a decision.
 */
export function tempPath(folder: string, id: string): string {
  return `${folder}/${id}.answer.${randomBytes(8).toString('hex')}.tmp`
}

/**
 * Records the owner's answer to `entry`, the decision as this window's last read of its file gave it, as
 * `<id>.answer.json` beside it in the folder it was read from, created only if it isn't there, and says how it went.
 * An option's answer is its `label` from that read, never text from the page; typed words are sent without their
 * control characters, and blank ones send nothing.
 *
 * The decision's file is read again first, for its status alone: the list may be a read old, so its lane may have
 * closed it since, and an answer to it would never be delivered, so nothing is linked. A file caught mid-write reads
 * as null, as a lane's own rewrite of it looks, and the press goes on, so no answer is dropped. A file of a shape this
 * window doesn't read reads as null too, and the press goes on alike.
 */
export async function press(entry: Pick<DecisionEntry, 'id' | 'options' | 'folder'>, words: Words): Promise<Outcome> {
  const { id, folder } = entry
  if ('typed' in words && withoutControls(words.typed).trim() === '') return { kind: 'none' }
  if (pressing.has(id)) return { kind: 'none' }
  pressing.add(id)
  try {
    if ((await readDecision(folder, id))?.status === 'closed') return { kind: 'closed-before' }
    let text: string
    if ('typed' in words) text = withoutControls(words.typed)
    else {
      const option = entry.options[words.option]
      if (option === undefined) return { kind: 'failed', reason: `${id} has no option ${words.option}` }
      text = option.label
    }
    return await record(folder, id, text, tempPath(folder, id))
  } catch (error) {
    return { kind: 'failed', reason: String(error) }
  } finally {
    pressing.delete(id)
  }
}

/**
 * Writes `text` as the answer to `id`: whole, to `temp`, refused if that name is taken, then linked into place, and the
 * link fails when the answer file exists, so of two presses only one links. The press removes the file it wrote.
 * `press` gives every call a new `temp`.
 */
export async function record(folder: string, id: string, text: string, temp: string): Promise<Outcome> {
  const target = answerPath(folder, id)
  const answer: AnswerFile = { shape: SHAPE, answer: text, answeredAt: new Date().toISOString() }
  let written = false
  try {
    await writeFile(temp, `${JSON.stringify(answer, null, 2)}\n`, { flag: 'wx' })
    written = true
    await link(temp, target)
    linkedHere.add(target)
    return { kind: 'answered', answer }
  } catch (error) {
    // Whatever failed, the answer file's presence decides, as the plugin's pane does: there, it was given elsewhere
    // (lost) or by this window before (answered); not there, nothing was sent (failed), and the error says why.
    if (!(await access(target).then(() => true, () => false))) return { kind: 'failed', reason: String(error) }
    const given = await readAnswer(folder, id)
    return linkedHere.has(target) ? { kind: 'answered', answer: given } : { kind: 'lost', answer: given }
  } finally {
    if (written) await unlink(temp)
  }
}
