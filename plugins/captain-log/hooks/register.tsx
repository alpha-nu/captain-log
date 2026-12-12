import type { Register } from 'claude-code'
import { READ_EVERY_MS } from './delivery'
import { registerPane, startPane } from './pane'
import { readNow } from './read'
import { pinProject } from './store'
import type { Settings } from './store'
import { registerTools, serveTools } from './tools'

/**
 * The Captain's Log plugin, wired in one place: the decision files, the tools
 * that raise, close and list decisions, and the delivery of an answer
 * (backend's), then the pane that shows them (frontend's).
 */
export const register: Register = (on, options) => {
  const settings: Settings = { decisionsFolder: String(options.decisions_folder) }

  // The plugin's one `session.start` hook: a plugin may hook it only once
  // without a matcher, so the pane's start is called from here.
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await registerTools($)
    // The project's root is pinned here, at the session's start, before anything can move it.
    await pinProject($)
    // Read on timers, never inside this hook: a delivery asks for a turn, which
    // the session's start must not wait on. Timers stop when the module reloads,
    // and a reload runs `session.start` again.
    $.clock.after(0, () => void readNow($, settings))
    $.clock.every(READ_EVERY_MS, () => void readNow($, settings))
    await startPane($)
    return started
  })
  serveTools(on, settings)

  registerPane(on, options)
}
