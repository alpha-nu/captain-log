import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import * as ts from 'typescript'
import type { AnswerFile, DecisionEntry, DecisionFile } from '../../../../plugins/captain-log/types'
import { cardsOf, forget, messageFrom, namedId, NOTHING_WAITING, projectName, when, WORDS } from '../core/cards'
import type { Outcome } from '../core/press'
import type { Found } from '../core/view'
import { decisionFile, OPTIONS } from './support'

const HERE = '/projects/here'
const OTHER = '/projects/other'

/** The plugin's pane and this extension's cards, read as text: the extension imports nothing of the plugin's code. */
const PANE = resolve(__dirname, '../../../../plugins/captain-log/hooks/pane.tsx')
const CARDS = resolve(__dirname, '../../src/core/cards.ts')

/** An ISO time for a moment in this machine's time, so its date reads the same in any time zone. */
const at = (month: number, day: number, hours: number, minutes: number) =>
  new Date(2026, month, day, hours, minutes).toISOString()

/** A decision as a read of the folder found it, with `fields` over the defaults and its answer or none. */
function entry(id: string, fields: Partial<DecisionFile> = {}, answer: AnswerFile | null = null): DecisionEntry {
  return { ...decisionFile(id, fields), folder: '/decisions/my-app', answer }
}

const none = new Map<string, Outcome>()

/** `entries` as a read on All projects found them, in a window whose project's folder is `/main/here`. */
const onAll = (entries: DecisionEntry[]): Found => ({
  place: { own: '/main/here', scope: 'all' },
  entries,
  everywhere: entries,
  elsewhere: 0,
  skipped: [],
})

test("the cards are the list's order, this project's first, each group oldest first, answered ones included", () => {
  // In the read's order, oldest first.
  const entries = [
    entry('other-old', { project: OTHER, raisedAt: at(10, 30, 6, 0) }),
    entry('here-answered', { project: HERE, raisedAt: at(10, 30, 7, 0) }, { shape: 1, answer: 'Ship it', answeredAt: at(10, 30, 8, 0) }),
    entry('other-late', { project: OTHER, raisedAt: at(10, 30, 10, 0) }),
    entry('here-late', { project: HERE, raisedAt: at(10, 30, 11, 0) }),
  ]
  assert.deepEqual(
    cardsOf(onAll(entries), HERE, none).cards.map(c => c.id),
    ['here-answered', 'here-late', 'other-old', 'other-late'],
  )
  // A window with no folder open lists them as the read has them.
  assert.deepEqual(
    cardsOf(onAll(entries), undefined, none).cards.map(c => c.id),
    ['other-old', 'here-answered', 'other-late', 'here-late'],
  )
})

test("the heading counts what waits and names its lanes in the read's order, an answered card still listed", () => {
  const entries = [
    entry('a', { lane: 'infra', project: OTHER, raisedAt: at(10, 30, 6, 0) }),
    entry('b', { lane: 'backend', project: HERE, raisedAt: at(10, 30, 7, 0) }, { shape: 1, answer: 'Ship it', answeredAt: at(10, 30, 9, 0) }),
    entry('c', { lane: 'oracle', project: HERE, raisedAt: at(10, 30, 8, 0) }),
    entry('d', { lane: 'doc-keeper', project: OTHER, raisedAt: at(10, 30, 9, 0) }),
    entry('e', { lane: 'infra', project: HERE, raisedAt: at(10, 30, 10, 0) }),
  ]
  const model = cardsOf(onAll(entries), HERE, none)
  // The list puts this project's oracle first; the heading names the lanes as the read has them, once each.
  assert.deepEqual(model.heading, { count: 4, lanes: 'infra, oracle, doc-keeper' })
  assert.equal(model.empty, null)
  assert.equal(model.cards.length, 5)
  assert.equal(model.cards.find(c => c.id === 'b')?.state, 'answered')
})

test('with nothing waiting the heading has no count and no lanes, and says so, answered cards still listed', () => {
  const empty = cardsOf(onAll([]), HERE, none)
  assert.deepEqual(empty.heading, { count: 0, lanes: '' })
  assert.equal(empty.empty, 'Nothing is waiting on you.')
  assert.deepEqual(empty.cards, [])

  const answered = cardsOf(onAll([entry('b', {}, { shape: 1, answer: 'Ship it', answeredAt: at(10, 30, 9, 0) })]), HERE, none)
  assert.deepEqual(answered.heading, { count: 0, lanes: '' })
  assert.equal(answered.empty, 'Nothing is waiting on you.')
  assert.deepEqual(answered.cards.map(c => c.state), ['answered'])
})

test('the line when nothing waits follows the switch: in this project on This project, anywhere on All', () => {
  const thisProject: Found = { ...onAll([]), place: { own: '/main/here', scope: 'project' } }
  assert.equal(cardsOf(thisProject, HERE, none).empty, 'Nothing is waiting on you in this project.')
  assert.equal(cardsOf(onAll([]), HERE, none).empty, 'Nothing is waiting on you.')
  // A window with no folder open shows All projects.
  const noFolder: Found = { ...onAll([]), place: { own: undefined, scope: 'all' } }
  assert.equal(cardsOf(noFolder, undefined, none).empty, 'Nothing is waiting on you.')
  // Something waits elsewhere, but nothing here: still the line, the count elsewhere is the WAITING view's words.
  const elsewhere: Found = { ...thisProject, everywhere: [entry('far', { project: OTHER })], elsewhere: 1 }
  assert.equal(cardsOf(elsewhere, HERE, none).empty, 'Nothing is waiting on you in this project.')
})

test('a refused press names its decision, so its card gets its buttons back; a message naming none gets nothing', () => {
  // A press on a card the switch hid since the page drew it: refused against the list, its id still named.
  const raw = { type: 'option', id: 'hidden-since', index: 0 }
  assert.equal(messageFrom(raw, [entry('shown')]), null)
  assert.equal(namedId(raw), 'hidden-since')
  assert.equal(namedId({ type: 'typed', id: 'hidden-since', text: 'Ship it' }), 'hidden-since')
  for (const unnamed of [null, undefined, 'option', 1, [], {}, { type: 'option', index: 0 }, { id: 7 }, { id: ['d1'] }]) {
    assert.equal(namedId(unnamed), null, `message ${JSON.stringify(unnamed)}`)
  }
})

test("the recommended option comes first, every option keeping its index in the file's options", () => {
  const options = [
    { label: 'Hold it', changes: 'It waits a week.' },
    { label: 'Ship it', changes: 'It goes out today.' },
    { label: 'Ask again', changes: 'Nothing changes yet.' },
  ]
  const entries = [entry('d1', { options, recommended: 'Ship it' })]
  const [card] = cardsOf(onAll(entries), HERE, none).cards
  const message = (index: number) => ({ type: 'option', id: 'd1', index })
  assert.deepEqual(card.options, [
    { label: 'Ship it', changes: 'It goes out today.', fileIndex: 1, isRecommended: true, message: message(1) },
    { label: 'Hold it', changes: 'It waits a week.', fileIndex: 0, isRecommended: false, message: message(0) },
    { label: 'Ask again', changes: 'Nothing changes yet.', fileIndex: 2, isRecommended: false, message: message(2) },
  ])
  // The first button, the recommended one, names its place in the file, and the extension takes it as sent.
  assert.equal(card.options[0].message.index, 1)
  assert.deepEqual(messageFrom(card.options[0].message, entries), message(1))
  for (const option of card.options) assert.deepEqual(messageFrom(option.message, entries), option.message)
})

test('with no recommendation, no option is marked and all keep the file’s order', () => {
  const options = [
    { label: 'Hold it', changes: 'It waits a week.' },
    { label: 'Ship it', changes: 'It goes out today.' },
  ]
  const [card] = cardsOf(onAll([entry('d1', { options, recommended: undefined })]), HERE, none).cards
  assert.deepEqual(
    card.options.map(o => [o.label, o.isRecommended]),
    [['Hold it', false], ['Ship it', false]],
  )
})

test('the words of a decision come out of the model as written, quotes and markup included', () => {
  const options = [
    { label: `Say "yes" & 'go' <b>now</b>`, changes: '<img src=x onerror=alert(1)> “stays” as text' },
    { label: '  Hold <it> & “wait” ', changes: '</script><script>alert(2)</script>' },
  ]
  const question = 'Ship <the> "widget" & co?\nSay which.'
  const [waitingCard] = cardsOf(onAll([entry('d1', { options, question, recommended: options[0].label })]), HERE, none).cards
  assert.equal(waitingCard.question, question)
  assert.deepEqual(
    waitingCard.options.map(o => [o.label, o.changes]),
    options.map(o => [o.label, o.changes]),
  )
  const given: AnswerFile = { shape: 1, answer: '<script>alert("x")</script> & \'more\'', answeredAt: at(10, 30, 17, 20) }
  const [answeredCard] = cardsOf(onAll([entry('d1', { options }, given)]), HERE, none).cards
  assert.equal(answeredCard.said, `You answered: “<script>alert("x")</script> & 'more'” · Nov 30, 17:20`)
})

test("a press's answer stands in until a read has caught up with it", () => {
  const given: AnswerFile = { shape: 1, answer: 'Hold it', answeredAt: at(10, 30, 17, 19) }
  const unread = [entry('d1', { project: '/x/My.App', raisedAt: at(10, 30, 16, 52) })]
  const shown = (pressed: Outcome) => {
    const { options: _, ...rest } = cardsOf(onAll(unread), HERE, new Map([['d1', pressed]])).cards[0]
    return rest
  }
  const asked = {
    id: 'd1',
    lane: 'backend',
    project: 'My.App',
    date: 'Nov 30, 16:52',
    place: 'My.App · Nov 30, 16:52',
    question: 'd1?',
  }
  assert.deepEqual(shown({ kind: 'answered', answer: given }), {
    ...asked,
    state: 'answered',
    said: 'You answered: “Hold it” · Nov 30, 17:19',
    note: 'Answered. It leaves this list once backend closes it.',
  })
  assert.deepEqual(shown({ kind: 'lost', answer: given }), {
    ...asked,
    state: 'lost',
    said: 'Already answered elsewhere: “Hold it” · Nov 30, 17:19',
    note: 'Your press here was not sent.',
  })
  // Once read, the file's answer is the one shown.
  const read: AnswerFile = { shape: 1, answer: 'Ship it', answeredAt: at(10, 30, 17, 25) }
  const [card] = cardsOf(onAll([{ ...unread[0], answer: read }]), HERE, new Map([['d1', { kind: 'answered', answer: given }]])).cards
  assert.equal(card.said, 'You answered: “Ship it” · Nov 30, 17:25')
})

test("each state's words, exactly", () => {
  const raised = at(10, 30, 16, 52)
  const given: AnswerFile = { shape: 1, answer: 'Staging first', answeredAt: at(10, 30, 17, 20) }
  const asked = {
    id: 'd1',
    lane: 'backend',
    project: 'My.App',
    date: 'Nov 30, 16:52',
    place: 'My.App · Nov 30, 16:52',
    question: 'd1?',
  }
  const card = (answer: AnswerFile | null, pressed?: Outcome) => {
    const local = new Map<string, Outcome>(pressed === undefined ? [] : [['d1', pressed]])
    const { options: _, ...rest } = cardsOf(onAll([entry('d1', { project: '/x/My.App', raisedAt: raised }, answer)]), HERE, local).cards[0]
    return rest
  }

  assert.deepEqual(card(null), { ...asked, state: 'waiting', said: null, note: null })
  // Answered with no press here, as when another window gave it: green, never amber.
  const answered = {
    ...asked,
    state: 'answered',
    said: 'You answered: “Staging first” · Nov 30, 17:20',
    note: 'Answered. It leaves this list once backend closes it.',
  }
  assert.deepEqual(card(given), answered)
  assert.deepEqual(card(given, { kind: 'answered', answer: given }), answered)
  assert.deepEqual(card(given, { kind: 'lost', answer: given }), {
    ...asked,
    state: 'lost',
    said: 'Already answered elsewhere: “Staging first” · Nov 30, 17:20',
    note: 'Your press here was not sent.',
  })
  assert.deepEqual(card(null, { kind: 'closed-before' }), {
    ...asked,
    state: 'closed-before',
    said: null,
    note: 'Closed before your answer; nothing was sent.',
  })
  // A press that sent nothing, or failed, leaves the card waiting with its buttons.
  assert.deepEqual(card(null, { kind: 'none' }), card(null))
  assert.deepEqual(card(null, { kind: 'failed', reason: 'EACCES' }), card(null))
  // Another decision's press changes nothing here.
  const elsewhere = new Map<string, Outcome>([['d2', { kind: 'lost', answer: given }]])
  assert.equal(cardsOf(onAll([entry('d1', {}, given)]), HERE, elsewhere).cards[0].state, 'answered')

  assert.deepEqual(WORDS, {
    title: 'Waiting on you',
    recommended: '★ Recommended',
    placeholder: 'Or type your answer',
    send: '↵ send',
  })
})

/** A top-level function of `source`, from its `function` line to its closing brace. */
function functionIn(source: string, name: string): string {
  const found = new RegExp(`^(?:export )?function ${name}\\([\\s\\S]*?\\n\\}$`, 'm').exec(source)?.[0]
  assert.ok(found !== undefined, `no function ${name}`)
  return found
}

test("the cards' words are the pane's, each written as the pane's card draws it", async () => {
  const pane = await readFile(PANE, 'utf8')
  const cards = await readFile(CARDS, 'utf8')
  const card = functionIn(pane, 'cardTree')
  const drawn: [string, string][] = [
    [card, '`You answered: “${answer}” · ${when(answeredAt)}`'],
    [card, '`Already answered elsewhere: “${answer}” · ${when(answeredAt)}`'],
    [card, '`Answered. It leaves this list once ${entry.lane} closes it.`'],
    [card, "'Your press here was not sent.'"],
    [card, 'Closed before your answer; nothing was sent.'],
    [card, '★ Recommended'],
    [functionIn(pane, 'paneTree'), 'Waiting on you'],
    [functionIn(pane, 'placeLine'), '`${projectName(entry.project)} · ${when(entry.raisedAt)}`'],
    [functionIn(pane, 'projectName'), "root.split('/').filter(Boolean).pop() ?? root"],
  ]
  for (const [where, words] of drawn) {
    assert.ok(where.includes(words), `the pane no longer draws ${words} there`)
    assert.ok(cards.includes(words), `cards.ts doesn't have ${words}`)
  }
  // The line when nothing waits follows the switch, in the pane as here.
  assert.ok(
    functionIn(pane, 'paneTree').includes(
      "shownScope === 'project' ? 'Nothing is waiting on you in this project.' : 'Nothing is waiting on you.'",
    ),
    "the pane's line when nothing waits changed",
  )
  assert.deepEqual(NOTHING_WAITING, {
    project: 'Nothing is waiting on you in this project.',
    all: 'Nothing is waiting on you.',
  })
})

test("each card names its project by its folder's name", () => {
  assert.equal(projectName('/Users/someone/dev/My.App'), 'My.App')
  assert.equal(projectName('/projects/other-app/'), 'other-app')
  assert.equal(projectName('/'), '/')
  const [card] = cardsOf(onAll([entry('d1', { project: '/Users/someone/dev/other-app' })]), HERE, none).cards
  assert.equal(card.project, 'other-app')
})

test("the date reads as the pane writes it, in this machine's time", async () => {
  assert.equal(when(at(10, 30, 16, 52)), 'Nov 30, 16:52')
  assert.equal(when(at(11, 1, 9, 5)), 'Dec 1, 09:05')
  assert.equal(when(at(0, 9, 0, 0)), 'Jan 9, 00:00')
  assert.equal(when('not a time'), 'not a time')

  // The pane's own `when`, taken from its source and run, against every month, a one- and two-digit day, and the
  // hours and minutes either side of padding.
  const pane = await readFile(PANE, 'utf8')
  const months = /^const MONTHS = \[.*\]$/m.exec(pane)?.[0]
  const fn = /^function when\(iso: string\): string \{\n[\s\S]*?\n\}$/m.exec(pane)?.[0]
  assert.ok(months !== undefined && fn !== undefined, "pane.tsx's `when` or `MONTHS` moved")
  const js = ts.transpileModule(`${months}\n${fn}\nwhen`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })
  const paneWhen = runInNewContext(js.outputText) as (iso: string) => string
  for (let month = 0; month < 12; month++) {
    for (const [day, hours, minutes] of [[1, 0, 0], [9, 9, 5], [28, 13, 40], [28, 23, 59]]) {
      const iso = at(month, day, hours, minutes)
      assert.equal(when(iso), paneWhen(iso), iso)
    }
  }
  for (const odd of ['not a time', '', '2026-11-30']) assert.equal(when(odd), paneWhen(odd), odd)
})

test('a message from the page names a listed decision, an option by a whole index within its options', () => {
  const entries = [entry('d1'), entry('d2', {}, { shape: 1, answer: 'Ship it', answeredAt: at(10, 30, 9, 0) })]
  assert.equal(OPTIONS.length, 3)

  assert.deepEqual(messageFrom({ type: 'ready' }, entries), { type: 'ready' })
  assert.deepEqual(messageFrom({ type: 'option', id: 'd1', index: 0 }, entries), { type: 'option', id: 'd1', index: 0 })
  assert.deepEqual(messageFrom({ type: 'option', id: 'd1', index: 2 }, entries), { type: 'option', id: 'd1', index: 2 })
  assert.deepEqual(messageFrom({ type: 'typed', id: 'd2', text: '' }, entries), { type: 'typed', id: 'd2', text: '' })
  // Only the fields it names are kept.
  assert.deepEqual(messageFrom({ type: 'typed', id: 'd1', text: 'Hold <it>', index: 9, extra: true }, entries), {
    type: 'typed',
    id: 'd1',
    text: 'Hold <it>',
  })

  for (const index of ['length', '1', 1.5, -1, 3, NaN, Infinity, null, undefined, [1], { valueOf: () => 1 }]) {
    assert.equal(messageFrom({ type: 'option', id: 'd1', index }, entries), null, `index ${String(index)}`)
  }
  assert.equal(messageFrom({ type: 'option', id: 'd9', index: 0 }, entries), null, 'an unknown id')
  assert.equal(messageFrom({ type: 'option', id: 'd1', index: 0 }, []), null, 'a list read since without it')
  assert.equal(messageFrom({ type: 'option', index: 0 }, entries), null, 'no id')
  assert.equal(messageFrom({ type: 'typed', id: 'd9', text: 'Ship it' }, entries), null, 'an unknown id, typed')
  for (const text of [1, null, undefined, ['Ship it'], { toString: () => 'Ship it' }]) {
    assert.equal(messageFrom({ type: 'typed', id: 'd1', text }, entries), null, `text ${String(text)}`)
  }
  for (const raw of [null, undefined, 'ready', 1, [], {}, { type: 'reveal', id: 'd1' }, { type: 'option' }]) {
    assert.equal(messageFrom(raw, entries), null, `message ${JSON.stringify(raw)}`)
  }
})
