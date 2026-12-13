import { chmod, copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The built files the server runs on, as paths under the extension's `out` folder. */
const FILES = ['server/main.js', 'server/tools.js', 'core/folder.js']

/**
 * Copies the server into `storage`, the extension's own storage folder, which outlives each version's install folder,
 * and writes a launcher there that runs it on `node`, VS Code's own binary run as Node, on the main folder `main`.
 * Called at each start and when the folder setting changes, so the copy is always this version's and the folder the
 * setting's. Returns the launcher's path, the command Connect writes.
 */
export async function installServer(out: string, storage: string, node: string, main: string): Promise<string> {
  for (const file of FILES) {
    await mkdir(join(storage, 'server', file, '..'), { recursive: true })
    await copyFile(join(out, file), join(storage, 'server', file))
  }
  const quoted = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`
  const launcher = join(storage, 'captain-log-server')
  await writeFile(
    launcher,
    `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quoted(node)} ${quoted(join(storage, 'server', 'server/main.js'))} ${quoted(main)}\n`,
  )
  await chmod(launcher, 0o755)
  return launcher
}
