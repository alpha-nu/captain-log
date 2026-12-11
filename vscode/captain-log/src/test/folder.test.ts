import assert from 'node:assert/strict'
import { mkdir, open, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import type { DecisionFile } from '../../../../plugins/captain-log/types'
import {
  CONTROL,
  DECISION_NAME,
  DEFAULT_FOLDER,
  allFolders,
  clearClosed,
  folderFrom,
  folderOf,
  projectFolder,
  readClosed,
  readOpen,
  readScope,
  writeScope,
} from '../core/folder'
import { decisionFile, withFolder, writeAnswerFile, writeClaimFile, writeDecisionFile } from './support'

/** The plugin's store, read as text: the extension imports nothing of the plugin's code. */
const STORE = resolve(__dirname, '../../../../plugins/captain-log/hooks/store.ts')

/** This extension's manifest, and the plugin's, read as text. */
const PACKAGE = resolve(__dirname, '../../package.json')
const PLUGIN = resolve(__dirname, '../../../../plugins/captain-log/.claude-plugin/plugin.json')

/** The regular expression literal a source assigns to `name`, as written, or undefined when it assigns none. */
function literalIn(source: string, name: string): string | undefined {
  return new RegExp(`^(?:export )?const ${name} = (/.+/[a-z]*)$`, 'm').exec(source)?.[1]
}

/** A pattern as its literal is written. */
const written = (pattern: RegExp) => `/${pattern.source}/${pattern.flags}`

test("the decision name and the control set are written as the plugin's store writes them", async () => {
  const store = await readFile(STORE, 'utf8')
  assert.equal(literalIn(store, 'DECISION_NAME'), written(DECISION_NAME))
  assert.equal(literalIn(store, 'CONTROL'), written(CONTROL))
})

test('a decision name that differs from the store, or a store with none, is caught', async () => {
  const store = await readFile(STORE, 'utf8')
  const widened = store.replace('/^([A-Za-z0-9-]+)\\.json$/', '/^([A-Za-z0-9_-]+)\\.json$/')
  assert.notEqual(widened, store)
  assert.notEqual(literalIn(widened, 'DECISION_NAME'), written(DECISION_NAME))
  assert.notEqual(literalIn(store.replace('const DECISION_NAME', 'const NAME'), 'DECISION_NAME'), written(DECISION_NAME))
})

test('only `<id>.json` is read as a decision, and one that does not parse is skipped', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'd1')
    await writeAnswerFile(folder, 'd1', 'Hold it', '2026-11-28T10:00:00.000Z')
    await writeFile(join(folder, 'd1.answer.0123abcd.tmp'), '{"answer":"half')
    await writeFile(join(folder, 'broken.json'), '{"id":')
    await writeFile(join(folder, 'under_score.json'), JSON.stringify({ status: 'open', raisedAt: '2026-11-28T08:00:00.000Z' }))
    await writeFile(join(folder, 'dotted.name.json'), JSON.stringify({ status: 'open', raisedAt: '2026-11-28T08:00:00.000Z' }))
    await writeFile(join(folder, 'notes.txt'), 'not a decision')
    const entries = await readOpen([folder])
    assert.deepEqual(entries.map(e => e.id), ['d1'])
    assert.deepEqual(entries[0].answer, { shape: 1, answer: 'Hold it', answeredAt: '2026-11-28T10:00:00.000Z' })
  }))

test('closed decisions are left out, and the rest come oldest first', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'late', { raisedAt: '2026-11-28T11:00:00.000Z' })
    await writeDecisionFile(folder, 'early', { raisedAt: '2026-11-28T07:00:00.000Z', status: 'delivered' })
    await writeDecisionFile(folder, 'shut', { raisedAt: '2026-11-28T06:00:00.000Z', status: 'closed' })
    await writeDecisionFile(folder, 'mid', { raisedAt: '2026-11-28T09:00:00.000Z' })
    assert.deepEqual((await readOpen([folder])).map(e => e.id), ['early', 'mid', 'late'])
  }))

test('a decision counts as answered only once its answer file parses', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'half')
    await writeFile(join(folder, 'half.answer.json'), '{"answer":"Ho')
    await writeDecisionFile(folder, 'none', { raisedAt: '2026-11-28T10:00:00.000Z' })
    const entries = await readOpen([folder])
    assert.deepEqual(entries.map(e => [e.id, e.answer]), [['half', null], ['none', null]])
  }))

test("an answer's control characters are dropped as the folder is read, for the list and the history", () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'open')
    await writeAnswerFile(folder, 'open', '\u001b[31mHold\u001b[0m it\u0007\tnow\r\n', '2026-11-28T12:00:00.000Z')
    await writeDecisionFile(folder, 'shut', { status: 'closed' })
    await writeAnswerFile(folder, 'shut', 'Ship\u009b it', '2026-11-28T12:00:00.000Z')
    assert.deepEqual((await readOpen([folder])).map(e => e.answer?.answer), ['[31mHold[0m it\tnow\r\n'])
    assert.deepEqual((await readClosed([folder])).map(e => e.answer?.answer), ['Ship it'])
  }))

test('the history lists closed decisions only, newest first: by closing, else answering, else raising', () =>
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
    await writeAnswerFile(folder, 'answered', 'Hold it', '2026-11-28T05:00:00.000Z')
    await writeDecisionFile(folder, 'unanswered', { status: 'closed', raisedAt: '2026-11-28T06:00:00.000Z' })
    // Raised before `unanswered` and answered after it: only its answer puts it above.
    await writeDecisionFile(folder, 'answered-late', { status: 'closed', raisedAt: '2026-11-28T02:00:00.000Z' })
    await writeAnswerFile(folder, 'answered-late', 'Hold it', '2026-11-28T07:00:00.000Z')
    await writeDecisionFile(folder, 'waiting', { raisedAt: '2026-11-28T07:00:00.000Z' })
    await writeDecisionFile(folder, 'delivered', { status: 'delivered', raisedAt: '2026-11-28T08:00:00.000Z' })

    const history = await readClosed([folder])
    assert.deepEqual(history.map(e => e.id), ['closed-last', 'answered-late', 'unanswered', 'answered'])
    assert.deepEqual(history.map(e => e.answer?.answer ?? null), ['Ship it', 'Hold it', null, 'Hold it'])
    assert.deepEqual((await readOpen([folder])).map(e => e.id), ['waiting', 'delivered'])
  }))

test("a folder that isn't there reads as empty and is not made", () =>
  withFolder(async parent => {
    const open = join(parent, 'one', 'decisions')
    assert.deepEqual(await readOpen([open]), [])
    await assert.rejects(stat(open), { code: 'ENOENT' })
    const closed = join(parent, 'two')
    assert.deepEqual(await readClosed([closed]), [])
    await assert.rejects(stat(closed), { code: 'ENOENT' })
  }))

test('a leading ~ in the setting is the home folder, and nothing else is', () => {
  const home = process.env.HOME
  process.env.HOME = '/Users/someone'
  try {
    assert.equal(folderOf('~/.claude/decisions'), '/Users/someone/.claude/decisions')
    assert.equal(folderOf('~'), '/Users/someone')
    assert.equal(folderOf('~other/decisions'), '~other/decisions')
    assert.equal(folderOf('/var/decisions/~/x'), '/var/decisions/~/x')
  } finally {
    process.env.HOME = home
  }
})

test('a setting that is not absolute once ~ is read falls back to the default folder, and says so', () => {
  const home = process.env.HOME
  process.env.HOME = '/Users/someone'
  try {
    const fallback = { folder: '/Users/someone/.claude/captain-log', refused: true }
    assert.deepEqual(folderFrom('/var/decisions'), { folder: '/var/decisions', refused: false })
    assert.deepEqual(folderFrom('~/x'), { folder: '/Users/someone/x', refused: false })
    assert.deepEqual(folderFrom('./x'), fallback)
    assert.deepEqual(folderFrom('x'), fallback)
    assert.deepEqual(folderFrom(''), fallback)
  } finally {
    process.env.HOME = home
  }
})

test("the default folder is the plugin's: the setting's default, the plugin's decisions_folder and DEFAULT_FOLDER", async () => {
  const manifest = JSON.parse(await readFile(PACKAGE, 'utf8'))
  const plugin = JSON.parse(await readFile(PLUGIN, 'utf8'))
  assert.equal(manifest.contributes.configuration.properties['captainLog.decisionsFolder'].default, DEFAULT_FOLDER)
  assert.equal(plugin.userConfig.decisions_folder.default, DEFAULT_FOLDER)
})

/** The text of the function `name` declares in `source`, from its declaration to its closing brace at line start. */
function functionIn(source: string, name: string): string | undefined {
  return new RegExp(`^export (?:async )?function ${name}\\b[\\s\\S]*?^}$`, 'm').exec(source)?.[0]
}

test("a project's folder is named from the root as the plugin's store names it", async () => {
  const named = "root.slice(root.lastIndexOf('/') + 1)"
  const own = functionIn(await readFile(STORE, 'utf8'), 'ownFolder')
  assert.ok(own?.includes(named), "the plugin's ownFolder names the folder another way")
  assert.ok(functionIn(await readFile(resolve(__dirname, '../../src/core/folder.ts'), 'utf8'), 'projectFolder')?.includes(named))
})

test("a project's folder is the main folder's child named as the last part of the project's root", () => {
  assert.equal(projectFolder('/Users/someone/.claude/captain-log', '/Users/someone/dev/My.App'), '/Users/someone/.claude/captain-log/My.App')
})

test('every project is a directory directly inside the main folder: one deeper, a file or a link is none, and a missing main folder has none', () =>
  withFolder(async main => {
    await mkdir(join(main, 'my-app', 'nested'), { recursive: true })
    await mkdir(join(main, 'other'))
    await writeFile(join(main, 'stray.json'), '{}')
    await symlink(join(main, 'my-app'), join(main, 'linked'))
    assert.deepEqual((await allFolders(main)).sort(), [join(main, 'my-app'), join(main, 'other')])
    const missing = join(main, 'none')
    assert.deepEqual(await allFolders(missing), [])
    await assert.rejects(stat(missing), { code: 'ENOENT' })
  }))

test('the reads span folders, each entry with the folder it was read from: waiting oldest first, history newest first', () =>
  withFolder(async main => {
    const [here, there] = [join(main, 'my-app'), join(main, 'other')]
    await mkdir(here)
    await mkdir(there)
    await writeDecisionFile(here, 'here-late', { raisedAt: '2026-11-28T11:00:00.000Z' })
    await writeDecisionFile(there, 'there-early', { raisedAt: '2026-11-28T07:00:00.000Z' })
    await writeDecisionFile(here, 'here-shut', { status: 'closed', closedAt: '2026-11-28T08:00:00.000Z' })
    await writeDecisionFile(there, 'there-shut', { status: 'closed', closedAt: '2026-11-28T09:00:00.000Z' })
    assert.deepEqual((await readOpen([here, there])).map(e => [e.id, e.folder]), [['there-early', there], ['here-late', here]])
    assert.deepEqual((await readClosed([here, there])).map(e => [e.id, e.folder]), [['there-shut', there], ['here-shut', here]])
  }))

test('the switch reads All projects only from scope "all" in shape 1 or no shape: no file, "project", a file that does not parse or one of another shape is This project', () =>
  withFolder(async folder => {
    assert.equal(await readScope(folder), 'project')
    await writeFile(join(folder, '.scope.json'), '{"shape":1,"scope":"all"}')
    assert.equal(await readScope(folder), 'all')
    await writeFile(join(folder, '.scope.json'), '{"shape":1,"scope":"project"}')
    assert.equal(await readScope(folder), 'project')
    await writeFile(join(folder, '.scope.json'), '{"scope":')
    assert.equal(await readScope(folder), 'project')
    // Written before shapes were recorded.
    await writeFile(join(folder, '.scope.json'), '{"scope":"all"}')
    assert.equal(await readScope(folder), 'all')
    for (const shape of ['2', 'null', '"1"']) {
      await writeFile(join(folder, '.scope.json'), `{"shape":${shape},"scope":"all"}`)
      assert.equal(await readScope(folder), 'project', `shape ${shape}`)
    }
  }))

test("the switch is written whole into its project's folder, made if it isn't there, and no temporary file is left", () =>
  withFolder(async main => {
    const folder = join(main, 'my-app')
    await writeScope(folder, 'all')
    assert.equal(await readFile(join(folder, '.scope.json'), 'utf8'), '{\n  "shape": 1,\n  "scope": "all"\n}\n')
    assert.equal(await readScope(folder), 'all')
    // A read under way holds the old file: a rename leaves it whole, where a write in place would change it under the
    // reader.
    const reader = await open(join(folder, '.scope.json'))
    try {
      await writeScope(folder, 'project')
      assert.equal(await reader.readFile('utf8'), '{\n  "shape": 1,\n  "scope": "all"\n}\n')
    } finally {
      await reader.close()
    }
    assert.equal(await readScope(folder), 'project')
    assert.deepEqual(await readdir(folder), ['.scope.json'])
  }))

test('switch writes in flight at once each use a temporary file of their own: every one lands, and none is left', () =>
  withFolder(async folder => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => writeScope(folder, i % 2 === 0 ? 'all' : 'project')))
    assert.deepEqual(await readdir(folder), ['.scope.json'])
  }))

test('the clear removes each closed decision, its answer and its claim from its own folder and nothing else; a file already gone, or a claim no close made, is no error', () =>
  withFolder(async main => {
    const [here, there] = [join(main, 'my-app'), join(main, 'other')]
    await mkdir(here)
    await mkdir(there)
    await writeDecisionFile(here, 'here-shut', { status: 'closed' })
    await writeAnswerFile(here, 'here-shut', 'Ship it', '2026-11-28T10:00:00.000Z')
    await writeClaimFile(here, 'here-shut')
    await writeDecisionFile(there, 'there-shut', { status: 'closed' })
    await writeDecisionFile(here, 'waiting')
    await writeAnswerFile(here, 'waiting', 'Hold it', '2026-11-28T10:00:00.000Z')
    // Claimed, and not yet marked closed: as a close caught between its claim and its write leaves it.
    await writeClaimFile(here, 'waiting')
    await writeFile(join(here, '.scope.json'), '{"shape":1,"scope":"all"}')
    const shut = await readClosed([here, there])
    await clearClosed(shut)
    assert.deepEqual((await readdir(here)).sort(), ['.scope.json', 'waiting.answer.json', 'waiting.closed.json', 'waiting.json'])
    assert.deepEqual(await readdir(there), [])
    await clearClosed(shut)
  }))

test("an entry's id is its file's name, not the id the file records, so the clear removes nothing outside its folder", () =>
  withFolder(async main => {
    const [here, there] = [join(main, 'my-app'), join(main, 'other')]
    await mkdir(here)
    await mkdir(there)
    await writeDecisionFile(here, 'shut', { status: 'closed', id: '../other/kept' })
    await writeDecisionFile(there, 'kept', { status: 'closed' })
    const entries = await readClosed([here])
    assert.deepEqual(entries.map(e => e.id), ['shut'])
    await clearClosed(entries)
    assert.deepEqual(await readdir(here), [])
    assert.deepEqual(await readdir(there), ['kept.json'])
  }))

test('the clear removes every answer and claim before any decision, one at a time: the first it cannot remove stops it, every decision kept', () =>
  withFolder(async folder => {
    await writeDecisionFile(folder, 'd1', { status: 'closed' })
    await writeDecisionFile(folder, 'd2', { status: 'closed' })
    await writeAnswerFile(folder, 'd2', 'Ship it', '2026-11-28T10:00:00.000Z')
    await writeClaimFile(folder, 'd2')
    await writeDecisionFile(folder, 'd3', { status: 'closed' })
    await writeAnswerFile(folder, 'd3', 'Hold it', '2026-11-28T10:00:00.000Z')
    await writeClaimFile(folder, 'd3')
    // A directory where d1's answer file would be: removing it without `recursive` fails, and the clear stops there,
    // before d3's answer and claim.
    await mkdir(join(folder, 'd1.answer.json'))
    const entries = [{ id: 'd2', folder }, { id: 'd1', folder }, { id: 'd3', folder }]
    await assert.rejects(clearClosed(entries), { code: 'ERR_FS_EISDIR' })
    assert.deepEqual((await readdir(folder)).sort(), [
      'd1.answer.json', 'd1.json', 'd2.json', 'd3.answer.json', 'd3.closed.json', 'd3.json',
    ])
  }))

test('a clear stopped at a decision file has removed every answer and claim it names first', () =>
  withFolder(async folder => {
    for (const id of ['d1', 'd2']) {
      await writeAnswerFile(folder, id, 'Ship it', '2026-11-28T10:00:00.000Z')
      await writeClaimFile(folder, id)
    }
    await writeDecisionFile(folder, 'd2', { status: 'closed' })
    // A directory where d1's decision file would be: the clear stops at the first decision it removes.
    await mkdir(join(folder, 'd1.json'))
    await assert.rejects(clearClosed([{ id: 'd1', folder }, { id: 'd2', folder }]), { code: 'ERR_FS_EISDIR' })
    assert.deepEqual((await readdir(folder)).sort(), ['d1.json', 'd2.json'])
  }))

test('a file with no shape, written before shapes were recorded, reads as shape 1; one of any other shape is skipped on its own', () =>
  withFolder(async folder => {
    /** A decision's file as a lane wrote it before shapes were recorded. */
    const unshaped = (id: string, fields: Partial<DecisionFile>) => {
      const { shape: _, ...file } = decisionFile(id, fields)
      return JSON.stringify(file)
    }
    await writeFile(join(folder, 'before.json'), unshaped('before', { raisedAt: '2026-11-28T07:00:00.000Z' }))
    await writeFile(join(folder, 'before.answer.json'), JSON.stringify({ answer: 'Hold it', answeredAt: '2026-11-28T10:00:00.000Z' }))
    await writeFile(join(folder, 'newer.json'), JSON.stringify({ ...decisionFile('newer'), shape: 2 }))
    await writeFile(join(folder, 'texted.json'), JSON.stringify({ ...decisionFile('texted'), shape: '1' }))
    await writeFile(join(folder, 'nulled.json'), JSON.stringify({ ...decisionFile('nulled'), shape: null }))
    // Its own file is known; only its answer, of another shape, is skipped.
    await writeDecisionFile(folder, 'kept')
    await writeFile(join(folder, 'kept.answer.json'), JSON.stringify({ shape: 2, answer: 'Ship it', answeredAt: '2026-11-28T10:00:00.000Z' }))
    await writeFile(join(folder, 'shut-before.json'), unshaped('shut-before', { status: 'closed' }))
    await writeFile(join(folder, 'shut-newer.json'), JSON.stringify({ ...decisionFile('shut-newer', { status: 'closed' }), shape: 2 }))

    assert.deepEqual((await readOpen([folder])).map(e => [e.id, e.shape, e.answer]), [
      ['before', 1, { shape: 1, answer: 'Hold it', answeredAt: '2026-11-28T10:00:00.000Z' }],
      ['kept', 1, null],
    ])
    assert.deepEqual((await readClosed([folder])).map(e => [e.id, e.shape]), [['shut-before', 1]])
  }))
