import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ALLOW, NO_ANSWER, connect, connectionOf, disconnect } from '../core/connect'
import { installServer } from '../server/install'
import { withFolder } from './support'

/** A stand-in for Claude Code's `claude`: `mcp add-json` and `mcp remove` on `.claude.json` in its working folder. */
async function fakeClaude(dir: string): Promise<string> {
  const script = join(dir, 'fake-claude.js')
  await writeFile(
    script,
    `const fs = require('node:fs')
const [, , , , , , name, json] = process.argv
let file = {}
try { file = JSON.parse(fs.readFileSync('.claude.json', 'utf8')) } catch {}
const servers = file.mcpServers ?? {}
if (process.argv[3] === 'add-json') {
  if (servers[name]) { console.error('MCP server ' + name + ' already exists in user config'); process.exit(1) }
  servers[name] = JSON.parse(json)
} else delete servers[name]
fs.writeFileSync('.claude.json', JSON.stringify({ ...file, mcpServers: servers }))
`,
  )
  const claude = join(dir, 'claude')
  await writeFile(claude, `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`)
  await chmod(claude, 0o755)
  return claude
}

test('Connect adds the entry and the allow rule once the server answers, and Disconnect takes out both alone', async () => {
  await withFolder(async dir => {
    const home = join(dir, 'home')
    await mkdir(join(home, '.claude'), { recursive: true })
    const settings = { model: 'opus', permissions: { allow: ['Bash(ls:*)'], deny: ['Read(.env)'] } }
    await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify(settings))
    const claude = await fakeClaude(dir)
    const launcher = await installServer(join(__dirname, '..'), join(dir, 'storage'), process.execPath, join(dir, 'decisions'))

    await connect(claude, home, launcher)
    assert.deepEqual(await connectionOf(home), { isConnected: true, isPluginOn: false })
    const entry = JSON.parse(await readFile(join(home, '.claude.json'), 'utf8')).mcpServers['captain-log']
    assert.deepEqual(entry, { type: 'stdio', command: launcher, alwaysLoad: true })
    const connected = JSON.parse(await readFile(join(home, '.claude', 'settings.json'), 'utf8'))
    assert.deepEqual(connected, { ...settings, permissions: { ...settings.permissions, allow: ['Bash(ls:*)', ALLOW] } })

    await disconnect(claude, home)
    assert.deepEqual(await connectionOf(home), { isConnected: false, isPluginOn: false })
    assert.deepEqual(JSON.parse(await readFile(join(home, '.claude', 'settings.json'), 'utf8')), settings)
  })
})

test("when the server doesn't answer, Connect takes both changes back out and says why", async () => {
  await withFolder(async dir => {
    const home = join(dir, 'home')
    await mkdir(home)
    const claude = await fakeClaude(dir)
    await assert.rejects(connect(claude, home, '/usr/bin/true'), new Error(NO_ANSWER))
    assert.deepEqual(await connectionOf(home), { isConnected: false, isPluginOn: false })
    const settings = JSON.parse(await readFile(join(home, '.claude', 'settings.json'), 'utf8'))
    assert.deepEqual(settings.permissions.allow, [])
  })
})
