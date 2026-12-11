import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DecisionEntry } from '../../../../plugins/captain-log/types'
import { readOpen } from '../core/folder'
import { lanesOf, ordered, waiting } from '../core/order'
import { decisionFile, withFolder, writeAnswerFile, writeDecisionFile } from './support'

const entry = (id: string, lane: string, project: string, answered = false): DecisionEntry => ({
  ...decisionFile(id, { lane, project }),
  folder: '/decisions/my-app',
  answer: answered ? { shape: 1, answer: 'Ship it', answeredAt: '2026-11-28T12:00:00.000Z' } : null,
})

test("this window's project comes first, then the rest, each group oldest first", () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'other-old', { project: '/projects/other', raisedAt: '2026-11-28T06:00:00.000Z' })
    await writeDecisionFile(folder, 'here-late', { project: '/projects/here', raisedAt: '2026-11-28T11:00:00.000Z' })
    await writeDecisionFile(folder, 'other-late', { project: '/projects/other', raisedAt: '2026-11-28T10:00:00.000Z' })
    await writeDecisionFile(folder, 'third', { project: '/projects/third', raisedAt: '2026-11-28T08:00:00.000Z' })
    await writeDecisionFile(folder, 'here-old', { project: '/projects/here', raisedAt: '2026-11-28T07:00:00.000Z' })
    const entries = await readOpen([folder])
    assert.deepEqual(
      ordered(entries, '/projects/here').map(e => e.id),
      ['here-old', 'here-late', 'other-old', 'third', 'other-late'],
    )
    // A window with no folder open, or one no decision names, keeps the read's order.
    assert.deepEqual(
      ordered(entries, undefined).map(e => e.id),
      ['other-old', 'here-old', 'third', 'other-late', 'here-late'],
    )
  }))

test('waiting counts only decisions with no answer yet, an answered one staying listed', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'asked', { raisedAt: '2026-11-28T06:00:00.000Z' })
    await writeDecisionFile(folder, 'answered', { raisedAt: '2026-11-28T07:00:00.000Z' })
    await writeAnswerFile(folder, 'answered', 'Ship it', '2026-11-28T08:00:00.000Z')
    await writeDecisionFile(folder, 'delivered', { raisedAt: '2026-11-28T08:00:00.000Z', status: 'delivered' })
    await writeAnswerFile(folder, 'delivered', 'Hold it', '2026-11-28T09:00:00.000Z')
    const entries = await readOpen([folder])
    assert.deepEqual(entries.map(e => e.id), ['asked', 'answered', 'delivered'])
    assert.deepEqual(waiting(entries).map(e => e.id), ['asked'])
  }))

test('the lanes asking: each once, in order of first appearance, comma-separated', () => {
  const entries = [
    entry('a', 'infra', '/p'),
    entry('b', 'backend', '/p'),
    entry('c', 'infra', '/q'),
    entry('d', 'oracle', '/q', true),
    entry('e', 'doc-keeper', '/p'),
  ]
  assert.equal(lanesOf(entries), 'infra, backend, oracle, doc-keeper')
  assert.equal(lanesOf(waiting(entries)), 'infra, backend, doc-keeper')
  assert.equal(lanesOf([]), '')
})
