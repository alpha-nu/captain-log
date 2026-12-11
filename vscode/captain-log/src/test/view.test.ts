import assert from 'node:assert/strict'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import type { DecisionEntry } from '../../../../plugins/captain-log/types'
import { cardsOf, forget } from '../core/cards'
import { readOpen, writeScope } from '../core/folder'
import type { Outcome } from '../core/press'
import { lanesOf, ordered } from '../core/order'
import { badgeOf, descriptionOf, newest, placeOf, readWaiting, rowsOf, viewOf, type Found } from '../core/view'
import { decisionFile, withFolder, writeAnswerFile, writeDecisionFile } from './support'

const HERE = '/projects/here'
const OTHER = '/projects/other'

/** `entries` as a read on All projects found them, in a window whose project's folder is `/main/here`. */
const onAll = (entries: DecisionEntry[]): Found => ({
  place: { own: '/main/here', scope: 'all' },
  entries,
  everywhere: entries,
  elsewhere: 0,
  skipped: [],
})

/** Two projects' folders in the main folder `main`: `here`, this window's (its root is HERE), and `other`. */
async function twoProjects(main: string): Promise<{ here: string; other: string }> {
  const here = join(main, 'here')
  const other = join(main, 'other')
  await mkdir(here)
  await mkdir(other)
  return { here, other }
}

const idsOf = (found: Found) => found.entries.map(e => e.id)

/** The plugin's pane and this extension's view, read as text: the extension imports nothing of the plugin's code. */
const PANE = resolve(__dirname, '../../../../plugins/captain-log/hooks/pane.tsx')
const VIEW = resolve(__dirname, '../../src/core/view.ts')

/** The status line's template, as pane.tsx's `countLine` writes it. */
const COUNT_LINE = "`${open.length} ${open.length === 1 ? 'decision' : 'decisions'} waiting · ${lanesOf(open)}`"

test('the badge counts only decisions with no answer, an answered one staying listed', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'asked', { lane: 'backend', raisedAt: '2026-11-28T06:00:00.000Z' })
    await writeDecisionFile(folder, 'answered', { lane: 'infra', raisedAt: '2026-11-28T07:00:00.000Z' })
    await writeAnswerFile(folder, 'answered', 'Ship it', '2026-11-28T08:00:00.000Z')
    await writeDecisionFile(folder, 'also-asked', { lane: 'oracle', raisedAt: '2026-11-28T08:00:00.000Z' })
    const entries = await readOpen([folder])
    assert.equal(entries.length, 3)
    assert.deepEqual(badgeOf(entries), { value: 2, tooltip: '2 decisions waiting · backend, oracle' })
  }))

test("the tooltip is the status line's words, the lanes in the read's order, not the list's", () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'one', { lane: 'backend', project: OTHER, raisedAt: '2026-11-28T09:00:00.000Z' })
    assert.deepEqual(badgeOf(await readOpen([folder])), { value: 1, tooltip: '1 decision waiting · backend' })

    await writeDecisionFile(folder, 'two', { lane: 'infra', project: HERE, raisedAt: '2026-11-28T10:00:00.000Z' })
    const entries = await readOpen([folder])
    // The list puts this window's project, and with it infra, first; the tooltip still reads as the read has it.
    assert.equal(lanesOf(ordered(entries, HERE)), 'infra, backend')
    const several = { value: 2, tooltip: '2 decisions waiting · backend, infra' }
    assert.deepEqual(badgeOf(entries), several)
    assert.deepEqual(viewOf(onAll(entries), HERE).badge, several)
  }))

test('with nothing waiting there is no badge and no row', () =>
  withFolder(async folder => {
    assert.equal(badgeOf(await readOpen([folder])), undefined)
    await writeDecisionFile(folder, 'answered', { project: HERE })
    await writeAnswerFile(folder, 'answered', 'Ship it', '2026-11-28T10:00:00.000Z')
    const entries = await readOpen([folder])
    assert.equal(entries.length, 1)
    assert.deepEqual(viewOf(onAll(entries), HERE), { badge: undefined, rows: [], description: undefined, toggle: 'all' })
  }))

test("the rows are the list's order, this project's first, with the answered ones left out", () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'other-old', { lane: 'infra', project: OTHER, raisedAt: '2026-11-28T06:00:00.000Z' })
    await writeDecisionFile(folder, 'here-answered', { project: HERE, raisedAt: '2026-11-28T07:00:00.000Z' })
    await writeAnswerFile(folder, 'here-answered', 'Ship it', '2026-11-28T08:00:00.000Z')
    await writeDecisionFile(folder, 'here-late', { lane: 'oracle', project: HERE, raisedAt: '2026-11-28T11:00:00.000Z' })
    await writeDecisionFile(folder, 'other-late', { lane: 'backend', project: OTHER, raisedAt: '2026-11-28T10:00:00.000Z' })
    const entries = await readOpen([folder])
    assert.deepEqual(rowsOf(entries, HERE), [
      { id: 'here-late', label: 'oracle', description: 'here-late?', tooltip: 'here-late?' },
      { id: 'other-old', label: 'infra', description: 'other-old?', tooltip: 'other-old?' },
      { id: 'other-late', label: 'backend', description: 'other-late?', tooltip: 'other-late?' },
    ])
    assert.deepEqual(viewOf(onAll(entries), HERE).rows, rowsOf(entries, HERE))
  }))

test("a question's line breaks read as spaces in its row, and its tooltip keeps the whole question", () => {
  const question = 'Ship the widget today?\n\nThe embed changes for every host.\r\n  Say which.'
  const entry: DecisionEntry = { ...decisionFile('d1', { question }), folder: '/decisions/my-app', answer: null }
  assert.deepEqual(rowsOf([entry], undefined), [
    {
      id: 'd1',
      label: 'backend',
      description: 'Ship the widget today? The embed changes for every host. Say which.',
      tooltip: question,
    },
  ])
})

test("the badge's tooltip is written as the plugin's status line is, in pane.tsx and in view.ts alike", async () => {
  assert.ok((await readFile(PANE, 'utf8')).includes(COUNT_LINE), 'pane.tsx no longer writes the status line this way')
  assert.ok((await readFile(VIEW, 'utf8')).includes(COUNT_LINE), "view.ts's tooltip differs from the status line")
})

test('a read that started first and finished last is refused, and the newer one applies', async () => {
  const reads = newest()
  const applied: string[] = []
  const read = async (name: string, done: Promise<void>) => {
    const ticket = reads.start()
    await done
    if (reads.isCurrent(ticket)) applied.push(name)
  }
  let finishA = () => {}
  let finishB = () => {}
  const a = read('A', new Promise(r => (finishA = r)))
  const b = read('B', new Promise(r => (finishB = r)))
  finishB()
  await b
  finishA()
  await a
  assert.deepEqual(applied, ['B'])
})

test("This project reads its project's folder alone; All projects reads every project's folder, one made since included", () =>
  withFolder(async main => {
    const { here, other } = await twoProjects(main)
    await writeDecisionFile(here, 'here-asked', { project: HERE, raisedAt: '2026-12-03T09:00:00.000Z' })
    await writeDecisionFile(other, 'other-asked', { project: OTHER, raisedAt: '2026-12-03T08:00:00.000Z' })
    // Another project whose folder has this one's name shares its folder: its decision is listed here too.
    await writeDecisionFile(here, 'twin', { project: '/elsewhere/here', raisedAt: '2026-12-03T09:30:00.000Z' })
    // A decision that records this project but sits in another folder belongs to that folder.
    await writeDecisionFile(other, 'misfiled', { project: HERE, raisedAt: '2026-12-03T08:30:00.000Z' })
    // A stray decision at the main folder's top, the old single-folder layout: no project's, so never read.
    await writeDecisionFile(main, 'stray', { raisedAt: '2026-12-03T07:00:00.000Z' })

    const mine = await readWaiting(main, HERE)
    assert.deepEqual(mine.place, { own: here, scope: 'project' })
    assert.deepEqual(idsOf(mine), ['here-asked', 'twin'])
    assert.equal(mine.entries[0].folder, here, 'an entry carries the folder a press writes its answer into')
    assert.equal(mine.elsewhere, 2)

    await writeScope(here, 'all')
    assert.deepEqual(idsOf(await readWaiting(main, HERE)), ['other-asked', 'misfiled', 'here-asked', 'twin'])

    // A project whose first decision comes after the window opened: its new folder is read with the rest.
    await mkdir(join(main, 'third'))
    await writeDecisionFile(join(main, 'third'), 'third-asked', { project: '/projects/third', raisedAt: '2026-12-03T10:00:00.000Z' })
    const all = await readWaiting(main, HERE)
    assert.deepEqual(idsOf(all), ['other-asked', 'misfiled', 'here-asked', 'twin', 'third-asked'])
    assert.equal(all.elsewhere, 0)
  }))

test("the switch is read afresh on every read, so a flip in the plugin's pane flips the side bar; no file is This project", () =>
  withFolder(async main => {
    const { here } = await twoProjects(main)
    assert.deepEqual(await placeOf(main, HERE), { own: here, scope: 'project' }, 'no .scope.json is This project')
    // Written as the plugin's pane writes it.
    await writeFile(join(here, '.scope.json'), `${JSON.stringify({ shape: 1, scope: 'all' }, null, 2)}\n`)
    assert.equal((await readWaiting(main, HERE)).place.scope, 'all')
    await writeFile(join(here, '.scope.json'), `${JSON.stringify({ shape: 1, scope: 'project' }, null, 2)}\n`)
    assert.equal((await readWaiting(main, HERE)).place.scope, 'project')
    await writeScope(here, 'all')
    await rm(join(here, '.scope.json'))
    assert.equal((await readWaiting(main, HERE)).place.scope, 'project')

    // A project with no decision yet has no folder: it is on This project, and its list is empty.
    const fresh = await readWaiting(main, '/projects/fresh')
    assert.deepEqual(fresh.place, { own: join(main, 'fresh'), scope: 'project' })
    assert.deepEqual(fresh.entries, [])
  }))

test('a window with no folder open has no project: it shows All projects, with no words and no toggle', () =>
  withFolder(async main => {
    const { here, other } = await twoProjects(main)
    await writeDecisionFile(here, 'here-asked', { project: HERE, raisedAt: '2026-12-03T09:00:00.000Z' })
    await writeDecisionFile(other, 'other-asked', { project: OTHER, raisedAt: '2026-12-03T08:00:00.000Z' })
    const found = await readWaiting(main, undefined)
    assert.deepEqual(found.place, { own: undefined, scope: 'all' })
    assert.deepEqual(idsOf(found), ['other-asked', 'here-asked'])
    const shown = viewOf(found, undefined)
    assert.equal(shown.toggle, 'none')
    assert.equal(shown.description, undefined)
    assert.equal(shown.badge?.value, 2)
  }))

test('on This project, the badge, rows and cards count its folder alone, and the words count what waits elsewhere', () =>
  withFolder(async main => {
    const { here, other } = await twoProjects(main)
    await writeDecisionFile(here, 'here-asked', { project: HERE, raisedAt: '2026-12-03T09:00:00.000Z' })
    await writeDecisionFile(here, 'here-answered', { project: HERE, raisedAt: '2026-12-03T09:30:00.000Z' })
    await writeAnswerFile(here, 'here-answered', 'Ship it', '2026-12-03T10:00:00.000Z')
    for (const n of [1, 2, 3]) {
      await writeDecisionFile(other, `other-${n}`, { lane: 'infra', project: OTHER, raisedAt: `2026-12-03T0${n}:00:00.000Z` })
    }
    // Answered, delivered once answered, or closed: none of these waits, so none is counted.
    await writeDecisionFile(other, 'other-answered', { project: OTHER, status: 'delivered' })
    await writeAnswerFile(other, 'other-answered', 'Ship it', '2026-12-03T10:00:00.000Z')
    await writeDecisionFile(other, 'other-closed', { project: OTHER, status: 'closed' })

    const found = await readWaiting(main, HERE)
    assert.equal(found.elsewhere, 3)
    const shown = viewOf(found, HERE)
    assert.deepEqual(shown.badge, { value: 1, tooltip: '1 decision waiting · backend' })
    assert.deepEqual(shown.rows.map(r => r.id), ['here-asked'])
    assert.equal(shown.description, 'This project · 3 more in other projects')
    assert.equal(shown.toggle, 'project')
    const cards = cardsOf(found, HERE, new Map())
    assert.equal(cards.heading.count, 1)
    assert.deepEqual(cards.cards.map(c => c.id), ['here-asked', 'here-answered'])

    await writeAnswerFile(other, 'other-1', 'Ship it', '2026-12-03T10:00:00.000Z')
    assert.equal(viewOf(await readWaiting(main, HERE), HERE).description, 'This project · 2 more in other projects')
    await writeAnswerFile(other, 'other-2', 'Ship it', '2026-12-03T10:00:00.000Z')
    assert.equal(viewOf(await readWaiting(main, HERE), HERE).description, 'This project · 1 more in other projects')
    await writeAnswerFile(other, 'other-3', 'Ship it', '2026-12-03T10:00:00.000Z')
    assert.equal(viewOf(await readWaiting(main, HERE), HERE).description, 'This project')

    // On All projects everything is listed and counted, and the words go.
    await writeDecisionFile(other, 'other-4', { lane: 'infra', project: OTHER, raisedAt: '2026-12-03T04:00:00.000Z' })
    await writeScope(here, 'all')
    const all = viewOf(await readWaiting(main, HERE), HERE)
    assert.deepEqual(all.badge, { value: 2, tooltip: '2 decisions waiting · infra, backend' })
    assert.equal(all.description, undefined)
    assert.equal(all.toggle, 'all')
  }))

test("the WAITING view's words, exactly as the boards draw them", () => {
  assert.equal(descriptionOf('project', 0), 'This project')
  assert.equal(descriptionOf('project', 1), 'This project · 1 more in other projects')
  assert.equal(descriptionOf('project', 3), 'This project · 3 more in other projects')
  assert.equal(descriptionOf('all', 0), undefined)
})

test('a switch that hides a card keeps what was typed into it, and what a press on it found, till it shows again', () =>
  withFolder(async main => {
    const { here, other } = await twoProjects(main)
    await writeDecisionFile(here, 'here-asked', { project: HERE, raisedAt: '2026-12-03T09:00:00.000Z' })
    await writeDecisionFile(other, 'typed-into', { project: OTHER, raisedAt: '2026-12-03T08:00:00.000Z' })
    await writeDecisionFile(other, 'lost-here', { project: OTHER, raisedAt: '2026-12-03T08:30:00.000Z' })
    await writeAnswerFile(other, 'lost-here', 'Ship it', '2026-12-03T08:40:00.000Z')
    await writeDecisionFile(other, 'shut', { project: OTHER, status: 'closed' })
    // On All, a press here on `lost-here` lost to an answer given elsewhere; `shut` was found closed.
    const local = new Map<string, Outcome>([
      ['lost-here', { kind: 'lost', answer: { shape: 1, answer: 'Ship it', answeredAt: '2026-12-03T08:40:00.000Z' } }],
      ['shut', { kind: 'closed-before' }],
    ])

    // This project: the other project's cards are hidden, and still waiting there.
    const mine = await readWaiting(main, HERE)
    forget(local, mine.everywhere)
    assert.ok(local.has('lost-here'), 'a press on a card the switch hides is kept')
    assert.ok(!local.has('shut'), 'a press on a decision no read lists is forgotten')
    const model = cardsOf(mine, HERE, local)
    assert.deepEqual(model.cards.map(c => c.id), ['here-asked'])
    assert.deepEqual(model.waitingIds.sort(), ['here-asked', 'typed-into'], 'the hidden card keeps its typed words')

    // Back on All, the lost press still reads as lost, not as an answer given here.
    await writeScope(here, 'all')
    const all = await readWaiting(main, HERE)
    forget(local, all.everywhere)
    const lost = cardsOf(all, HERE, local).cards.find(c => c.id === 'lost-here')
    assert.equal(lost?.state, 'lost')
    assert.equal(lost?.note, 'Your press here was not sent.')
  }))

test("another project's folder that can't be read is left out of the count and named, never stopping this project's list", () =>
  withFolder(async main => {
    const { here, other } = await twoProjects(main)
    const locked = join(main, 'locked')
    await mkdir(locked)
    await writeDecisionFile(here, 'here-asked', { project: HERE })
    await writeDecisionFile(other, 'other-asked', { project: OTHER })
    await writeDecisionFile(locked, 'locked-asked', { project: '/projects/locked' })
    await chmod(locked, 0o000)
    try {
      const found = await readWaiting(main, HERE)
      assert.deepEqual(idsOf(found), ['here-asked'])
      assert.equal(found.elsewhere, 1)
      assert.deepEqual(found.skipped.map(s => s.folder), [locked])
      assert.match(found.skipped[0].reason, /EACCES/)
      assert.equal(viewOf(found, HERE).description, 'This project · 1 more in other projects')

      // This project's own folder unreadable: the read fails, and the last good read stays shown.
      await chmod(here, 0o000)
      await assert.rejects(readWaiting(main, HERE), { code: 'EACCES' })
    } finally {
      await chmod(locked, 0o755)
      await chmod(here, 0o755)
    }
  }))
