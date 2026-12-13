import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

/** The tool server's name in Claude Code's settings, the plugin's own, so the tools keep the plugin's names. */
export const SERVER = 'captain-log'
/** The allow rule Connect adds: every tool of the server runs without asking. */
export const ALLOW = `mcp__${SERVER}__*`

/** Claude Code's file of MCP servers in the home folder `home`: Connect's entry is in its `mcpServers` (measured). */
const serversFile = (home: string) => join(home, '.claude.json')
/** Claude Code's user settings in the home folder `home`: the allow rule, and which plugins are on. */
const settingsFile = (home: string) => join(home, '.claude', 'settings.json')

async function readJson(path: string): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
}

/** Whether Connect's entry is in Claude Code's settings, and whether the plugin is on there as well. */
export async function connectionOf(home: string): Promise<{ isConnected: boolean; isPluginOn: boolean }> {
  const servers = (await readJson(serversFile(home)).catch(() => ({}))) as { mcpServers?: Record<string, unknown> }
  const settings = (await readJson(settingsFile(home)).catch(() => ({}))) as { enabledPlugins?: Record<string, unknown> }
  return {
    isConnected: servers.mcpServers?.[SERVER] !== undefined,
    isPluginOn: Object.entries(settings.enabledPlugins ?? {}).some(([name, on]) => name.startsWith(`${SERVER}@`) && on),
  }
}

/** Claude Code's `claude` command: the one on the PATH, else the one bundled in Anthropic's extension at `bundledIn`. */
export function claudeCommand(bundledIn: string | undefined): string | undefined {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir !== '' && existsSync(join(dir, 'claude'))) return join(dir, 'claude')
  }
  const bundled = bundledIn === undefined ? undefined : join(bundledIn, 'resources', 'native-binary', 'claude')
  return bundled !== undefined && existsSync(bundled) ? bundled : undefined
}

function run(command: string[], home: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command[0]!, command.slice(1), { cwd: home, timeout: 30_000 }, (error, _stdout, stderr) => {
      if (error === null) resolve()
      else reject(new Error(`${command.slice(1, 3).join(' ')} failed: ${stderr.trim() || error.message}`))
    })
  })
}

/** Adds or takes out the allow rule in the user settings, leaving everything else in the file as it is. */
async function allow(home: string, isOn: boolean): Promise<void> {
  const path = settingsFile(home)
  const settings = await readJson(path)
  const permissions = (settings.permissions ?? {}) as { allow?: unknown[] }
  const rules = permissions.allow ?? []
  if (rules.includes(ALLOW) === isOn) return
  const next = isOn ? [...rules, ALLOW] : rules.filter(rule => rule !== ALLOW)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify({ ...settings, permissions: { ...permissions, allow: next } }, null, 2)}\n`)
}

/** Starts the server as Claude Code will, from the entry in its settings, and says whether it answers within 5 s. */
async function answers(home: string): Promise<boolean> {
  const servers = (await readJson(serversFile(home))) as { mcpServers?: Record<string, { command?: string; args?: string[] }> }
  const entry = servers.mcpServers?.[SERVER]
  if (entry?.command === undefined) return false
  const child = spawn(entry.command, entry.args ?? [], { stdio: ['pipe', 'pipe', 'ignore'] })
  try {
    return await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), 5_000)
      child.on('error', () => resolve(false))
      child.on('exit', () => resolve(false))
      createInterface({ input: child.stdout! }).on('line', line => {
        clearTimeout(timer)
        try {
          resolve((JSON.parse(line) as { result?: { serverInfo?: { name?: string } } }).result?.serverInfo?.name === SERVER)
        } catch {
          resolve(false)
        }
      })
      child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })}\n`)
    })
  } finally {
    child.kill()
  }
}

/** Why Connect failed when its own check did, in C3's words. */
export const NO_ANSWER = "its tool server didn’t answer the check"

/**
 * Connect: adds the server's entry for every project, running `launcher`, with Claude Code's own `claude`, then the
 * allow rule, then checks both took and the server answers. On any failure it takes both back out and throws, so
 * nothing is left half done.
 */
export async function connect(claude: string, home: string, launcher: string): Promise<void> {
  const entry = { type: 'stdio', command: launcher, alwaysLoad: true }
  try {
    await run([claude, 'mcp', 'add-json', '--scope', 'user', SERVER, JSON.stringify(entry)], home)
    await allow(home, true)
    if (!(await answers(home))) throw new Error(NO_ANSWER)
  } catch (error) {
    await run([claude, 'mcp', 'remove', '--scope', 'user', SERVER], home).catch(() => undefined)
    await allow(home, false).catch(() => undefined)
    throw error
  }
}

/** Disconnect: takes out the server's entry and the allow rule. */
export async function disconnect(claude: string, home: string): Promise<void> {
  await run([claude, 'mcp', 'remove', '--scope', 'user', SERVER], home)
  await allow(home, false)
}
