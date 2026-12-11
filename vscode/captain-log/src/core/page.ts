import { randomBytes } from 'node:crypto'

/** A new nonce for each load of the page: the one script it runs carries it. */
export function nonceOf(): string {
  return randomBytes(16).toString('hex')
}

/**
 * The page's content security policy: nothing by default, the stylesheet from the webview's own resource origin, and
 * only the script carrying this load's nonce. No inline style or script, and no `on…` attribute, runs.
 */
export function cspOf(cspSource: string, nonce: string): string {
  return `default-src 'none'; style-src ${cspSource}; script-src 'nonce-${nonce}';`
}

/** `text` inside a double-quoted HTML attribute, or as an element's text. */
function attribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/**
 * A view's page, the ANSWER view's or the HISTORY view's: its title, its policy, its stylesheet and script by their
 * webview URIs, and an empty list the script fills. No decision's text is in it: the script draws those as text from
 * the model the extension posts.
 */
export function pageOf(page: { title: string; cspSource: string; nonce: string; script: string; style: string }): string {
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    `<meta http-equiv="Content-Security-Policy" content="${attribute(cspOf(page.cspSource, page.nonce))}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `<link rel="stylesheet" href="${attribute(page.style)}">`,
    `<title>${attribute(page.title)}</title>`,
    '</head>',
    '<body>',
    '<main id="list" class="list"></main>',
    `<script nonce="${attribute(page.nonce)}" src="${attribute(page.script)}"></script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}
