import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import * as ts from 'typescript'
import type { AnswerFile, DecisionEntry, DecisionFile } from '../../../../plugins/captain-log/types'
import { clearClosed, readClosed, readOpen, writeScope } from '../core/folder'
import {
  HISTORY_PAGE,
  HISTORY_WORDS,
  NO_HISTORY,
  alone,
  clearPrompt,
  historyMessageFrom,
  historyOf,
  historyState,
  pageWithin,
  readHistoryIn,
  toClear,
  turnedPage,
  type HistoryCard,
  type Listed,
} from '../core/history'
import { placeOf, samePlace } from '../core/view'
import { decisionFile, OPTIONS, withFolder, writeAnswerFile, writeDecisionFile } from './support'

/** The plugin's pane and this extension's history, read as text: the extension imports nothing of the plugin's code. */
const PANE = resolve(__dirname, '../../../../plugins/captain-log/hooks/pane.tsx')
const HISTORY = resolve(__dirname, '../../src/core/history.ts')

/** An ISO time for a moment in this machine's time, so its date reads the same in any time zone. */
const at = (month: number, day: number, hours: number, minutes: number) =>
  new Date(2026, month, day, hours, minutes).toISOString()

/** A closed decision as a read of the folder found it, with `fields` over the defaults and its answer or none. */
function closed(id: string, fields: Partial<DecisionFile> = {}, answer: AnswerFile | null = null): DecisionEntry {
  return { ...decisionFile(id, { status: 'closed', ...fields }), folder: '/decisions/my-app', answer }
}

/** A history of `total` closed decisions, newest first as `readClosed` leaves them: `h1` the newest. */
const historyOfSize = (total: number) => Array.from({ length: total }, (_, i) => closed(`h${i + 1}`))

const ids = (cards: HistoryCard[]) => cards.map(c => c.id)

/** `entries` as a history read on All projects found them, in a window whose project's folder is `/main/here`. */
const onAll = (entries: DecisionEntry[]): Listed => ({ place: { own: '/main/here', scope: 'all' }, entries })

test("the history keeps readClosed's order, newest first: by closing, else answering, else raising", () =>
  withFolder(async folder => {
    // Answered first and closed last: only its closing puts it first.
    await writeDecisionFile(folder, 'closed-last', {
      status: 'closed',
      raisedAt: '2026-11-28T01:00:00.000Z',
      closedAt: '2026-11-28T09:00:00.000Z',
    })
    await writeAnswerFile(folder, 'closed-last', 'Ship it', '2026-11-28T02:00:00.000Z')
    // Closed before `closedAt` was recorded: by its answer, then by when it was raised.
    await writeDecisionFile(folder, 'answered', { status: 'closed', raisedAt: '2026-11-28T03:00:00.000Z' })
    await writeAnswerFile(folder, 'answered', 'Ask again', '2026-11-28T05:00:00.000Z')
    await writeDecisionFile(folder, 'unanswered', { status: 'closed', raisedAt: '2026-11-28T06:00:00.000Z' })
    // Raised before `unanswered` and answered after it: only its answer puts it above.
    await writeDecisionFile(folder, 'answered-late', { status: 'closed', raisedAt: '2026-11-28T02:00:00.000Z' })
    await writeAnswerFile(folder, 'answered-late', 'Ask again', '2026-11-28T07:00:00.000Z')
    // What waits, or was answered and not yet closed, is not history.
    await writeDecisionFile(folder, 'waiting', { raisedAt: '2026-11-28T10:00:00.000Z' })
    await writeDecisionFile(folder, 'delivered', { status: 'delivered', raisedAt: '2026-11-28T11:00:00.000Z' })

    const model = historyOf(await readClosed([folder]), 1, 'all')
    assert.deepEqual(ids(model.cards), ['closed-last', 'answered-late', 'unanswered', 'answered'])
    assert.deepEqual(
      model.cards.map(c => c.outcome),
      ['You answered: “Ship it”', 'You answered: “Ask again”', 'Closed without an answer', 'You answered: “Ask again”'],
    )
  }))

test('a later page keeps the order too, each page the next 25 older', () =>
  withFolder(async folder => {
    // Written oldest first, so the folder's own order is never the history's.
    for (let n = 30; n >= 1; n--) {
      await writeDecisionFile(folder, `d${n}`, { status: 'closed', closedAt: at(10, 1, 0, 60 - n) })
    }
    const all = await readClosed([folder])
    assert.deepEqual(ids(historyOf(all, 1, 'all').cards), Array.from({ length: 25 }, (_, i) => `d${i + 1}`))
    assert.deepEqual(ids(historyOf(all, 2, 'all').cards), ['d26', 'd27', 'd28', 'd29', 'd30'])
  }))

test('the caption on the first page, the second, and the last, partial one', () => {
  const all = historyOfSize(214)
  const first = historyOf(all, 1, 'all')
  assert.equal(first.page, 1)
  assert.deepEqual(ids(first.cards), Array.from({ length: 25 }, (_, i) => `h${i + 1}`))
  assert.equal(first.footer?.caption, '1–25 of 214')

  const second = historyOf(all, 2, 'all')
  assert.equal(second.page, 2)
  assert.equal(second.cards.length, 25)
  assert.equal(second.cards[0].id, 'h26')
  assert.equal(second.footer?.caption, '26–50 of 214')

  const last = historyOf(all, 9, 'all')
  assert.equal(last.page, 9)
  assert.deepEqual(ids(last.cards), Array.from({ length: 14 }, (_, i) => `h${201 + i}`))
  assert.equal(last.footer?.caption, '201–214 of 214')

  // A last page of one card, and a last page that is full.
  assert.equal(historyOf(historyOfSize(26), 2, 'all').footer?.caption, '26–26 of 26')
  assert.equal(historyOf(historyOfSize(50), 2, 'all').footer?.caption, '26–50 of 50')
})

test('Newer shows past the first page and Older before the last; a history of one page has neither, nor a caption', () => {
  const all = historyOfSize(214)
  const turns = (page: number) => {
    const { footer } = historyOf(all, page, 'all')
    return footer === null ? null : { hasNewer: footer.hasNewer, hasOlder: footer.hasOlder }
  }
  assert.deepEqual(turns(1), { hasNewer: false, hasOlder: true })
  assert.deepEqual(turns(2), { hasNewer: true, hasOlder: true })
  assert.deepEqual(turns(8), { hasNewer: true, hasOlder: true })
  assert.deepEqual(turns(9), { hasNewer: true, hasOlder: false })

  // Exactly one full page, and the first card past it.
  assert.equal(historyOf(historyOfSize(HISTORY_PAGE), 1, 'all').footer, null)
  assert.equal(historyOf(historyOfSize(1), 1, 'all').footer, null)
  assert.deepEqual(historyOf(historyOfSize(26), 1, 'all').footer, { caption: '1–25 of 26', hasNewer: false, hasOlder: true })
  assert.deepEqual(historyOf(historyOfSize(26), 2, 'all').footer, { caption: '26–26 of 26', hasNewer: true, hasOlder: false })
  assert.deepEqual(historyOf(historyOfSize(50), 2, 'all').footer, { caption: '26–50 of 50', hasNewer: true, hasOlder: false })
})

test('a page outside the history is kept within it, as the pane turns its pages', async () => {
  const all = historyOfSize(214)
  for (const [wanted, page] of [[0, 1], [-3, 1], [1, 1], [9, 9], [10, 9], [99, 9]]) {
    const model = historyOf(all, wanted, 'all')
    assert.equal(model.page, page, `page ${wanted}`)
    assert.equal(model.cards[0].id, `h${(page - 1) * HISTORY_PAGE + 1}`, `page ${wanted}'s first card`)
  }
  assert.equal(historyOf([], 3, 'all').page, 1)
  assert.equal(historyOf(historyOfSize(25), 2, 'all').page, 1)

  // Older is the next older page, Newer the one before; neither leaves the history, as a second press before the
  // redraw would.
  assert.equal(turnedPage(1, 'older', 214), 2)
  assert.equal(turnedPage(2, 'newer', 214), 1)
  assert.equal(turnedPage(1, 'newer', 214), 1)
  assert.equal(turnedPage(9, 'older', 214), 9)
  assert.equal(turnedPage(1, 'older', 0), 1)

  // The pane's own `pageWithin`, taken from its source and run, against this one.
  const pane = await readFile(PANE, 'utf8')
  const size = /^const HISTORY_PAGE = \d+$/m.exec(pane)?.[0]
  const fn = /^function pageWithin\(wanted: number, total: number\): number \{\n[\s\S]*?\n\}$/m.exec(pane)?.[0]
  assert.ok(size !== undefined && fn !== undefined, "pane.tsx's `pageWithin` or `HISTORY_PAGE` moved")
  const js = ts.transpileModule(`${size}\n${fn}\npageWithin`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })
  const paneWithin = runInNewContext(js.outputText) as (wanted: number, total: number) => number
  for (const total of [0, 1, 24, 25, 26, 49, 50, 51, 214]) {
    for (const wanted of [-1, 0, 1, 2, 3, 8, 9, 10, 99]) {
      assert.equal(pageWithin(wanted, total), paneWithin(wanted, total), `page ${wanted} of ${total}`)
    }
  }
})

test("each card's words, exactly: answered, closed without an answer, and answered with nothing left unpicked", () => {
  const answered = closed(
    'one-list',
    {
      project: '/Users/someone/dev/My.App',
      raisedAt: at(10, 27, 14, 10),
      question: 'One list for all projects, or one per project?',
      options: [
        { label: 'One list, all projects', changes: 'Every project in one list.' },
        { label: 'One list per project', changes: 'A list each.' },
      ],
      recommended: 'One list, all projects',
    },
    { shape: 1, answer: 'One list, all projects', answeredAt: at(10, 27, 14, 31) },
  )
  const unanswered = closed('rotate-keys', {
    lane: 'infra',
    project: '/Users/someone/dev/My.App',
    raisedAt: at(10, 26, 9, 12),
    question: 'Rotate the staging keys tonight?',
    options: [
      { label: 'Rotate tonight', changes: 'Keys change at midnight.' },
      { label: 'Wait for the weekend', changes: 'Keys change on Saturday.' },
    ],
    recommended: 'Rotate tonight',
  })
  const single = closed(
    'title',
    {
      lane: 'frontend',
      project: '/Users/someone/dev/other-app/',
      raisedAt: at(10, 28, 18, 2),
      question: 'What should the pane’s title be?',
      options: [{ label: "Captain's Log", changes: 'The pane is titled so.' }],
      recommended: "Captain's Log",
    },
    { shape: 1, answer: "Captain's Log", answeredAt: at(10, 28, 18, 5) },
  )
  assert.deepEqual(historyOf([answered, unanswered, single], 1, 'all').cards, [
    {
      id: 'one-list',
      lane: 'backend',
      place: 'My.App · Nov 27, 14:10',
      question: 'One list for all projects, or one per project?',
      isAnswered: true,
      outcome: 'You answered: “One list, all projects”',
      detail: 'Nov 27, 14:31 · Not picked: One list per project',
    },
    {
      id: 'rotate-keys',
      lane: 'infra',
      place: 'My.App · Nov 26, 09:12',
      question: 'Rotate the staging keys tonight?',
      isAnswered: false,
      outcome: 'Closed without an answer',
      detail: 'Not picked: Rotate tonight, Wait for the weekend',
    },
    {
      id: 'title',
      lane: 'frontend',
      place: 'other-app · Nov 28, 18:02',
      question: 'What should the pane’s title be?',
      isAnswered: true,
      outcome: 'You answered: “Captain\'s Log”',
      detail: 'Nov 28, 18:05',
    },
  ])

  // A decision's words come out as written, markup included: the page draws them as text.
  const marked = closed('marked', { question: 'Ship <the> "widget" & co?\nSay which.' }, {
    shape: 1,
    answer: '<script>alert("x")</script>',
    answeredAt: at(10, 30, 17, 20),
  })
  const [card] = historyOf([marked], 1, 'all').cards
  assert.equal(card.question, 'Ship <the> "widget" & co?\nSay which.')
  assert.equal(card.outcome, 'You answered: “<script>alert("x")</script>”')
  assert.equal(card.detail, `Nov 30, 17:20 · Not picked: Ship it, ${OPTIONS[1].label}, Ask again`)
})

test('"Not picked" compares trimmed text: an option\'s words pick it, and a typed answer that is no option picks none', () => {
  // OPTIONS: "Ship it", "  Hold <it> & “wait” " (spaces either end), "Ask again".
  const detail = (answer: string) =>
    historyOf([closed('d1', {}, { shape: 1, answer, answeredAt: at(10, 30, 9, 0) })], 1, 'all').cards[0].detail
  assert.equal(detail('Ship it'), `Nov 30, 09:00 · Not picked: ${OPTIONS[1].label}, Ask again`)
  assert.equal(detail('   Ship it\t'), `Nov 30, 09:00 · Not picked: ${OPTIONS[1].label}, Ask again`)
  // The label's spaces are its own; trimmed, it is the typed words.
  assert.equal(detail('Hold <it> & “wait”'), 'Nov 30, 09:00 · Not picked: Ship it, Ask again')
  // Typed words that are no option's, and an option's in other letters: every option is not picked, labels as written.
  const all = `Nov 30, 09:00 · Not picked: Ship it, ${OPTIONS[1].label}, Ask again`
  assert.equal(detail('Ship it, but on Monday'), all)
  assert.equal(detail('ship it'), all)
  // Closed without an answer: every option, with no date.
  assert.equal(historyOf([closed('d2')], 1, 'all').cards[0].detail, `Not picked: Ship it, ${OPTIONS[1].label}, Ask again`)
  // A waiting card puts the recommended option first; "Not picked" keeps the file's order.
  assert.equal(
    historyOf([closed('d3', { recommended: 'Ask again' })], 1, 'all').cards[0].detail,
    `Not picked: Ship it, ${OPTIONS[1].label}, Ask again`,
  )
  const pickedFirst = closed('d4', { recommended: 'Ask again' }, { shape: 1, answer: 'Ship it', answeredAt: at(10, 30, 9, 0) })
  assert.equal(historyOf([pickedFirst], 1, 'all').cards[0].detail, `Nov 30, 09:00 · Not picked: ${OPTIONS[1].label}, Ask again`)
})

test('shown again, the view opens on the newest page, drawing nothing till its read applies', () => {
  const state = historyState()
  state.shown()
  assert.equal(state.model(), null, 'nothing drawn before the first read applies')
  assert.ok(state.applied(onAll(historyOfSize(214)), state.reading() as number))
  state.turn('older')
  state.turn('older')
  assert.equal(state.model()?.page, 3)

  state.hidden()
  assert.equal(state.model(), null)
  state.shown()
  assert.equal(state.model(), null, 'nothing drawn till a read applies')
  assert.ok(state.applied(onAll(historyOfSize(214)), state.reading() as number))
  assert.equal(state.model()?.page, 1)
  assert.equal(state.model()?.footer?.caption, '1–25 of 214')
})

test('a read that lands after the view hid is dropped, and so is one a newer read overtook', () => {
  const state = historyState()
  assert.equal(state.reading(), null, 'nothing reads before the view shows')
  state.shown()
  const before = state.reading() as number
  state.hidden()
  assert.equal(state.applied(onAll(historyOfSize(3)), before), false)
  assert.equal(state.model(), null)
  assert.equal(state.reading(), null, 'nothing reads while the view is hidden')

  // Shown again: the read begun before the hide still never applies; one begun since does.
  state.shown()
  const since = state.reading() as number
  assert.equal(state.applied(onAll(historyOfSize(3)), before), false)
  assert.equal(state.model(), null)
  assert.ok(state.applied(onAll(historyOfSize(30)), since))
  assert.equal(state.model()?.footer?.caption, '1–25 of 30')

  // Two reads: the one that started first and finished last is dropped.
  const first = state.reading() as number
  const second = state.reading() as number
  assert.ok(state.applied(onAll(historyOfSize(31)), second))
  assert.equal(state.applied(onAll(historyOfSize(29)), first), false)
  assert.equal(state.model()?.footer?.caption, '1–25 of 31')
})

test('a page turned stays through later reads, kept within the history should it shrink', () => {
  const state = historyState()
  state.shown()
  // A turn before any read has nothing to turn through.
  state.turn('older')
  assert.ok(state.applied(onAll(historyOfSize(214)), state.reading() as number))
  assert.equal(state.model()?.page, 1)

  state.turn('older')
  state.turn('older')
  assert.ok(state.applied(onAll(historyOfSize(215)), state.reading() as number))
  assert.equal(state.model()?.page, 3)
  assert.equal(state.model()?.footer?.caption, '51–75 of 215')

  // Shrunk to two pages: the last of them, and Newer from there is the first.
  assert.ok(state.applied(onAll(historyOfSize(30)), state.reading() as number))
  assert.equal(state.model()?.page, 2)
  assert.equal(state.model()?.footer?.caption, '26–30 of 30')
  state.turn('newer')
  assert.equal(state.model()?.page, 1)

  // Another folder: the old history goes at once, the view on its first page till the new folder's read applies.
  state.turn('older')
  state.cleared()
  assert.deepEqual(state.model(), historyOf([], 1, 'all'))
})

test('an empty history says so, on its one page, with no caption and no cards', () => {
  assert.deepEqual(historyOf([], 1, 'all'), {
    page: 1,
    empty: 'No closed decisions.',
    cards: [],
    footer: null,
    words: { newer: 'Newer', older: 'Older' },
  })
  assert.equal(historyOf(historyOfSize(1), 1, 'all').empty, null)
})

/** A top-level function of `source`, from its `function` line to its closing brace. */
function functionIn(source: string, name: string): string {
  const found = new RegExp(`^(?:export )?function ${name}\\([\\s\\S]*?\\n\\}$`, 'm').exec(source)?.[0]
  assert.ok(found !== undefined, `no function ${name}`)
  return found
}

test("the history's words and paging are the pane's, each written as the pane's history draws it", async () => {
  const pane = await readFile(PANE, 'utf8')
  const history = await readFile(HISTORY, 'utf8')
  const card = functionIn(pane, 'historyCardTree')
  const tree = functionIn(pane, 'historyTree')
  const drawn: [string, string][] = [
    [card, 'entry.options.filter(o => o.label.trim() !== answer?.answer.trim()).map(o => o.label)'],
    [card, "`Not picked: ${unpicked.join(', ')}`"],
    [card, 'Closed without an answer'],
    [card, '`You answered: “${answer.answer}”`'],
    [card, 'unpicked.length === 0 ? when(answer.answeredAt) : `${when(answer.answeredAt)} · ${notPicked}`'],
    [tree, 'const first = (shownPage - 1) * HISTORY_PAGE'],
    [tree, 'entries.slice(first, first + HISTORY_PAGE)'],
    [tree, 'entries.length > HISTORY_PAGE'],
    [tree, '`${first + 1}–${first + shown.length} of ${entries.length}`'],
    [tree, 'shownPage > 1'],
    [tree, 'first + shown.length < entries.length'],
    [functionIn(pane, 'placeLine'), '`${projectName(entry.project)} · ${when(entry.raisedAt)}`'],
  ]
  for (const [where, words] of drawn) {
    assert.ok(where.includes(words), `the pane no longer draws ${words} there`)
    assert.ok(history.includes(words), `history.ts doesn't have ${words}`)
  }
  // The line when nothing has closed follows the switch, in the pane as here.
  assert.ok(
    tree.includes("shownScope === 'project' ? 'No closed decisions in this project.' : 'No closed decisions.'"),
    "the pane's line when nothing has closed changed",
  )
  assert.deepEqual(NO_HISTORY, { project: 'No closed decisions in this project.', all: 'No closed decisions.' })
  // The buttons: Newer a page back toward the newest, Older a page on, each kept within the history.
  assert.ok(tree.includes('label="Newer" variant="secondary" dimColor onPress={() => turnPage($, -1)}'))
  assert.ok(tree.includes('label="Older" variant="secondary" dimColor onPress={() => turnPage($, 1)}'))
  assert.ok(functionIn(pane, 'turnPage').includes('page = pageWithin(page + by, closed?.entries.length ?? 0)'))
  assert.deepEqual(HISTORY_WORDS, { newer: 'Newer', older: 'Older' })
  assert.match(pane, /^const HISTORY_PAGE = 25$/m)
  assert.equal(HISTORY_PAGE, 25)
})

test('a message from the history page is Older, Newer or ready, its type alone kept', () => {
  assert.deepEqual(historyMessageFrom({ type: 'older' }), { type: 'older' })
  assert.deepEqual(historyMessageFrom({ type: 'newer' }), { type: 'newer' })
  assert.deepEqual(historyMessageFrom({ type: 'ready' }), { type: 'ready' })
  // The page never names a page: the extension keeps which one shows.
  assert.deepEqual(historyMessageFrom({ type: 'older', page: 9 }), { type: 'older' })

  for (const raw of [
    null,
    undefined,
    'older',
    1,
    [],
    ['older'],
    {},
    { type: 'Older' },
    { type: 'older ' },
    { type: ['older'] },
    { type: { toString: () => 'older' } },
    { type: 'option', id: 'd1', index: 0 },
    { type: 'typed', id: 'd1', text: 'Ship it' },
    { type: 'reveal', id: 'd1' },
    { type: 'model' },
    { page: 2 },
  ]) {
    assert.equal(historyMessageFrom(raw), null, `message ${JSON.stringify(raw)}`)
  }
})

/** This window's project root: its folder in the main folder is `here`. */
const HERE = '/projects/here'

/** Two projects' folders in the main folder `main`: `here`, this window's (its root is HERE), and `other`. */
async function twoProjects(main: string): Promise<{ here: string; other: string }> {
  const here = join(main, 'here')
  const other = join(main, 'other')
  await mkdir(here)
  await mkdir(other)
  return { here, other }
}

const idsIn = (listed: Listed | null) => listed?.entries.map(e => e.id)

test("the history follows the switch: This project lists its folder's closed decisions, All projects every project's", () =>
  withFolder(async main => {
    const { here, other } = await twoProjects(main)
    await writeDecisionFile(here, 'here-closed', { status: 'closed', closedAt: '2026-12-03T09:00:00.000Z' })
    await writeDecisionFile(here, 'here-open', { status: 'open' })
    await writeDecisionFile(other, 'other-closed', { status: 'closed', closedAt: '2026-12-03T10:00:00.000Z' })
    const mine = await readHistoryIn(main, HERE)
    assert.deepEqual(mine.place, { own: here, scope: 'project' })
    assert.deepEqual(idsIn(mine), ['here-closed'])
    await writeScope(here, 'all')
    const all = await readHistoryIn(main, HERE)
    assert.deepEqual(all.place, { own: here, scope: 'all' })
    assert.deepEqual(idsIn(all), ['other-closed', 'here-closed'])
    // A window with no folder open shows All projects.
    assert.deepEqual(idsIn(await readHistoryIn(main, undefined)), ['other-closed', 'here-closed'])
  }))

test('a clear removes exactly what the history listed as its confirm opened, within the switch, and nothing waiting', () =>
  withFolder(async main => {
    const { here, other } = await twoProjects(main)
    await writeDecisionFile(here, 'shut-1', { status: 'closed', closedAt: '2026-12-03T09:00:00.000Z' })
    await writeAnswerFile(here, 'shut-1', 'Ship it', '2026-12-03T08:00:00.000Z')
    await writeDecisionFile(here, 'shut-2', { status: 'closed', closedAt: '2026-12-03T09:30:00.000Z' })
    await writeDecisionFile(here, 'waits', { status: 'open' })
    await writeDecisionFile(here, 'delivered', { status: 'delivered' })
    await writeAnswerFile(here, 'delivered', 'Ship it', '2026-12-03T08:00:00.000Z')
    await writeDecisionFile(other, 'elsewhere', { status: 'closed', closedAt: '2026-12-03T09:00:00.000Z' })

    const state = historyState()
    state.shown()
    assert.equal(state.listed(), null, 'nothing listed before a read applies')
    assert.ok(state.applied(await readHistoryIn(main, HERE), state.reading() as number))
    // The confirm opens: its count and its ids are fixed now.
    const listed = state.listed() as Listed
    assert.equal(clearPrompt(listed.entries.length).message, 'Delete 2 closed decisions?')

    // A decision closes while the confirm is open, and a read shows it: the clear still takes only the two it named.
    await writeDecisionFile(here, 'shut-late', { status: 'closed', closedAt: '2026-12-03T11:00:00.000Z' })
    assert.ok(state.applied(await readHistoryIn(main, HERE), state.reading() as number))
    assert.equal(state.listed()?.entries.length, 3)
    assert.deepEqual(idsIn(listed), ['shut-2', 'shut-1'])

    await clearClosed(toClear(listed, await placeOf(main, HERE)))
    assert.deepEqual(idsIn(await readHistoryIn(main, HERE)), ['shut-late'])
    assert.deepEqual((await readOpen([here])).map(e => e.id).sort(), ['delivered', 'waits'])
    assert.deepEqual((await readClosed([other])).map(e => e.id), ['elsewhere'], "another project's history stays")
  }))

test('a flip of the switch while the confirm is open: the clear deletes nothing, and the history reads the new list', () =>
  withFolder(async main => {
    const { here, other } = await twoProjects(main)
    await writeDecisionFile(here, 'here-shut', { status: 'closed', closedAt: '2026-12-03T09:00:00.000Z' })
    await writeDecisionFile(other, 'other-shut', { status: 'closed', closedAt: '2026-12-03T10:00:00.000Z' })
    await writeScope(here, 'all')
    // The confirm opens on All projects, counting both.
    const listed = await readHistoryIn(main, HERE)
    assert.equal(clearPrompt(listed.entries.length).message, 'Delete 2 closed decisions?')
    // The plugin's pane flips this project to This project before Delete is pressed.
    await writeScope(here, 'project')
    const now = await placeOf(main, HERE)
    assert.ok(!samePlace(listed.place, now), 'the read sees the switch has moved, so the history reads again')
    await clearClosed(toClear(listed, now))
    // Nothing deleted: this project's history is listed again for its own clear, and the other project's stays.
    const again = await readHistoryIn(main, HERE)
    assert.deepEqual(again.place, { own: here, scope: 'project' })
    assert.deepEqual(idsIn(again), ['here-shut'])
    assert.deepEqual((await readClosed([other])).map(e => e.id), ['other-shut'])

    // The other way, This project to All, deletes nothing either.
    await writeScope(here, 'all')
    assert.deepEqual(toClear(again, await placeOf(main, HERE)), [])
    // Unmoved, the clear takes exactly what it counted.
    assert.deepEqual(toClear(listed, listed.place).map(e => e.id), ['other-shut', 'here-shut'])
  }))

test('after a clear the history shows empty at once on its first page, and a read begun before it never applies', () => {
  const state = historyState()
  state.shown()
  assert.ok(state.applied(onAll(historyOfSize(214)), state.reading() as number))
  state.turn('older')
  state.turn('older')
  assert.equal(state.model()?.page, 3)
  const before = state.reading() as number
  state.cleared()
  assert.deepEqual(state.model(), historyOf([], 1, 'all'))
  assert.equal(state.model()?.empty, 'No closed decisions.')
  assert.deepEqual(state.listed()?.entries, [])
  assert.equal(state.applied(onAll(historyOfSize(214)), before), false)
  assert.deepEqual(state.listed()?.entries, [])
  // The read after the clear applies on the first page, though the history is as long as before.
  assert.ok(state.applied(onAll(historyOfSize(214)), state.reading() as number))
  assert.equal(state.model()?.page, 1)
  assert.equal(state.model()?.footer?.caption, '1–25 of 214')
  // Hidden, the history lists nothing, so Clear history has nothing to take.
  state.hidden()
  assert.equal(state.listed(), null)
})

test("the history's line when nothing has closed follows the switch it was read under", () => {
  const state = historyState()
  state.shown()
  assert.ok(state.applied({ place: { own: '/main/here', scope: 'project' }, entries: [] }, state.reading() as number))
  assert.equal(state.model()?.empty, 'No closed decisions in this project.')
  assert.ok(state.applied(onAll([]), state.reading() as number))
  assert.equal(state.model()?.empty, 'No closed decisions.')
  assert.equal(historyOf([], 1, 'project').empty, 'No closed decisions in this project.')
  assert.equal(historyOf(historyOfSize(1), 1, 'project').empty, null)
})

test('a second press while a clear runs does nothing: one confirm at a time', async () => {
  /** The confirms open, each answered by calling it. */
  const confirms: (() => void)[] = []
  const clear = alone(() => new Promise<void>(r => confirms.push(r)))
  /** Lets every press under way reach its confirm. */
  const settle = () => new Promise(r => setImmediate(r))
  // A double click: both presses land before the first confirm is answered.
  const first = clear()
  const second = clear()
  await settle()
  const opened = confirms.length
  for (const answer of confirms.splice(0)) answer()
  await Promise.all([first, second])
  assert.equal(opened, 1, 'a double click opens one confirm')
  // Once it ends, the next press opens one again.
  const third = clear()
  await settle()
  assert.equal(confirms.length, 1)
  for (const answer of confirms.splice(0)) answer()
  await third
})

test("the clear's confirm, exactly as the board draws VS Code's warning", () => {
  assert.deepEqual(clearPrompt(12), {
    message: 'Delete 12 closed decisions?',
    detail: 'This can’t be undone.',
    button: 'Delete',
  })
  assert.equal(clearPrompt(1).message, 'Delete 1 closed decision?')
})
