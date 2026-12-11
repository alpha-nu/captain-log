/**
 * What VS Code gives a webview's page (extension-guides/webview): its one handle to the extension, taken once per load,
 * and a state kept while the view is hidden. Types the page scripts; nothing here is emitted.
 */

/** The handle, typed by the messages its page sends, so no page type-checks another page's messages. */
interface VsCodeApi<M> {
  postMessage(message: M): void
  getState(): unknown
  setState(state: unknown): void
}

/**
 * Each page names its own messages on its constant, `/** @type {VsCodeApi<Message>} *\/ const vscode = acquireVsCodeApi()`;
 * a page that names none can post nothing.
 */
declare function acquireVsCodeApi<M = never>(): VsCodeApi<M>
