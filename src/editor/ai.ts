import { validateMap, type MapDef } from '../maps/format'
import type { Doc } from './doc'
import { ui } from './state'
import { diffMaps } from './diff'
import { schemaSummary, aiPrompt } from './schema'
import { parseMap, copyText } from './io'

/**
 * The AI panel. Ask for a change in plain words; the map, a compact format
 * summary and the request go to netlify/functions/map-ai.ts (the key stays on
 * the server). The answer is previewed as a diff in both views (added green,
 * moved/changed amber, removed red) and only lands on Accept (undoable).
 * Without the server (no key yet, or local dev) the copy-prompt / paste route
 * works the same way: paste the answer, preview, accept.
 */

const SECRET_KEY = 'gubbe-editor:ai-secret'
const ENDPOINT_KEY = 'gubbe-editor:ai-endpoint'

function endpoint() {
  const q = new URLSearchParams(location.search).get('ai')
  if (q) return q
  try { return localStorage.getItem(ENDPOINT_KEY) || '/.netlify/functions/map-ai' } catch { return '/.netlify/functions/map-ai' }
}
const store = {
  get: (k: string) => { try { return localStorage.getItem(k) ?? '' } catch { return '' } },
  set: (k: string, v: string) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k) } catch { /* blocked */ } },
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}

export class AiPanel {
  private root: HTMLElement
  private doc: Doc
  private redraw: () => void
  private status = el('p', 'ai-status muted')
  private result = el('div', 'ai-result')
  private input = el('textarea', 'ai-input')
  private send = el('button', 'btn primary', 'Ask AI')
  private secretRow = el('div', 'ai-secret')
  private busy = false

  constructor(root: HTMLElement, doc: Doc, redraw: () => void) {
    this.root = root
    this.doc = doc
    this.redraw = redraw
    this.build()
  }

  private build() {
    const r = this.root
    r.append(el('h3', '', 'AI'))
    this.input.placeholder = 'e.g. "add more cover in mid", "mirror and balance", "make a 2v2 desert arena with an underground route"'
    this.input.rows = 4
    this.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void this.ask() } })
    this.send.onclick = () => void this.ask()
    this.send.title = 'Ctrl/⌘ + Enter'
    const row = el('div', 'btn-row')
    row.append(this.send)
    r.append(this.input, row, this.secretRow, this.status, this.result)
    this.renderSecret(false)

    // fallback: copy a ready prompt, paste the answer back
    r.append(el('h4', '', 'Without the server'))
    r.append(el('p', 'muted', 'Copy a prompt with the format and this map, ask Claude anywhere, paste the JSON it answers below.'))
    const copy = el('button', 'btn', 'Copy AI prompt')
    copy.dataset.action = 'copy-prompt'
    copy.onclick = async () => {
      const ok = await copyText(aiPrompt(this.doc.def, this.input.value.trim()))
      this.say(ok ? 'Prompt copied: paste it into Claude.' : 'Could not copy (clipboard blocked).')
    }
    const paste = el('textarea', 'ai-paste')
    paste.placeholder = 'Paste map JSON here (a whole map, or a ```json block)'
    paste.rows = 4
    const load = el('button', 'btn', 'Preview pasted JSON')
    load.onclick = () => {
      try {
        const next = parseMap(paste.value)
        this.preview(next, 'Pasted map')
        paste.value = ''
      } catch (err) {
        this.say((err as Error).message, true)
      }
    }
    const row2 = el('div', 'btn-row')
    row2.append(copy, load)
    r.append(paste, row2)
  }

  private renderSecret(needed: boolean) {
    this.secretRow.replaceChildren()
    const has = !!store.get(SECRET_KEY)
    if (!needed && has) {
      const change = el('button', 'link', 'Change AI secret')
      change.onclick = () => this.renderSecret(true)
      this.secretRow.append(change)
      return
    }
    if (!needed) return
    const i = el('input')
    i.type = 'password'
    i.placeholder = 'AI secret (MAP_AI_SECRET)'
    i.autocomplete = 'off'
    const save = el('button', 'btn', 'Save')
    save.onclick = () => { store.set(SECRET_KEY, i.value.trim()); this.renderSecret(false); this.say('Secret saved on this device.') }
    this.secretRow.append(i, save)
  }

  say(text: string, bad = false) {
    this.status.textContent = text
    this.status.classList.toggle('bad', bad)
  }

  async ask() {
    const request = this.input.value.trim()
    if (!request || this.busy) { if (!request) this.say('Write what you want changed first.'); return }
    this.busy = true
    this.send.disabled = true
    this.say('Thinking… (up to a minute)')
    try {
      const res = await fetch(endpoint(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-map-ai-secret': store.get(SECRET_KEY) },
        body: JSON.stringify({ request, map: this.doc.def, schema: schemaSummary() }),
      })
      const type = res.headers.get('content-type') ?? ''
      const body = type.includes('json') ? await res.json().catch(() => ({})) : {}
      // 503 from the function, or no function at all (local dev, not deployed): not switched on
      if (res.status === 503 || !type.includes('json')) {
        this.say('AI är inte påslagen än (AI not configured): use "Copy AI prompt" below meanwhile.', true)
        return
      }
      if (res.status === 401) { this.say('The AI needs the secret: enter it below.', true); this.renderSecret(true); return }
      if (!res.ok) { this.say(body.error ?? `AI error ${res.status}`, true); return }
      const next = body.map as MapDef
      this.preview(next, body.note || 'AI proposal', body.problems)
    } catch (err) {
      this.say(`Could not reach the AI: ${(err as Error).message}`, true)
    } finally {
      this.busy = false
      this.send.disabled = false
    }
  }

  /** Show a proposal as a diff in the views, with Accept / Reject */
  preview(next: MapDef, note: string, problems?: string[]) {
    const diff = diffMaps(this.doc.def, next)
    ui.diff = { next, diff }
    this.redraw()
    const issues = problems ?? validateMap(next)
    this.result.replaceChildren()
    const box = el('div', 'diff-box')
    box.append(el('strong', '', note))
    const c = diff.counts
    const line = el('p', 'diff-counts')
    for (const [k, cls] of [['added', 'add'], ['moved', 'mov'], ['changed', 'mov'], ['removed', 'rem']] as const) {
      if (c[k]) line.append(el('span', `tag ${cls}`, `${c[k]} ${k}`))
    }
    if (!line.childElementCount) line.append(el('span', 'muted', 'No item changes'))
    box.append(line)
    if (diff.settings.length) box.append(el('p', 'muted', `Map settings changed: ${diff.settings.join(', ')}`))
    if (issues.length) {
      const ul = el('ul', 'issues')
      for (const i of issues.slice(0, 8)) ul.append(el('li', 'err', i))
      box.append(el('p', 'bad', `${issues.length} problem${issues.length > 1 ? 's' : ''} (validateMap):`), ul)
    }
    const row = el('div', 'btn-row')
    const ok = el('button', 'btn primary', 'Accept')
    ok.dataset.action = 'ai-accept'
    ok.onclick = () => { ui.diff = null; this.doc.replace(next, 'ai'); this.result.replaceChildren(); this.say('Accepted (Ctrl+Z undoes it).') }
    const no = el('button', 'btn', 'Reject')
    no.dataset.action = 'ai-reject'
    no.onclick = () => this.reject()
    row.append(ok, no)
    box.append(row)
    this.result.append(box)
    this.say('Previewing: green added, amber moved/changed, red removed.')
  }

  reject() {
    if (!ui.diff) return
    ui.diff = null
    this.result.replaceChildren()
    this.redraw()
    this.say('Rejected.')
  }
}
