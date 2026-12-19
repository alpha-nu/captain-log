import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installServer } from '../server/install'
import { RULES, VIEWER } from '../server/tools'
import { withFolder } from './support'

const SERVER = join(__dirname, '../server/main.js')
const ROOT = '/projects/my-app'
const OPTIONS = [
  { label: 'Ship it', changes: 'It goes out today.' },
  { label: 'Hold it', changes: 'It waits a week.' },
]

type Answer = { result?: Record<string, unknown>; error?: { code: number } }

/** The server run as a session would run it, with `env` over this process's own, and a way to send it messages. */
function serve(command: string[], env: Record<string, string>) {
  const child = spawn(command[0]!, command.slice(1), { env: { ...process.env, ...env } })
  const waiting = new Map<number, (answer: Answer) => void>()
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line) as Answer & { id: number }
    waiting.get(message.id)?.(message)
  })
  let next = 1
  const send = (method: string, params?: unknown) =>
    new Promise<Answer>(resolve => {
      const id = next++
      waiting.set(id, resolve)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  const call = async (name: string, args: unknown) => {
    const { result } = await send('tools/call', { name, arguments: args })
    const { content, isError } = result as { content: { text: string }[]; isError: boolean }
    return { text: content[0]!.text, isError }
  }
  return { send, call, stop: () => child.kill() }
}

/** A session in project ROOT, with no plugin in its settings, on the main folder `main`. */
async function session(main: string, sessionId: string) {
  const config = join(main, '..', 'config')
  await mkdir(config, { recursive: true })
  return serve([process.execPath, SERVER, main], {
    CLAUDE_CONFIG_DIR: config,
    CLAUDE_PROJECT_DIR: ROOT,
    CLAUDE_CODE_SESSION_ID: sessionId,
  })
}

/** Runs a waiting command as the session's background shell would, and resolves with what it printed once it ends. */
function run(command: string): { ended: Promise<string>; isRunning: () => boolean } {
  const child = spawn('sh', ['-c', command])
  let out = ''
  let running = true
  child.stdout.on('data', chunk => (out += String(chunk)))
  return { ended: new Promise(resolve => child.on('exit', () => ((running = false), resolve(out)))), isRunning: () => running }
}

test('a session asks, waits in the background, and once the owner answers lists, closes and is told to record', async () => {
  await withFolder(async dir => {
    const main = join(dir, 'decisions')
    const s = await session(main, 'S1')
    try {
      assert.equal((await s.send('server/discover')).error?.code, -32601)
      const started = await s.send('initialize', { protocolVersion: '2025-11-25', capabilities: {} })
      assert.equal(started.result?.instructions, RULES)
      const { tools } = (await s.send('tools/list')).result as { tools: { name: string }[] }
      assert.deepEqual(tools.map(t => t.name), ['raise_decision', 'close_decision', 'list_decisions'])

      const raised = await s.call('raise_decision', { lane: 'backend', question: 'Ship?', options: OPTIONS, recommended: 'Ship it' })
      const id = /^Raised decision ([A-Za-z0-9-]+) for lane backend\.\n\n/.exec(raised.text)?.[1]
      assert.ok(id, raised.text)
      const folder = join(main, 'my-app')
      assert.equal(JSON.parse(await readFile(join(folder, `${id}.json`), 'utf8')).sessionId, 'S1')

      const waiting = run(raised.text.split('\n').at(-1)!)
      await new Promise(resolve => setTimeout(resolve, 300))
      assert.equal(waiting.isRunning(), true)
      const answered = { shape: 1, answer: 'Hold it', answeredAt: '2026-12-13T10:00:00.000Z' }
      await writeFile(join(folder, `${id}.answer.json`), JSON.stringify(answered))
      assert.equal(await waiting.ended, `Captain's Log: decision ${id} is answered or closed. Call list_decisions.\n`)

      const listed = await s.call('list_decisions', { lane: 'backend' })
      assert.match(listed.text, new RegExp(`^Lane backend has 1 decision in this project that isn't closed:\n\n1\\. ${id}, raised `))
      assert.match(listed.text, /\n {3}Answered 2026-12-13T10:00:00\.000Z: "Hold it"$/)

      const closed = await s.call('close_decision', { id, lane: 'backend' })
      assert.match(closed.text, new RegExp(`^Closed decision ${id}\\. You closed it first, so you record the answer\\.`))
      assert.equal(JSON.parse(await readFile(join(folder, `${id}.closed.json`), 'utf8')).sessionId, 'S1')
      assert.equal(JSON.parse(await readFile(join(folder, `${id}.json`), 'utf8')).status, 'closed')
    } finally {
      s.stop()
    }
  })
})

test('a decision may name no recommended option; one naming none of its options is refused', async () => {
  await withFolder(async dir => {
    const main = join(dir, 'decisions')
    const s = await session(main, 'S1')
    try {
      await s.send('initialize', { protocolVersion: '2025-11-25', capabilities: {} })
      const raised = await s.call('raise_decision', { lane: 'backend', question: 'Ship?', options: OPTIONS })
      const id = /^Raised decision ([A-Za-z0-9-]+) for lane backend\.\n\n/.exec(raised.text)?.[1]
      assert.ok(id, raised.text)
      assert.equal('recommended' in JSON.parse(await readFile(join(main, 'my-app', `${id}.json`), 'utf8')), false)
      const stray = await s.call('raise_decision', { lane: 'backend', question: 'Ship?', options: OPTIONS, recommended: 'Neither' })
      assert.equal(stray.isError, true)
      assert.match(stray.text, /^"Neither" isn't one of the options' labels/)
    } finally {
      s.stop()
    }
  })
})

test('a waiting command ends when its decision is closed without an answer', async () => {
  await withFolder(async dir => {
    const main = join(dir, 'decisions')
    const s = await session(main, 'S1')
    try {
      const raised = await s.call('raise_decision', { lane: 'backend', question: 'Ship?', options: OPTIONS, recommended: 'Ship it' })
      const id = /decision ([A-Za-z0-9-]+)/.exec(raised.text)![1]!
      const waiting = run(raised.text.split('\n').at(-1)!)
      await new Promise(resolve => setTimeout(resolve, 300))
      assert.equal(waiting.isRunning(), true)
      await s.call('close_decision', { id, lane: 'backend' })
      assert.equal(await waiting.ended, `Captain's Log: decision ${id} is answered or closed. Call list_decisions.\n`)
    } finally {
      s.stop()
    }
  })
})

test("a second session's close finds the first one's claim and is told not to record", async () => {
  await withFolder(async dir => {
    const main = join(dir, 'decisions')
    const first = await session(main, 'S1')
    const second = await session(main, 'S2')
    try {
      const raised = await first.call('raise_decision', { lane: 'backend', question: 'Ship?', options: OPTIONS, recommended: 'Ship it' })
      const id = /decision ([A-Za-z0-9-]+)/.exec(raised.text)![1]!
      await first.call('close_decision', { id, lane: 'backend' })
      const late = await second.call('close_decision', { id, lane: 'backend' })
      assert.deepEqual(late, {
        text: `Decision ${id} was already closed by another session of lane backend, which records the answer. Don't record it again.`,
        isError: true,
      })
    } finally {
      first.stop()
      second.stop()
    }
  })
})

test('with the plugin enabled, the server offers no tools and says why', async () => {
  await withFolder(async dir => {
    const config = join(dir, 'config')
    await mkdir(config)
    await writeFile(join(config, 'settings.json'), JSON.stringify({ enabledPlugins: { 'captain-log@captain-log': true } }))
    const s = serve([process.execPath, SERVER, join(dir, 'decisions')], { CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: ROOT })
    try {
      assert.equal((await s.send('initialize', { protocolVersion: '2025-11-25' })).result?.instructions, VIEWER)
      assert.deepEqual((await s.send('tools/list')).result, { tools: [] })
    } finally {
      s.stop()
    }
  })
})

test("the copy in the extension's storage runs from its launcher, on the main folder the launcher names", async () => {
  await withFolder(async dir => {
    const main = join(dir, 'decisions')
    const launcher = await installServer(join(__dirname, '..'), join(dir, 'storage'), process.execPath, main)
    assert.ok(existsSync(launcher))
    const s = serve([launcher], { CLAUDE_CONFIG_DIR: join(dir, 'none'), CLAUDE_PROJECT_DIR: ROOT })
    try {
      assert.equal((await s.send('initialize', { protocolVersion: '2025-11-25' })).result?.instructions, RULES)
      await s.call('raise_decision', { lane: 'backend', question: 'Ship?', options: OPTIONS, recommended: 'Ship it' })
      assert.ok(existsSync(join(main, 'my-app')))
    } finally {
      s.stop()
    }
  })
})
