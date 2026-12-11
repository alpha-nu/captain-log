import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chmod, link, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'
import type { AnswerFile } from '../../../../plugins/captain-log/types'
import { DECISION_NAME } from '../core/folder'
import { type Outcome, press, record, tempPath } from '../core/press'
import { OPTIONS, withFolder, writeAnswerFile, writeDecisionFile } from './support'

const names = async (folder: string) => (await readdir(folder)).sort()
const answerOf = async (folder: string, id: string) =>
  JSON.parse(await readFile(join(folder, `${id}.answer.json`), 'utf8')) as AnswerFile
/** A decision as the host's last read of its file gave it, with the folder it was read from. */
const read = (folder: string, id: string) => ({ id, options: OPTIONS, folder })

test("an option's press sends its label as the read of the decision file has it, in the answer file's exact bytes", () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'd1')
    const before = new Date().toISOString()
    const outcome = await press(read(folder, 'd1'), { option: 1 })
    const after = new Date().toISOString()

    const bytes = await readFile(join(folder, 'd1.answer.json'))
    assert.notEqual(bytes[0], 0xef, 'no byte-order mark')
    const text = bytes.toString('utf8')
    const answer = JSON.parse(text) as AnswerFile
    assert.deepEqual(Object.keys(answer), ['shape', 'answer', 'answeredAt'])
    assert.equal(answer.answer, OPTIONS[1].label)
    assert.equal(text, `${JSON.stringify({ shape: 1, answer: OPTIONS[1].label, answeredAt: answer.answeredAt }, null, 2)}\n`)
    assert.equal(new Date(answer.answeredAt).toISOString(), answer.answeredAt)
    assert.ok(before <= answer.answeredAt && answer.answeredAt <= after)
    assert.deepEqual(outcome, { kind: 'answered', answer })
    assert.deepEqual(await names(folder), ['d1.answer.json', 'd1.json'])
  }))

test('typed words are sent without their control characters and otherwise as typed; blank ones send nothing', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'blank')
    assert.deepEqual(await press(read(folder, 'blank'), { typed: ' \u0007\u001b \n\t' }), { kind: 'none' })
    assert.deepEqual(await names(folder), ['blank.json'])

    await writeDecisionFile(folder, 'typed')
    const outcome = await press(read(folder, 'typed'), { typed: ' \u001b[31mShip\u001b[0m it,\tbut\r\nonly to staging ' })
    const answer = await answerOf(folder, 'typed')
    assert.equal(answer.answer, ' [31mShip[0m it,\tbut\r\nonly to staging ')
    assert.deepEqual(outcome, { kind: 'answered', answer })
    assert.deepEqual(await names(folder), ['blank.json', 'typed.answer.json', 'typed.json'])
  }))

test('a press on a decision its lane closed meanwhile links nothing', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'shut', { status: 'closed', closedAt: '2026-11-28T10:00:00.000Z' })
    assert.deepEqual(await press(read(folder, 'shut'), { option: 0 }), { kind: 'closed-before' })
    assert.deepEqual(await press(read(folder, 'shut'), { typed: 'Ship it' }), { kind: 'closed-before' })
    assert.deepEqual(await names(folder), ['shut.json'])
  }))

test('a decision caught mid-write is pressed on, typed or by an option', () =>
  withFolder(async folder => {
    await writeFile(join(folder, 'typed.json'), '{\n  "id": "typed",\n  "status": "clo')
    const typed = await press(read(folder, 'typed'), { typed: 'Hold it' })
    const words = await answerOf(folder, 'typed')
    assert.equal(words.answer, 'Hold it')
    assert.deepEqual(typed, { kind: 'answered', answer: words })

    await writeFile(join(folder, 'option.json'), '{"id":')
    const option = await press(read(folder, 'option'), { option: 2 })
    const label = await answerOf(folder, 'option')
    assert.equal(label.answer, OPTIONS[2].label)
    assert.deepEqual(option, { kind: 'answered', answer: label })
    assert.deepEqual(await names(folder), ['option.answer.json', 'option.json', 'typed.answer.json', 'typed.json'])
  }))

test('an option the decision does not have links nothing', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'short')
    const outcome = await press(read(folder, 'short'), { option: OPTIONS.length })
    assert.deepEqual(outcome, { kind: 'failed', reason: `short has no option ${OPTIONS.length}` })
    assert.equal((await press(read(folder, 'short'), { option: -1 })).kind, 'failed')
    assert.deepEqual(await names(folder), ['short.json'])
  }))

test("a second press here while the first is under way sends nothing, and a press after this window's own answer isn't lost", () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'd1')
    const first = press(read(folder, 'd1'), { typed: 'First' })
    assert.deepEqual(await press(read(folder, 'd1'), { typed: 'Second' }), { kind: 'none' })
    const won = await first
    const answer = await answerOf(folder, 'd1')
    assert.equal(answer.answer, 'First')
    assert.deepEqual(won, { kind: 'answered', answer })
    assert.deepEqual(await press(read(folder, 'd1'), { option: 0 }), { kind: 'answered', answer })
    assert.deepEqual(await answerOf(folder, 'd1'), answer)
    assert.deepEqual(await names(folder), ['d1.answer.json', 'd1.json'])
  }))

/**
 * A window of its own: a worker loads the press module afresh, so it shares no memory of presses with any other.
 * Each round it waits at the gate for the other window, then presses.
 */
const WINDOW = `
const { workerData, parentPort } = require('node:worker_threads')
const { press } = require(workerData.press)
const gate = new Int32Array(workerData.gate)
;(async () => {
  const outcomes = []
  for (let round = 0; round < workerData.ids.length; round++) {
    Atomics.add(gate, 0, 1)
    Atomics.notify(gate, 0)
    const everyone = 2 * (round + 1)
    for (let seen = Atomics.load(gate, 0); seen < everyone; seen = Atomics.load(gate, 0)) Atomics.wait(gate, 0, seen)
    outcomes.push(await press({ id: workerData.ids[round], options: [], folder: workerData.folder }, { typed: workerData.words }))
  }
  parentPort.postMessage(outcomes)
})()
`

async function windowPressing(folder: string, ids: string[], words: string, gate: SharedArrayBuffer): Promise<Outcome[]> {
  const worker = new Worker(WINDOW, { eval: true, workerData: { press: join(__dirname, '../core/press.js'), folder, ids, words, gate } })
  const [outcomes] = (await once(worker, 'message')) as [Outcome[]]
  await worker.terminate()
  return outcomes
}

test('two windows pressing one decision at once: exactly one answer file, and the other window is shown that answer', () =>
  withFolder(async folder => {
    const ids = Array.from({ length: 25 }, (_, i) => `race-${i}`)
    for (const id of ids) await writeDecisionFile(folder, id)
    const gate = new SharedArrayBuffer(4)
    const [a, b] = await Promise.all([
      windowPressing(folder, ids, 'From window A', gate),
      windowPressing(folder, ids, 'From window B', gate),
    ])
    for (const [i, id] of ids.entries()) {
      const pair = [a[i], b[i]]
      assert.deepEqual(pair.map(o => o.kind).sort(), ['answered', 'lost'], id)
      const won = pair.find(o => o.kind === 'answered') as Extract<Outcome, { kind: 'answered' }>
      const lost = pair.find(o => o.kind === 'lost') as Extract<Outcome, { kind: 'lost' }>
      assert.deepEqual(lost.answer, won.answer, id)
      assert.equal(await readFile(join(folder, `${id}.answer.json`), 'utf8'), `${JSON.stringify(won.answer, null, 2)}\n`, id)
    }
    assert.deepEqual((await names(folder)).filter(name => name.endsWith('.tmp')), [])
  }))

test('a temporary name already taken is refused, and the answer it shares stays as written', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'd1')
    await writeAnswerFile(folder, 'd1', 'First', '2026-11-28T10:00:00.000Z')
    // An earlier press's name, left behind: linked, it shares the answer's inode.
    const temp = join(folder, 'd1.answer.reused.tmp')
    await link(join(folder, 'd1.answer.json'), temp)
    const before = await readFile(join(folder, 'd1.answer.json'))

    const outcome = await record(folder, 'd1', 'Second', temp)
    assert.deepEqual(outcome, { kind: 'lost', answer: { shape: 1, answer: 'First', answeredAt: '2026-11-28T10:00:00.000Z' } })
    assert.deepEqual(await readFile(join(folder, 'd1.answer.json')), before)
    // Not this press's file, so not this press's to remove.
    assert.deepEqual(await names(folder), ['d1.answer.json', 'd1.answer.reused.tmp', 'd1.json'])
  }))

test('the answer goes through its temporary file: when that one cannot be written, no answer file appears', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'd1')
    const outcome = await record(folder, 'd1', 'x', join(folder, 'missing', 'a.tmp'))
    assert.equal(outcome.kind, 'failed')
    assert.deepEqual(await names(folder), ['d1.json'])
  }))

test('a press that fails with an answer file there is lost, whatever the error; with none, it fails and says why', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'given')
    await writeAnswerFile(folder, 'given', 'From elsewhere', '2026-11-28T10:00:00.000Z')
    await writeDecisionFile(folder, 'unanswered')
    // A folder this window can't write to: the press fails with "permission denied", not "exists".
    await chmod(folder, 0o500)
    try {
      assert.deepEqual(await press(read(folder, 'given'), { option: 0 }), {
        kind: 'lost',
        answer: { shape: 1, answer: 'From elsewhere', answeredAt: '2026-11-28T10:00:00.000Z' },
      })
      const failed = await press(read(folder, 'unanswered'), { option: 0 })
      assert.equal(failed.kind, 'failed')
      assert.match((failed as Extract<Outcome, { kind: 'failed' }>).reason, /EACCES/)
    } finally {
      await chmod(folder, 0o700)
    }
    assert.deepEqual(await names(folder), ['given.answer.json', 'given.json', 'unanswered.json'])
  }))

test('every press takes a new temporary name, `<id>.answer.<random>.tmp`, never read as a decision', () => {
  const temps = Array.from({ length: 1000 }, () => tempPath('/decisions', 'd1'))
  assert.equal(new Set(temps).size, temps.length)
  for (const temp of temps) {
    assert.match(temp, /^\/decisions\/d1\.answer\.[0-9a-f]{16}\.tmp$/)
    assert.equal(DECISION_NAME.test(basename(temp)), false)
  }
})
