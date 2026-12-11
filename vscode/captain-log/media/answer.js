// @ts-check
/**
 * The ANSWER view's page. It draws the model the extension posts with DOM calls, every text set as `textContent`, so a
 * decision's words are always drawn as text and never read as markup. It sends `ready` once loaded, `option` for a
 * button and `typed` for Enter in the field, and keeps a card's buttons and field disabled while its press is under way.
 */
;(function () {
  /** @typedef {import('../src/core/cards').Model} Model */
  /** @typedef {import('../src/core/cards').Card} Card */
  /** @typedef {import('../src/core/cards').Message} Message */
  /** @typedef {{ id: string, part: string | undefined, start: number | null, end: number | null }} Focus */

  /** @type {VsCodeApi<Message>} */
  const vscode = acquireVsCodeApi()
  const list = /** @type {HTMLElement} */ (document.getElementById('list'))

  /** @type {Model | null} */
  let model = null
  /** Cards drawn last, by decision id. @type {Map<string, HTMLElement>} */
  let cards = new Map()
  /** Decisions with a press under way: their controls stay disabled until the extension says it's done. @type {Set<string>} */
  const pending = new Set()
  /** Words typed and not sent, by decision id, kept across redraws and while the view is hidden. */
  const drafts = draftsKept()

  /** @returns {Record<string, string>} */
  function draftsKept() {
    const state = vscode.getState()
    /** @type {Record<string, string>} */
    const kept = {}
    if (typeof state !== 'object' || state === null || !('drafts' in state)) return kept
    const { drafts } = /** @type {{ drafts: unknown }} */ (state)
    if (typeof drafts !== 'object' || drafts === null) return kept
    for (const [id, text] of Object.entries(drafts)) if (typeof text === 'string') kept[id] = text
    return kept
  }

  function keepDrafts() {
    vscode.setState({ drafts })
  }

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

  /** @param {Model} m */
  function headingOf(m) {
    const row = el('header', 'heading')
    const titled = el('div', 'titled')
    titled.append(el('h1', 'title', m.words.title))
    row.append(titled)
    if (m.heading.count > 0) {
      titled.append(el('span', 'count', String(m.heading.count)))
      row.append(el('span', 'lanes', m.heading.lanes))
    }
    return row
  }

  /**
   * The options: the recommended one framed with its tag, then the others, a thin line between each two of them.
   * @param {Card} card
   * @param {Model['words']} words
   * @param {boolean} isPending
   */
  function optionsOf(card, words, isPending) {
    const box = el('div', 'options')
    let isAfterOther = false
    for (const option of card.options) {
      if (!option.isRecommended && isAfterOther) box.append(el('hr', 'divider'))
      const row = el('div', option.isRecommended ? 'option pick' : 'option')
      const press = el('div', 'press')
      const button = el('button', option.isRecommended ? 'primary' : 'secondary', option.label)
      button.type = 'button'
      button.disabled = isPending
      button.dataset.focus = `option:${option.fileIndex}`
      button.addEventListener('click', () => send(card.id, option.message))
      press.append(button)
      if (option.isRecommended) press.append(el('span', 'tag', words.recommended))
      row.append(press, el('p', 'changes', option.changes))
      box.append(row)
      if (!option.isRecommended) isAfterOther = true
    }
    return box
  }

  /**
   * The typed answer: Enter sends it, unless it's blank.
   * @param {Card} card
   * @param {Model['words']} words
   * @param {boolean} isPending
   */
  function fieldOf(card, words, isPending) {
    const field = el('div', 'typed')
    const input = el('input', '')
    input.type = 'text'
    input.placeholder = words.placeholder
    input.value = drafts[card.id] ?? ''
    input.disabled = isPending
    input.dataset.focus = 'typed'
    input.addEventListener('input', () => {
      drafts[card.id] = input.value
      keepDrafts()
    })
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return
      event.preventDefault()
      if (input.value.trim() !== '') send(card.id, { type: 'typed', id: card.id, text: input.value })
    })
    field.append(input, el('span', 'hint', words.send))
    return field
  }

  /**
   * One card: who asks, from where and when, the question, then its options and field while it waits, or its answer.
   * @param {Card} card
   * @param {Model['words']} words
   */
  function cardOf(card, words) {
    const node = el('article', 'card')
    node.dataset.card = card.id
    node.dataset.state = card.state
    node.tabIndex = -1
    const isPending = pending.has(card.id)
    if (isPending) node.setAttribute('aria-busy', 'true')
    const meta = el('div', 'meta')
    meta.append(el('span', 'chip', card.lane), el('span', 'place', card.place))
    const asked = el('div', 'asked')
    asked.append(meta, el('p', 'question', card.question))
    node.append(asked)
    if (card.state === 'waiting') {
      node.append(optionsOf(card, words, isPending), fieldOf(card, words, isPending))
      return node
    }
    const answer = el('div', 'answer')
    if (card.said !== null) answer.append(el('p', 'said', card.said))
    if (card.note !== null) answer.append(el('p', 'note', card.note))
    node.append(answer)
    return node
  }

  /**
   * Where the focus is, by card and control, so a redraw puts it back.
   * @returns {Focus | null}
   */
  function focusNow() {
    const active = document.activeElement
    if (!(active instanceof HTMLElement)) return null
    const card = active.closest('[data-card]')
    if (!(card instanceof HTMLElement) || card.dataset.card === undefined) return null
    const isInput = active instanceof HTMLInputElement
    return {
      id: card.dataset.card,
      part: active.dataset.focus,
      start: isInput ? active.selectionStart : null,
      end: isInput ? active.selectionEnd : null,
    }
  }

  /**
   * Puts the focus back where a redraw found it, only while the page has the keyboard: a redraw never takes it from the
   * editor. A control now disabled, as while its press is under way, or gone, hands the focus to its card.
   * @param {Focus | null} focus
   */
  function refocus(focus) {
    if (!document.hasFocus()) return
    if (focus === null) return
    const card = cards.get(focus.id)
    if (card === undefined) return
    const parts = /** @type {HTMLElement[]} */ ([...card.querySelectorAll('[data-focus]')])
    const found = focus.part === undefined ? card : parts.find(node => node.dataset.focus === focus.part)
    const isOff =
      found === undefined || ((found instanceof HTMLButtonElement || found instanceof HTMLInputElement) && found.disabled)
    const target = isOff ? card : found
    target.focus({ preventScroll: true })
    if (target instanceof HTMLInputElement && focus.start !== null) target.setSelectionRange(focus.start, focus.end)
  }

  function render() {
    if (model === null) return
    const m = model
    const focus = focusNow()
    /** @type {Map<string, HTMLElement>} */
    const drawn = new Map()
    const nodes = m.cards.map(card => {
      const node = cardOf(card, m.words)
      drawn.set(card.id, node)
      return node
    })
    list.replaceChildren(headingOf(m), ...(m.empty === null ? [] : [el('p', 'empty', m.empty)]), ...nodes)
    cards = drawn
    refocus(focus)
  }

  /**
   * Sends a press, its card's controls disabled until the extension says it's done.
   * @param {string} id
   * @param {Message} message
   */
  function send(id, message) {
    if (pending.has(id)) return
    pending.add(id)
    render()
    vscode.postMessage(message)
  }

  /**
   * Brings a card into view and focuses its first button, or the card itself once it has none.
   * @param {string} id
   */
  function reveal(id) {
    const card = cards.get(id)
    if (card === undefined) return
    card.scrollIntoView({ block: 'start' })
    const first = card.querySelector('button:not(:disabled), input:not(:disabled)')
    ;(first instanceof HTMLElement ? first : card).focus({ preventScroll: true })
  }

  window.addEventListener('message', event => {
    /** @type {import('../src/core/cards').ToPage} */
    const message = event.data
    if (message.type === 'model') {
      model = message.model
      // A draft for a decision no longer waiting is never sent. One whose card the switch hides still waits, so it stays.
      const open = new Set(model.waitingIds)
      for (const id of Object.keys(drafts)) if (!open.has(id)) delete drafts[id]
      keepDrafts()
      render()
    } else if (message.type === 'settled') {
      pending.delete(message.id)
      render()
    } else if (message.type === 'reveal') {
      reveal(message.id)
    }
  })

  vscode.postMessage({ type: 'ready' })
})()
