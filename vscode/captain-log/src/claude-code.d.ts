/**
 * The one name the plugin's contract (`plugins/captain-log/types/index.d.ts`) takes from the Claude Code engine's
 * types: `Shaped`, in its `declare module 'claude-code'` block. The extension imports that contract for the file
 * shapes alone and never reads the plugin's state, so `Shaped<T>` is `T` here.
 */
declare module 'claude-code' {
  type Shaped<T> = T
}
