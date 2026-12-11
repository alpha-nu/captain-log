import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cspOf, nonceOf, pageOf } from '../core/page'

const SOURCE = 'https://file+.vscode-resource.vscode-cdn.net'

test('the page runs only its own stylesheet and the one script carrying the nonce', () => {
  assert.equal(cspOf(SOURCE, 'abc123'), `default-src 'none'; style-src ${SOURCE}; script-src 'nonce-abc123';`)
  const html = pageOf({
    title: 'Answer',
    cspSource: SOURCE,
    nonce: 'abc123',
    script: `${SOURCE}/media/answer.js`,
    style: `${SOURCE}/media/answer.css`,
  })
  assert.ok(html.includes('<title>Answer</title>'))
  const history = pageOf({
    title: 'History',
    cspSource: SOURCE,
    nonce: 'abc123',
    script: `${SOURCE}/media/history.js`,
    style: `${SOURCE}/media/history.css`,
  })
  assert.ok(history.includes('<title>History</title>'))
  assert.deepEqual(history.match(/<script[^>]*>/g), [`<script nonce="abc123" src="${SOURCE}/media/history.js">`])
  assert.deepEqual(history.match(/<link[^>]*>/g), [`<link rel="stylesheet" href="${SOURCE}/media/history.css">`])
  assert.ok(
    html.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${SOURCE}; script-src 'nonce-abc123';">`),
  )
  assert.deepEqual(html.match(/<script[^>]*>/g), [`<script nonce="abc123" src="${SOURCE}/media/answer.js">`])
  assert.deepEqual(html.match(/<link[^>]*>/g), [`<link rel="stylesheet" href="${SOURCE}/media/answer.css">`])
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, 'no inline style and no inline handler')
})

test('each load takes a new nonce', () => {
  const nonces = new Set(Array.from({ length: 100 }, nonceOf))
  assert.equal(nonces.size, 100)
  for (const nonce of nonces) assert.match(nonce, /^[0-9a-f]{32}$/)
})
