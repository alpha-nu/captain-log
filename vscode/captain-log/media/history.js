// @ts-check
/**
 * The HISTORY view's page. It draws the model the extension posts with DOM calls, every text set as `textContent`, so a
 * decision's words are always drawn as text and never read as markup. Nothing on a card can be pressed: the only
 * controls are Newer and Older, which ask the extension for the page either side. It sends `ready` once loaded.
 */
;(function () {
  /** @typedef {import('../src/core/history').HistoryModel} HistoryModel */
  /** @typedef {import('../src/core/history').HistoryCard} HistoryCard */
  /** @typedef {import('../src/core/history').HistoryMessage} HistoryMessage */

  /** @type {VsCodeApi<HistoryMessage>} */
  const vscode = acquireVsCodeApi()
  const list = /** @type {HTMLElement} */ (document.getElementById('list'))

  /** The page drawn last: a model for another page brings the list back to its top. @type {number | null} */
  let drawnPage = null
  /**
   * The model drawn last, as JSON: a model that changed nothing, as after another lane's write, leaves the page as it
   * is, so a text being selected to copy stays selected. @type {string | null}
   */
  let drawn = null

  /**
   * @template {keyof HTMLElementTagNameMap} K
   * @param {K} tag
   * @param {string} className
   * @param {string} [text]
   * @returns {HTMLElementTagNameMap[K]}
   */
  function el(tag, className, text) {
    const node = document.createElement(tag)
    if (className !== '') node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }

  /**
   * One closed decision, read-only: who asked, from where and when, the question, then how it closed, straight under it.
   * @param {HistoryCard} card
   */
  function cardOf(card) {
    const node = el('article', 'card')
    const meta = el('div', 'meta')
    meta.append(el('span', 'chip', card.lane), el('span', 'place', card.place))
    const asked = el('div', 'asked')
    asked.append(meta, el('p', 'question', card.question))
    const record = el('div', 'record')
    record.append(el('p', card.isAnswered ? 'outcome given' : 'outcome', card.outcome), el('p', 'detail', card.detail))
    node.append(asked, record)
    return node
  }

  /**
   * A button for the page either side.
   * @param {'newer' | 'older'} type
   * @param {string} label
   */
  function turnOf(type, label) {
    const button = el('button', 'secondary', label)
    button.type = 'button'
    button.dataset.focus = type
    button.addEventListener('click', () => vscode.postMessage({ type }))
    return button
  }

  /**
   * Past one page: which are shown, then Newer and Older at the row's right end, each only where there's a page to go to.
   * @param {HistoryModel} m
   * @returns {HTMLElement[]}
   */
  function footerOf(m) {
    if (m.footer === null) return []
    const row = el('footer', 'pages')
    const turns = el('div', 'turns')
    if (m.footer.hasNewer) turns.append(turnOf('newer', m.words.newer))
    if (m.footer.hasOlder) turns.append(turnOf('older', m.words.older))
    row.append(el('span', 'range', m.footer.caption), turns)
    return [row]
  }

  /**
   * Which button has the focus, so a redraw puts it back.
   * @returns {string | undefined}
   */
  function focusNow() {
    const active = document.activeElement
    return active instanceof HTMLButtonElement ? active.dataset.focus : undefined
  }

  /**
   * Puts the focus back on the button a redraw found it on, only while the page has the keyboard: a redraw never takes
   * it from the editor. A button now gone, as Older on the last page, hands the focus to the one left.
   * @param {string | undefined} focus
   */
  function refocus(focus) {
    if (!document.hasFocus()) return
    if (focus === undefined) return
    const buttons = /** @type {HTMLButtonElement[]} */ ([...list.querySelectorAll('button[data-focus]')])
    const target = buttons.find(button => button.dataset.focus === focus) ?? buttons[0]
    if (target !== undefined) target.focus({ preventScroll: true })
  }

  /** @param {HistoryModel} m */
  function render(m) {
    const json = JSON.stringify(m)
    if (json === drawn) return
    drawn = json
    const focus = focusNow()
    const isTurned = drawnPage !== null && m.page !== drawnPage
    list.replaceChildren(...(m.empty === null ? [] : [el('p', 'empty', m.empty)]), ...m.cards.map(cardOf), ...footerOf(m))
    drawnPage = m.page
    // Another page starts at its newest card.
    if (isTurned) window.scrollTo({ top: 0 })
    refocus(focus)
  }

  window.addEventListener('message', event => {
    /** @type {import('../src/core/history').ToHistoryPage} */
    const message = event.data
    if (message.type === 'model') render(message.model)
  })

  vscode.postMessage({ type: 'ready' })
})()
