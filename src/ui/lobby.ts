import './lobby.css'
import { CHARACTERS } from '../net/characters'
import { NAME_MAX } from '../net/protocol'

/**
 * Multiplayer lobby: name, character, Play / Spectate / Play offline.
 * Typing here must not move the player: key events stop at the panel.
 */
export interface LobbyChoice {
  mode: 'play' | 'spectate' | 'offline'
  name: string
  character: string
}

const NAME_KEY = 'mp-name'
const CHAR_KEY = 'mp-character'

function load(key: string) {
  try { return localStorage.getItem(key) ?? '' } catch { return '' }
}
function save(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* private mode: not remembered */ }
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

export class Lobby {
  readonly root = el('div')
  private nameInput = el('input')
  private status = el('p', 'mp-status')
  private playBtn = el('button', 'menu-btn primary', 'Loading…')
  private spectateBtn = el('button', 'menu-btn', 'Spectate')
  private offlineBtn = el('button', 'menu-btn', 'Play offline')
  private charBtns: HTMLButtonElement[] = []
  private character: string
  private ready = false
  private resolve: ((c: LobbyChoice) => void) | null = null

  constructor() {
    this.root.id = 'mp-lobby'
    this.root.setAttribute('role', 'dialog')
    this.root.setAttribute('aria-modal', 'true')
    this.root.setAttribute('aria-labelledby', 'mp-title')
    const panel = el('form', 'menu-panel')
    const title = el('h2', undefined, 'Arena')
    title.id = 'mp-title'
    const sub = el('p', 'mp-sub', 'Railgun deathmatch. One shot, one frag.')

    const nameField = el('div', 'mp-field')
    const nameLabel = el('label', 'mp-label', 'Name')
    nameLabel.htmlFor = 'mp-name'
    const n = this.nameInput
    n.id = 'mp-name'
    n.type = 'text'
    n.maxLength = NAME_MAX
    n.setAttribute('autocomplete', 'nickname')
    n.spellcheck = false
    n.placeholder = 'Your name'
    n.value = load(NAME_KEY)
    nameField.append(nameLabel, n)

    const charField = el('div', 'mp-field')
    const charLabel = el('span', 'mp-label', 'Character')
    charLabel.id = 'mp-char-label'
    const chars = el('div', 'mp-chars')
    chars.setAttribute('role', 'radiogroup')
    chars.setAttribute('aria-labelledby', 'mp-char-label')
    const saved = load(CHAR_KEY)
    this.character = CHARACTERS.some((c) => c.id === saved) ? saved : CHARACTERS[0].id
    for (const c of CHARACTERS) {
      const b = el('button', 'mp-char')
      b.type = 'button'
      b.setAttribute('role', 'radio')
      b.dataset.id = c.id
      const sw = el('span', 'mp-swatch')
      sw.style.background = c.swatch
      b.append(sw, el('span', undefined, c.label))
      b.addEventListener('click', () => this.pick(c.id))
      this.charBtns.push(b)
      chars.append(b)
    }
    // arrow keys move within the radio group
    chars.addEventListener('keydown', (e) => {
      const i = this.charBtns.findIndex((b) => b.dataset.id === this.character)
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
      if (!step) return
      e.preventDefault()
      const next = this.charBtns[(i + step + this.charBtns.length) % this.charBtns.length]
      this.pick(next.dataset.id!)
      next.focus()
    })
    charField.append(charLabel, chars)
    this.pick(this.character)

    const actions = el('div', 'mp-actions')
    this.playBtn.type = 'submit'
    this.playBtn.disabled = true
    this.spectateBtn.type = 'button'
    this.offlineBtn.type = 'button'
    const row = el('div', 'mp-row')
    row.append(this.spectateBtn, this.offlineBtn)
    actions.append(this.playBtn, row)

    this.status.setAttribute('role', 'status')
    panel.append(title, sub, nameField, charField, actions, this.status)
    this.root.append(panel)

    panel.addEventListener('submit', (e) => { e.preventDefault(); this.finish('play') })
    this.spectateBtn.addEventListener('click', () => this.finish('spectate'))
    this.offlineBtn.addEventListener('click', () => this.finish('offline'))
    // keep game keys (WASD, E, G, Tab, Esc menu…) out of the game while the lobby is open
    for (const type of ['keydown', 'keyup'] as const) {
      this.root.addEventListener(type, (e) => e.stopPropagation())
    }
  }

  /** Show the lobby and wait for a choice */
  open(): Promise<LobbyChoice> {
    if (!this.root.isConnected) document.body.appendChild(this.root)
    this.root.classList.remove('hidden')
    setTimeout(() => (this.nameInput.value ? this.playBtn : this.nameInput).focus(), 50)
    return new Promise((r) => (this.resolve = r))
  }

  /** The game has loaded: Play can be pressed */
  setReady() {
    this.ready = true
    this.playBtn.disabled = false
    this.playBtn.textContent = 'Play'
  }

  setStatus(text: string, warn = false, online = false) {
    this.status.textContent = ''
    if (online) this.status.append(el('span', 'dot'))
    this.status.append(text)
    this.status.classList.toggle('warn', warn)
  }

  /** Server unreachable: playing offline is the way in */
  setOffline(reason: string) {
    this.setStatus(reason, true)
    this.spectateBtn.disabled = true
    this.offlineBtn.classList.add('primary')
    this.playBtn.classList.remove('primary')
    this.playBtn.disabled = true
  }

  setOnline(text: string) {
    this.setStatus(text, false, true)
    this.spectateBtn.disabled = false
    this.offlineBtn.classList.remove('primary')
    this.playBtn.classList.add('primary')
    this.playBtn.disabled = !this.ready
  }

  close() {
    this.root.classList.add('hidden')
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  private pick(id: string) {
    this.character = id
    for (const b of this.charBtns) {
      const on = b.dataset.id === id
      b.setAttribute('aria-checked', String(on))
      b.tabIndex = on ? 0 : -1
    }
  }

  private finish(mode: LobbyChoice['mode']) {
    if (mode !== 'offline' && !this.ready) return
    const name = this.nameInput.value.trim().slice(0, NAME_MAX)
    if (mode === 'play' && !name) {
      this.nameInput.focus()
      this.setStatus('Pick a name first', true)
      return
    }
    save(NAME_KEY, name)
    save(CHAR_KEY, this.character)
    this.close()
    this.resolve?.({ mode, name: name || 'Spectator', character: this.character })
    this.resolve = null
  }
}
