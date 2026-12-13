import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { DEFAULT_FOLDER, folderOf } from '../core/folder'
import { RULES, TOOLS, VIEWER, close, list, raise } from './tools'
import type { Context, Reply } from './tools'

/**
 * The extension's tool server, for sessions without the plugin: MCP over stdin and stdout, one JSON message a line.
 * It reads nothing until asked, since `claude mcp list` starts it. Its one argument is the main decisions folder.
 */

type Message = { id?: number | string; method?: string; params?: Record<string, unknown> }

/** Whether the plugin is enabled in the user's settings: then its tools serve the session, under the same names. */
function pluginEnabled(): boolean {
  try {
    const dir = process.env.CLAUDE_CONFIG_DIR ?? `${homedir()}/.claude`
    const enabled = (JSON.parse(readFileSync(`${dir}/settings.json`, 'utf8')) as { enabledPlugins?: Record<string, unknown> })
      .enabledPlugins
    return Object.entries(enabled ?? {}).some(([name, on]) => name.startsWith('captain-log@') && on === true)
  } catch {
    return false
  }
}

function context(): Context {
  return {
    main: folderOf(process.argv[2] ?? DEFAULT_FOLDER),
    root: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
    sessionId: process.env.CLAUDE_CODE_SESSION_ID ?? '',
    now: () => new Date(),
  }
}

async function call(name: string, input: Record<string, unknown>): Promise<Reply> {
  const ctx = context()
  try {
    if (name === 'raise_decision') return await raise(ctx, input as Parameters<typeof raise>[1])
    if (name === 'close_decision') return await close(ctx, input as Parameters<typeof close>[1])
    if (name === 'list_decisions') return await list(ctx, input as Parameters<typeof list>[1])
    return { text: `No tool ${name}.`, isError: true }
  } catch (error) {
    return { text: `${name} failed: ${String(error)}`, isError: true }
  }
}

/** The answer to one message, or null for a notification. */
export async function answer(message: Message): Promise<unknown> {
  if (message.id === undefined) return null
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: message.id, result })
  const viewer = pluginEnabled()
  switch (message.method) {
    case 'initialize':
      return reply({
        protocolVersion: message.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: 'captain-log', version: '0.1.0' },
        instructions: viewer ? VIEWER : RULES,
      })
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: viewer ? [] : TOOLS })
    case 'tools/call': {
      const { name, arguments: input } = (message.params ?? {}) as { name?: string; arguments?: Record<string, unknown> }
      const { text, isError } = await call(String(name), input ?? {})
      return reply({ content: [{ type: 'text', text }], isError })
    }
    case 'prompts/list':
      return reply({ prompts: viewer ? [] : [{ name: 'decisions', description: "How to ask the owner through the Captain's Log." }] })
    case 'prompts/get':
      return reply({ messages: [{ role: 'user', content: { type: 'text', text: RULES } }] })
    default:
      return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } }
  }
}

if (require.main === module) {
  createInterface({ input: process.stdin }).on('line', line => {
    let message: Message
    try {
      message = JSON.parse(line) as Message
    } catch {
      return
    }
    void answer(message).then(out => {
      if (out !== null) process.stdout.write(`${JSON.stringify(out)}\n`)
    })
  })
}
