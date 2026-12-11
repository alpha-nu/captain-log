import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { EngineInterface as Dollar, On } from 'claude-code'
import type { DecisionFile } from '../types'
import { clearClosed, readAll, readClosed, readScope, scopePath, writeScope } from '../hooks/store'

const HOME = '/home/owner'
const DEFAULT = `${HOME}/.claude/captain-log`
const FOLDER = '/test/decisions'
/** The world's session's project folder: its root's last part, inside FOLDER. */
const PROJECT = `${FOLDER}/my-app`
const OTHER = `${FOLDER}/other`
const RAISE = 'mcp__captain-log__raise_decision'
const CLOSE = 'mcp__captain-log__close_decision'

const OPTIONS = [
  { label: 'Ship it', changes: 'It goes out today.' },
  { label: 'Hold it', changes: 'It waits a week.' },
]

type Listed = { id: string; raisedAt: string; answer: unknown }

/**
 * The world beneath the plugin, in memory: a file system, one session, the
 * tools and commands it registers, and the turns it asks for. Nothing here
 * touches a disk.
 */
function world(on: On) {
  const files = new Map<string, string>()
  /** Folders the disk shows as links: listed as kind `other`, as `$.fs.list` shows a symbolic link. */
  const links = new Set<string>()
  const touched: string[] = []
  const turns: string[] = []
  const origins: unknown[] = []
  const logs: string[] = []
  const lists: Listed[][] = []
  const statuses: (string | undefined)[] = []
  const registered: { name: string; isDeferred?: boolean }[] = []
  const session = { id: 'S1', root: '/projects/my-app', busy: false, drop: null as string | null }
  const release: (() => void)[] = []
  // A read of a held path answers 40 s late, with the text it read when it began.
  const hold = new Set<string>()
  // While set, a write that marks a decision delivered is refused; a listing of a path in `lists` is refused.
  const refuse = { delivered: false, lists: new Set<string>() }

  mock.env(on, { HOME })
  const clock = mock.clock(on)
  on('fs.exists', (_, e) => {
    touched.push(e.path)
    return { value: [...files.keys()].some(p => p === e.path || p.startsWith(`${e.path}/`)) }
  })
  // As a disk lists: a file refused, a missing folder refused, a link an entry of kind `other`.
  on('fs.list', (_, e) => {
    touched.push(e.path)
    if (refuse.lists.has(e.path)) return { deny: `EACCES: ${e.path}` }
    if (files.has(e.path)) return { deny: `ENOTDIR: ${e.path}` }
    if (![...files.keys()].some(p => p.startsWith(`${e.path}/`))) return { deny: `ENOENT: ${e.path}` }
    return { value: childrenOf(files, e.path, links) }
  })
  on('fs.read', async (_, e) => {
    touched.push(e.path)
    const text = files.get(e.path)
    if (hold.delete(e.path)) await clock.sleep(40_000)
    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('fs.write', (_, e) => {
    touched.push(e.path)
    if (refuse.delivered && JSON.parse(e.text).status === 'delivered') return { deny: 'EACCES' }
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('session.id', () => ({ value: session.id }))
  on('session.root', () => ({ value: session.root }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => {
    registered.push(e)
    return { value: { tool: `mcp__captain-log__${e.name}` } }
  })
  on('command.register', () => ({ value: { command: 'captain-log' } }))
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(String((e as { text?: unknown }).text ?? JSON.stringify(e)))
    return { value: undefined }
  })
  // A turn starts only once the session is idle: a busy session holds it.
  on('prompt.submit', (_, e) => {
    turns.push(e.text)
    origins.push(e.origin)
    if (session.drop !== null) return { drop: session.drop }
    if (!session.busy) return { text: e.text }
    return new Promise(resolve => release.push(() => resolve({ text: e.text })))
  })
  // What the plugin writes to `captain-log.list`, passed on to the kit's state.
  on('state.set', ($, e, next) => {
    if (e.plugin === 'captain-log' && e.key === 'list') lists.push(unshape(e.value))
    return next(e)
  })
  return { files, links, touched, turns, origins, logs, lists, statuses, registered, session, release, hold, refuse, clock }
}

/**
 * A folder's entries as a disk lists them: each file directly in it, each folder holding files below it, and each of
 * `links` as kind `other`, by name. Newest first, the reverse of the order they were written, so the store's own order
 * shows.
 */
function childrenOf(files: Map<string, string>, path: string, links: ReadonlySet<string>) {
  const kinds = new Map<string, 'file' | 'dir' | 'other'>()
  for (const p of [...files.keys()].reverse()) {
    if (!p.startsWith(`${path}/`)) continue
    const rest = p.slice(path.length + 1)
    const name = rest.split('/')[0]!
    if (!kinds.has(name)) kinds.set(name, links.has(`${path}/${name}`) ? 'other' : rest.includes('/') ? 'dir' : 'file')
  }
  return [...kinds].map(([name, kind]) => ({ name, kind, size: 1, mtimeMs: 0, isLink: kind === 'other' }))
}

/** A shaped atom's value as written, without its shape tag. */
function unshape(value: unknown): Listed[] {
  const v = value as { value?: unknown } | unknown[]
  return (Array.isArray(v) ? v : (v as { value: unknown }).value) as Listed[]
}

const START = { cwd: '/projects/my-app', surface: 'terminal', isInteractive: true } as const
const withFolder = { options: { decisions_folder: FOLDER } }

/** Raises one decision as the world's session and returns its id. */
async function raise($: Parameters<TestBody>[0], lane = 'backend', question = 'Ship?'): Promise<string> {
  const raised = await $.tool.call({ tool: RAISE, lane, question, options: OPTIONS, recommended: OPTIONS[0]!.label })
  const id = /Raised decision ([A-Za-z0-9-]+)\./.exec(String((raised as { result?: unknown }).result))?.[1]
  expect(id).toBeDefined()
  return id!
}

const answer = (w: ReturnType<typeof world>, id: string, words: string) =>
  w.files.set(`${PROJECT}/${id}.answer.json`, JSON.stringify({ shape: 1, answer: words, answeredAt: '2026-11-28T12:00:00.000Z' }))

const status = (w: ReturnType<typeof world>, id: string) => JSON.parse(w.files.get(`${PROJECT}/${id}.json`)!).status

test('a raised decision is a file of its own in the folder the setting names', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const raised = await $.tool.call({
    tool: RAISE,
    lane: 'doc keeper',
    question: 'Ship?',
    options: OPTIONS,
    recommended: OPTIONS[0]!.label,
  })
  expect(raised).toMatchObject({ result: expect.stringContaining('Raised decision') })
  const names = [...w.files.keys()]
  expect(names).toHaveLength(1)
  expect(names[0]).toMatch(/^\/test\/decisions\/my-app\/[A-Za-z0-9-]+\.json$/)
  expect(JSON.parse(w.files.get(names[0]!)!)).toMatchObject({
    shape: 1,
    lane: 'doc keeper',
    project: '/projects/my-app',
    sessionId: 'S1',
    raisedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    question: 'Ship?',
    options: OPTIONS,
    recommended: OPTIONS[0]!.label,
    status: 'open',
  })
})

test("raise_decision is registered in the prompt's tool list, not behind ToolSearch", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect(w.registered.find(t => t.name === 'raise_decision')).toMatchObject({ isDeferred: false })
})

test("an answer wakes the raising session once, as the plugin's message, with the owner's words", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, 'Hold it, and tell infra')
  await w.clock.advance(30_000)
  await w.clock.advance(30_000)
  expect(w.turns).toHaveLength(1)
  expect(w.turns[0]).toContain(`decision ${id}`)
  expect(w.turns[0]).toContain('"Hold it, and tell infra"')
  expect(w.origins[0]).toEqual({ kind: 'plugin', name: 'captain-log' })
  expect(status(w, id)).toBe('delivered')
})

test("an answer's turn is asked for only once `delivered` is on disk, and a failed read doesn't stop the next", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, 'Hold it')
  w.refuse.delivered = true
  await w.clock.advance(30_000)
  expect(w.turns).toHaveLength(0)
  expect(status(w, id)).toBe('open')
  w.refuse.delivered = false
  await w.clock.advance(30_000)
  expect(w.turns).toHaveLength(1)
})

test('a session busy past two reads gets one turn, and its tool calls still finish', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, 'Ship it')
  w.session.busy = true
  await w.clock.advance(30_000)
  await w.clock.advance(30_000)
  await w.clock.advance(30_000)
  expect(w.turns).toHaveLength(1)
  let closed: unknown
  void $.tool.call({ tool: CLOSE, id, lane: 'backend' }).then(r => {
    closed = r
  })
  try {
    await w.clock.settle()
    expect(closed).toMatchObject({ result: `Closed decision ${id}.` })
  } finally {
    w.release.forEach(go => go())
  }
  await w.clock.advance(30_000)
  expect(w.turns).toHaveLength(1)
})

test("a tool call reads without delivering, so the next read delivers the answer it found", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const first = await raise($, 'backend', 'First?')
  answer(w, first, 'Hold it')
  const second = await raise($, 'backend', 'Second?')
  expect(status(w, first)).toBe('open')
  await $.tool.call({ tool: CLOSE, id: second, lane: 'backend' })
  expect(status(w, first)).toBe('open')
  await w.clock.advance(30_000)
  expect(w.turns).toHaveLength(1)
  expect(w.turns[0]).toContain(`decision ${first}`)
})

test('a read that starts while another is mid-pass waits for it: one turn, not two', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, 'Hold it')
  w.hold.add(`${PROJECT}/${id}.json`)
  await w.clock.advance(30_000)
  await w.clock.advance(30_000)
  await w.clock.advance(30_000)
  expect(w.turns).toHaveLength(1)
  expect(status(w, id)).toBe('delivered')
})

test("a turn the session drops is logged, and the answer stays in its file", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, 'Hold it')
  w.session.drop = 'a Stop stands'
  await w.clock.advance(30_000)
  expect(w.logs.some(l => l.includes(`the answer to ${id} is recorded, but its turn didn't start: a Stop stands`))).toBe(true)
  expect(status(w, id)).toBe('delivered')
  expect(w.files.has(`${PROJECT}/${id}.answer.json`)).toBe(true)
})

test('another session never delivers a decision it did not raise', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, 'Hold it')
  w.session.id = 'S2'
  await w.clock.advance(30_000)
  expect(w.turns).toHaveLength(0)
  expect(status(w, id)).toBe('open')
})

test('a lane closes only its own decision, and a closed one leaves the list', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($, 'frontend')
  const refused = await $.tool.call({ tool: CLOSE, id, lane: 'backend' })
  expect(refused).toMatchObject({ isError: true, text: expect.stringContaining("frontend's") })
  expect(status(w, id)).toBe('open')
  const closed = await $.tool.call({ tool: CLOSE, id, lane: 'frontend' })
  expect(closed).toMatchObject({ result: `Closed decision ${id}.` })
  expect(status(w, id)).toBe('closed')
  expect(w.lists.at(-1)).toEqual([])
})

test('a raise and a close show in the status line at once, not at the next read', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await w.clock.settle()
  expect(w.statuses.at(-1)).toBeUndefined()
  const id = await raise($)
  expect(w.statuses.at(-1)).toBe('1 decision waiting · backend')
  await $.tool.call({ tool: CLOSE, id, lane: 'backend' })
  expect(w.statuses.at(-1)).toBeUndefined()
})

test('raise_decision refuses an entry with no options or no recommendation', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const none = await $.tool.call({ tool: RAISE, lane: 'backend', question: 'Q?', options: [], recommended: 'A' })
  expect(none).toMatchObject({ isError: true, text: expect.stringContaining('at least one option') })
  const stray = await $.tool.call({ tool: RAISE, lane: 'backend', question: 'Q?', options: OPTIONS, recommended: 'Neither' })
  expect(stray).toMatchObject({ isError: true, text: expect.stringContaining("isn't one of the options") })
  expect(w.files.size).toBe(0)
})

test('raise_decision refuses a text holding a control character, which would blank the pane, and says where', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const raiseWith = (fields: Record<string, unknown>) =>
    $.tool.call({ tool: RAISE, lane: 'backend', question: 'Q?', options: OPTIONS, recommended: 'Ship it', ...fields })
  // Each end of the refused ranges, and one character from inside each, in the question.
  const edges = ['0000', '0007', '0008', '000B', '000C', '000E', '001B', '001F', '007F', '0080', '0085', '009F']
  const refusals: [Record<string, unknown>, string][] = [
    [{ lane: 'back\u001b[1mend' }, 'The lane holds U+001B'],
    [
      { options: [{ label: 'A', changes: 'Runs \u001b[31mred\u001b[0m' }, { label: 'B', changes: 'Waits.' }], recommended: 'A' },
      "Option 1's changes holds U+001B",
    ],
    [
      { options: [{ label: 'A', changes: 'Ships.' }, { label: 'B\u007f', changes: 'Waits.' }], recommended: 'B\u007f' },
      "Option 2's label holds U+007F",
    ],
    [
      { options: [{ label: 'A', changes: 'Ships.' }, { label: 'B', changes: 'Runs \u001b[31mred' }], recommended: 'A' },
      "Option 2's changes holds U+001B",
    ],
    ...edges.map((hex): [Record<string, unknown>, string] => [
      { question: `Q${String.fromCharCode(parseInt(hex, 16))}?` },
      `The question holds U+${hex}`,
    ]),
  ]
  for (const [fields, where] of refusals) {
    expect(await raiseWith(fields)).toMatchObject({ isError: true, text: expect.stringContaining(where) })
  }
  expect(w.files.size).toBe(0)
  // Tab, newline and carriage return draw, and so does the first character past the refused range.
  const plain = await raiseWith({ question: 'Q?\r\n\tWhich one?\u00a0' })
  expect(plain).not.toMatchObject({ isError: true })
  expect(w.files.size).toBe(1)
})

test('two sessions of one lane raising in the same second both show, oldest first', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const first = await raise($, 'backend', 'First?')
  await w.clock.advance(500)
  w.session.id = 'S2'
  const second = await raise($, 'backend', 'Second?')
  expect(w.files.size).toBe(2)
  expect(w.lists.at(-1)!.map(d => d.id)).toEqual([first, second])
})

test("one list spans every project's folder, and a file or a link beside them is no project", withFolder, async ($, on) => {
  const w = world(on)
  decision(w, 'elsewhere', { status: 'open', project: '/projects/other' }, OTHER)
  w.files.set(`${FOLDER}/stray.json`, '{}')
  decision(w, 'linked', { status: 'open', project: '/projects/linked' }, `${FOLDER}/linked`)
  w.links.add(`${FOLDER}/linked`)
  await $.session.start(START)
  const here = await raise($)
  expect(w.lists.at(-1)!.map(d => [d.id, (d as unknown as { folder: string }).folder])).toEqual([
    [here, PROJECT],
    ['elsewhere', OTHER],
  ])
})

test('a session keeps the folder of the project it started in after its root moves', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.session.root = '/projects/other'
  const id = await raise($)
  expect([...w.files.keys()]).toEqual([`${PROJECT}/${id}.json`])
  expect(JSON.parse(w.files.get(`${PROJECT}/${id}.json`)!).project).toBe('/projects/my-app')
  await $.tool.call({ tool: CLOSE, id, lane: 'backend' })
  expect(status(w, id)).toBe('closed')
})

test('a reload after the root moved keeps the root pinned at the first start', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  w.session.root = '/projects/other'
  await $.session.start(START)
  const id = await raise($)
  expect([...w.files.keys()]).toEqual([`${PROJECT}/${id}.json`])
  expect(JSON.parse(w.files.get(`${PROJECT}/${id}.json`)!).project).toBe('/projects/my-app')
  await $.tool.call({ tool: CLOSE, id, lane: 'backend' })
  expect(status(w, id)).toBe('closed')
})

test("the default folder is the project's, named after its root, in ~/.claude/captain-log under HOME", async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  expect([...w.files.keys()]).toEqual([`${DEFAULT}/my-app/${id}.json`])
})

test('with a folder of its own, the store never touches the default folder', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, 'Hold it')
  await w.clock.advance(30_000)
  await $.tool.call({ tool: CLOSE, id, lane: 'backend' })
  expect(w.touched.length).toBeGreaterThan(0)
  expect(w.touched.filter(p => p.startsWith(DEFAULT))).toEqual([])
})

test('only `<id>.json` is read as a decision, and one that does not parse is skipped', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, 'Hold it')
  w.files.set(`${PROJECT}/${id}.answer.S9.tmp`, '{"answer":"half')
  w.files.set(`${PROJECT}/20261128-backend-broken.json`, '{"id":')
  await w.clock.advance(30_000)
  const shown = w.lists.at(-1)!
  expect(shown.map(d => d.id)).toEqual([id])
  expect(shown[0]!.answer).toMatchObject({ answer: 'Hold it' })
})

/**
 * A `$` whose file system is the world's folder, for calling the store's reads, its clear and its switch as the pane
 * will. A hook the test registers can't stand in: the engine refuses it any call its source wasn't scanned for.
 *
 * Its `rm` and `mv` act as the system's: flags come before `--`; `rm` refuses a missing file unless given `-f`; `mv`
 * refuses a missing source and replaces the target. `stopAt` makes that run, counted from 1, fail and change nothing,
 * as a clear or a switch stopped part way. `runs` records every argv, and `writes` every path `$.fs.write` wrote.
 */
function onDisk(w: ReturnType<typeof world>, stopAt = 0): Dollar & { runs: string[][]; writes: string[] } {
  const under = (path: string) => [...w.files.keys()].filter(p => p.startsWith(`${path}/`))
  const runs: string[][] = []
  const writes: string[] = []
  const fs = {
    exists: async (path: string) => under(path).length > 0,
    list: async (path: string) => {
      if (under(path).length === 0) throw new Error(`ENOENT: ${path}`)
      return childrenOf(w.files, path, w.links)
    },
    read: async (path: string) => {
      const text = w.files.get(path)
      if (text === undefined) throw new Error(`ENOENT: ${path}`)
      return text
    },
    write: async (path: string, text: string) => {
      writes.push(path)
      w.files.set(path, text)
    },
  }
  const process = {
    run: async (argv: string[]) => {
      runs.push([...argv])
      const done = (exitCode: number, stderr = '') => ({ exitCode, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false })
      if (runs.length === stopAt) return done(1, 'stopped')
      const [cmd, ...rest] = argv
      const end = rest.indexOf('--')
      const flags = end < 0 ? rest.filter(a => a.startsWith('-')) : rest.slice(0, end)
      const operands = end < 0 ? rest.filter(a => !a.startsWith('-')) : rest.slice(end + 1)
      if (cmd === 'rm') {
        const missing = operands.find(p => !w.files.has(p))
        if (missing !== undefined && !flags.includes('-f')) return done(1, `rm: ${missing}: No such file or directory`)
        for (const p of operands) w.files.delete(p)
        return done(0)
      }
      if (cmd === 'mv' && operands.length === 2) {
        const [from, to] = operands as [string, string]
        if (!w.files.has(from)) return done(1, `mv: ${from}: No such file or directory`)
        w.files.set(to, w.files.get(from)!)
        w.files.delete(from)
        return done(0)
      }
      return done(127, `${cmd}: not in this world`)
    },
  }
  const session = { id: async () => 'S1' }
  return Object.assign({ fs, process, session } as unknown as Dollar, { runs, writes })
}

/** A decision's file as a lane wrote it, written straight into the folder. */
function decision(w: ReturnType<typeof world>, id: string, fields: Partial<DecisionFile>, folder = PROJECT): void {
  const file: DecisionFile = {
    shape: 1,
    id,
    project: '/projects/my-app',
    lane: 'backend',
    sessionId: 'S1',
    raisedAt: '2026-11-28T09:00:00.000Z',
    question: `${id}?`,
    options: OPTIONS,
    recommended: OPTIONS[0]!.label,
    status: 'closed',
    ...fields,
  }
  w.files.set(`${folder}/${id}.json`, JSON.stringify(file))
}

/** A close's claim on a decision, as the session that closed it first linked it. */
function claim(w: ReturnType<typeof world>, id: string, folder: string, sessionId = 'S1'): void {
  w.files.set(`${folder}/${id}.closed.json`, JSON.stringify({ shape: 1, sessionId }))
}

test('close_decision records when it closed, from the clock', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  await w.clock.advance(90_000)
  const now = new Date(w.clock.now()).toISOString()
  await $.tool.call({ tool: CLOSE, id, lane: 'backend' })
  expect(JSON.parse(w.files.get(`${PROJECT}/${id}.json`)!)).toMatchObject({ shape: 1, status: 'closed', closedAt: now })
})

test('close_decision writes shape 1 into a decision written before shapes were recorded', withFolder, async ($, on) => {
  const w = world(on)
  decision(w, 'before', { status: 'delivered' })
  const { shape: _, ...file } = JSON.parse(w.files.get(`${PROJECT}/before.json`)!)
  w.files.set(`${PROJECT}/before.json`, JSON.stringify(file))
  await $.session.start(START)
  await $.tool.call({ tool: CLOSE, id: 'before', lane: 'backend' })
  expect(JSON.parse(w.files.get(`${PROJECT}/before.json`)!)).toMatchObject({ shape: 1, status: 'closed' })
})

test('the history lists closed decisions only, newest first: by closing, else answering, else raising', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  // Answered first and closed last: only its closing puts it first.
  decision(w, 'closed-last', { raisedAt: '2026-11-28T01:00:00.000Z', closedAt: '2026-11-28T09:00:00.000Z' })
  w.files.set(`${PROJECT}/closed-last.answer.json`, JSON.stringify({ shape: 1, answer: 'Ship it', answeredAt: '2026-11-28T02:00:00.000Z' }))
  // Closed before `closedAt` was recorded: by its answer, then by when it was raised.
  decision(w, 'answered', { raisedAt: '2026-11-28T03:00:00.000Z' })
  w.files.set(`${PROJECT}/answered.answer.json`, JSON.stringify({ shape: 1, answer: 'Hold it', answeredAt: '2026-11-28T05:00:00.000Z' }))
  decision(w, 'unanswered', { raisedAt: '2026-11-28T06:00:00.000Z' })
  // Raised before `unanswered` and answered after it: only its answer puts it above.
  decision(w, 'answered-late', { raisedAt: '2026-11-28T02:00:00.000Z' })
  w.files.set(`${PROJECT}/answered-late.answer.json`, JSON.stringify({ shape: 1, answer: 'Hold it', answeredAt: '2026-11-28T07:00:00.000Z' }))
  decision(w, 'waiting', { status: 'open', raisedAt: '2026-11-28T07:00:00.000Z' })
  decision(w, 'delivered', { status: 'delivered', raisedAt: '2026-11-28T08:00:00.000Z' })

  const history = await readClosed(onDisk(w), [PROJECT])
  expect(history.map(d => d.id)).toEqual(['closed-last', 'answered-late', 'unanswered', 'answered'])
  expect(history.map(d => d.answer?.answer ?? null)).toEqual(['Ship it', 'Hold it', null, 'Hold it'])
  expect((await readAll(onDisk(w), [PROJECT])).map(d => d.id)).toEqual(['waiting', 'delivered'])
})

test("an answer's control characters are dropped as the folder is read, for the list, the history and delivery", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, '\u001b[31mHold\u001b[0m it\u0007')
  decision(w, 'closed', {})
  w.files.set(`${PROJECT}/closed.answer.json`, JSON.stringify({ shape: 1, answer: 'Ship\u009b it', answeredAt: '2026-11-28T12:00:00.000Z' }))
  await w.clock.advance(30_000)
  expect(w.lists.at(-1)!.map(d => d.answer)).toEqual([{ shape: 1, answer: '[31mHold[0m it', answeredAt: '2026-11-28T12:00:00.000Z' }])
  expect(w.turns[0]).toContain('"[31mHold[0m it"')
  expect((await readClosed(onDisk(w), [PROJECT])).map(d => d.answer?.answer)).toEqual(['Ship it'])
})

test('a file with no shape, written before shapes were recorded, reads as shape 1; one of any other shape is skipped on its own', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  /** A decision's file as a lane wrote it before shapes were recorded. */
  const unshaped = (id: string, fields: Partial<DecisionFile>) => {
    decision(w, id, fields)
    const { shape: _, ...file } = JSON.parse(w.files.get(`${PROJECT}/${id}.json`)!)
    w.files.set(`${PROJECT}/${id}.json`, JSON.stringify(file))
  }
  const reshaped = (id: string, fields: Partial<DecisionFile>, shape: unknown) => {
    decision(w, id, fields)
    w.files.set(`${PROJECT}/${id}.json`, JSON.stringify({ ...JSON.parse(w.files.get(`${PROJECT}/${id}.json`)!), shape }))
  }
  unshaped('before', { status: 'open', raisedAt: '2026-11-28T07:00:00.000Z' })
  w.files.set(`${PROJECT}/before.answer.json`, JSON.stringify({ answer: 'Hold it', answeredAt: '2026-11-28T10:00:00.000Z' }))
  reshaped('newer', { status: 'open' }, 2)
  reshaped('texted', { status: 'open' }, '1')
  reshaped('nulled', { status: 'open' }, null)
  // Its own file is known; only its answer, of another shape, is skipped.
  decision(w, 'kept', { status: 'open' })
  w.files.set(`${PROJECT}/kept.answer.json`, JSON.stringify({ shape: 2, answer: 'Ship it', answeredAt: '2026-11-28T10:00:00.000Z' }))
  unshaped('shut-before', { status: 'closed' })
  reshaped('shut-newer', { status: 'closed' }, 2)

  expect((await readAll(onDisk(w), [PROJECT])).map(d => [d.id, d.shape, d.answer])).toEqual([
    ['before', 1, { shape: 1, answer: 'Hold it', answeredAt: '2026-11-28T10:00:00.000Z' }],
    ['kept', 1, null],
  ])
  expect((await readClosed(onDisk(w), [PROJECT])).map(d => [d.id, d.shape])).toEqual([['shut-before', 1]])

  w.files.set(scopePath(PROJECT), JSON.stringify({ scope: 'all' }))
  expect(await readScope(onDisk(w), PROJECT)).toBe('all')
  for (const shape of [2, null, '1']) {
    w.files.set(scopePath(PROJECT), JSON.stringify({ shape, scope: 'all' }))
    expect(await readScope(onDisk(w), PROJECT)).toBe('project')
  }
})

/** Every path under the decisions folder, sorted. */
const inFolder = (w: ReturnType<typeof world>) => [...w.files.keys()].filter(p => p.startsWith(`${FOLDER}/`)).sort()

test('an answer is delivered into its own file, which gains no field of the read', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  answer(w, id, 'Hold it')
  await w.clock.advance(30_000)
  expect(Object.keys(JSON.parse(w.files.get(`${PROJECT}/${id}.json`)!)).sort()).toEqual(
    ['id', 'lane', 'options', 'project', 'question', 'raisedAt', 'recommended', 'sessionId', 'shape', 'status'],
  )
  expect(status(w, id)).toBe('delivered')
})

test('a read spans the folders it is given, and each decision carries the folder it came from', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  decision(w, 'here', { closedAt: '2026-11-28T09:00:00.000Z' })
  decision(w, 'there', { closedAt: '2026-11-28T10:00:00.000Z' }, OTHER)
  decision(w, 'unread', {}, `${FOLDER}/third`)
  const history = await readClosed(onDisk(w), [PROJECT, OTHER])
  expect(history.map(d => [d.id, d.folder])).toEqual([['there', OTHER], ['here', PROJECT]])
})

test("a clear removes the named closed decisions, their answers and their claims, each from its own folder, and leaves every other file", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  decision(w, 'answered', {})
  w.files.set(`${PROJECT}/answered.answer.json`, JSON.stringify({ shape: 1, answer: 'Ship it', answeredAt: '2026-11-28T10:00:00.000Z' }))
  claim(w, 'answered', PROJECT)
  decision(w, 'there', {}, OTHER)
  claim(w, 'there', OTHER)
  decision(w, 'kept', {})
  claim(w, 'kept', PROJECT)
  decision(w, 'waiting', { status: 'open' })
  w.files.set(`${PROJECT}/waiting.answer.json`, JSON.stringify({ shape: 1, answer: 'Hold it', answeredAt: '2026-11-28T10:00:00.000Z' }))
  // Claimed, and not yet marked closed: as a close caught between its claim and its write leaves it.
  claim(w, 'waiting', PROJECT)
  decision(w, 'delivered', { status: 'delivered' })

  await clearClosed(onDisk(w), [{ id: 'answered', folder: PROJECT }, { id: 'there', folder: OTHER }])
  expect(inFolder(w)).toEqual([
    `${PROJECT}/delivered.json`, `${PROJECT}/kept.closed.json`, `${PROJECT}/kept.json`, `${PROJECT}/waiting.answer.json`,
    `${PROJECT}/waiting.closed.json`, `${PROJECT}/waiting.json`,
  ])
})

test('a clear stopped after the answer files and claims leaves each decision in the history, with no answer', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  decision(w, 'first', {})
  w.files.set(`${PROJECT}/first.answer.json`, JSON.stringify({ shape: 1, answer: 'Ship it', answeredAt: '2026-11-28T10:00:00.000Z' }))
  claim(w, 'first', PROJECT)
  decision(w, 'second', { raisedAt: '2026-11-28T10:00:00.000Z' }, OTHER)
  w.files.set(`${OTHER}/second.answer.json`, JSON.stringify({ shape: 1, answer: 'Hold it', answeredAt: '2026-11-28T11:00:00.000Z' }))
  claim(w, 'second', OTHER)
  const named = [{ id: 'first', folder: PROJECT }, { id: 'second', folder: OTHER }]

  await expect(clearClosed(onDisk(w, 2), named)).rejects.toThrow('the clear stopped')
  expect(inFolder(w)).toEqual([`${PROJECT}/first.json`, `${OTHER}/second.json`])
  const history = await readClosed(onDisk(w), [PROJECT, OTHER])
  expect(history.map(d => [d.id, d.answer])).toEqual([['second', null], ['first', null]])

  await clearClosed(onDisk(w), history)
  expect(inFolder(w)).toEqual([])
})

test('a clear of files already gone, as when the other surface cleared them first, is no error', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  decision(w, 'unanswered', {})

  await clearClosed(onDisk(w), [{ id: 'unanswered', folder: PROJECT }, { id: 'cleared-elsewhere', folder: PROJECT }])
  expect(inFolder(w)).toEqual([])
})

test("a project's switch file is never read as a decision", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  decision(w, 'kept', {})
  await writeScope(onDisk(w), PROJECT, 'all')

  expect(await readAll(onDisk(w), [PROJECT])).toEqual([])
  expect((await readClosed(onDisk(w), [PROJECT])).map(d => d.id)).toEqual(['kept'])
})

test('with no switch file, a project is on This project', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  expect(await readScope(onDisk(w), PROJECT)).toBe('project')
})

test('the switch is written whole to a temporary file, then renamed over the project\'s switch', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const disk = onDisk(w)

  await writeScope(disk, PROJECT, 'all')
  expect(disk.writes).toEqual([`${PROJECT}/.scope.S1.tmp`])
  expect(disk.runs).toEqual([['mv', '-f', '--', `${PROJECT}/.scope.S1.tmp`, scopePath(PROJECT)]])
  expect(inFolder(w)).toEqual([scopePath(PROJECT)])
  expect(JSON.parse(w.files.get(scopePath(PROJECT))!)).toEqual({ shape: 1, scope: 'all' })
  expect(await readScope(onDisk(w), PROJECT)).toBe('all')
  expect(await readScope(onDisk(w), OTHER)).toBe('project')
})

test('a switch back to This project reads as This project', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await writeScope(onDisk(w), PROJECT, 'all')
  await writeScope(onDisk(w), PROJECT, 'project')
  expect(await readScope(onDisk(w), PROJECT)).toBe('project')
})

test("a switch whose rename fails says it wasn't saved, and the project's switch is unchanged", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await writeScope(onDisk(w), PROJECT, 'all')

  await expect(writeScope(onDisk(w, 1), PROJECT, 'project')).rejects.toThrow("the switch wasn't saved")
  expect(await readScope(onDisk(w), PROJECT)).toBe('all')
})

test('with no decisions folder yet, a read lists nothing and logs no failure', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await w.clock.advance(30_000)
  expect(w.lists.at(-1)).toEqual([])
  expect(w.logs.filter(line => line.includes('reading the decisions folders failed'))).toEqual([])
})

test("an answer is delivered into the folder its decision was read from, not the first one listed", withFolder, async ($, on) => {
  const w = world(on)
  decision(w, 'there', { status: 'open', sessionId: 'S1' }, OTHER)
  w.files.set(`${OTHER}/there.answer.json`, JSON.stringify({ shape: 1, answer: 'Hold it', answeredAt: '2026-11-28T12:00:00.000Z' }))
  await $.session.start(START)
  await raise($)
  await w.clock.advance(30_000)
  expect(JSON.parse(w.files.get(`${OTHER}/there.json`)!).status).toBe('delivered')
  expect(w.files.has(`${PROJECT}/there.json`)).toBe(false)
  expect(w.turns).toHaveLength(1)
})

test("close_decision finds a decision its lane raised from another project's folder, and closes it there", withFolder, async ($, on) => {
  const w = world(on)
  decision(w, 'earlier', { status: 'delivered', project: '/projects/other' }, OTHER)
  await $.session.start(START)
  await $.tool.call({ tool: CLOSE, id: 'earlier', lane: 'backend' })
  expect(JSON.parse(w.files.get(`${OTHER}/earlier.json`)!).status).toBe('closed')
  expect(w.files.has(`${PROJECT}/earlier.json`)).toBe(false)
})

test('two toggles in flight from one session both land, and the last one wins', withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const disk = onDisk(w)
  await Promise.all([writeScope(disk, PROJECT, 'all'), writeScope(disk, PROJECT, 'project')])
  expect(await readScope(onDisk(w), PROJECT)).toBe('project')
  expect(inFolder(w)).toEqual([scopePath(PROJECT)])
})

test("close_decision closes a decision in this project's folder without listing the other projects' folders", withFolder, async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const id = await raise($)
  w.refuse.lists.add(FOLDER)
  await $.tool.call({ tool: CLOSE, id, lane: 'backend' })
  expect(status(w, id)).toBe('closed')
})

test("an entry's id is its file's name, not the id the file records, so the clear removes that file", withFolder, async ($, on) => {
  const w = world(on)
  decision(w, 'shut', { status: 'closed', id: '../other/kept' })
  await $.session.start(START)
  const entries = await readClosed(onDisk(w), [PROJECT])
  expect(entries.map(e => e.id)).toEqual(['shut'])
  await clearClosed(onDisk(w), entries)
  expect(w.files.has(`${PROJECT}/shut.json`)).toBe(false)
})

test("close_decision closes a decision in this project's folder while other projects' folders exist", withFolder, async ($, on) => {
  const w = world(on)
  decision(w, 'elsewhere', { status: 'open', project: '/projects/other' }, OTHER)
  await $.session.start(START)
  const id = await raise($)
  await $.tool.call({ tool: CLOSE, id, lane: 'backend' })
  expect(status(w, id)).toBe('closed')
  expect(w.files.has(`${OTHER}/${id}.json`)).toBe(false)
})
