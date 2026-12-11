import type { EngineInterface as Dollar } from 'claude-code'
import { refresh } from './delivery'
import { afterRead } from './pane'
import { allFolders } from './store'
import type { Settings } from './store'

/**
 * One read of every project's folder, then the pane's update from it: the status line, and a hidden pane reopened for what waits.
 * Each failure is logged on its own: a timer has no caller to tell, and a tool's decision is already written, so a
 * failed read must not report the raise or close as failed. A tool reads with `deliver` false: the engine refuses a
 * turn asked for from inside a tool call.
 */
export async function readNow($: Dollar, settings: Settings, deliver = true): Promise<void> {
  try {
    await refresh($, await allFolders($, settings), deliver)
  } catch (error) {
    $.ui.log(`captain-log: reading the decisions folders failed: ${String(error)}`)
  }
  try {
    await afterRead($)
  } catch (error) {
    $.ui.log(`captain-log: updating the pane after a read failed: ${String(error)}`)
  }
}
