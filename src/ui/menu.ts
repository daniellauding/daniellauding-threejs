import type { EnvironmentType } from '../environment'
import { addChatMessage, isChatActive } from './chat'
import { fullscreenSupported, toggleFullscreen, onFullscreenChange } from './fullscreen'
import { onInputModeChange } from '../input/inputMode'

// --- GUI Menu (Esc or Start button) ---
export const menuEl = document.createElement('div')
menuEl.id = 'game-menu'
menuEl.className = 'hidden'
menuEl.innerHTML = `
  <div class="menu-panel">
    <h2>Menu</h2>
    <button class="menu-btn" data-action="resume">Resume</button>
    <button class="menu-btn" data-action="env-default">Default World</button>
    <button class="menu-btn" data-action="env-beach">Beach</button>
    <button class="menu-btn" data-action="env-forest">Forest</button>
    <button class="menu-btn" data-action="env-city">City</button>
    <div class="menu-divider"></div>
    <div class="menu-game" hidden>
      <button class="menu-btn" data-action="respawn">Respawn</button>
      <button class="menu-btn" data-action="bot-add">Add bot</button>
      <button class="menu-btn" data-action="bot-clear">Remove bots</button>
      <p class="menu-note" hidden></p>
      <div class="menu-divider"></div>
    </div>
    <div class="menu-maps"></div>
    <a class="menu-btn menu-editor" href="/editor.html" hidden>Map editor</a>
    <div class="menu-divider"></div>
    <button class="menu-btn" data-action="fullscreen" hidden>Fullscreen</button>
    <button class="menu-btn" data-action="help">Controls Help</button>
  </div>
`

let menuOpen = false

export function isMenuOpen(): boolean {
  return menuOpen
}

const openListeners: Array<() => void> = []

export function toggleMenu() {
  menuOpen = !menuOpen
  menuEl.className = menuOpen ? '' : 'hidden'
  if (menuOpen) for (const fn of openListeners) fn()
}

interface MenuDeps {
  switchEnvironment: (envType: EnvironmentType) => void
  /** Maps (src/maps): one button each; the current one is marked */
  maps?: {
    list: Array<{ id: string; name: string }>
    current: () => string
    switchTo: (id: string) => void
    onChange: (fn: (id: string) => void) => void
  }
  /** "Game" section: respawn and bots (src/main.ts) */
  game?: {
    /** false online: the server respawns you */
    canRespawn: () => boolean
    respawn: () => void
    /** null while bots cannot run (online); else how many there are */
    bots: () => Promise<number | null>
    addBot: () => Promise<void>
    clearBots: () => Promise<void>
  }
}

export function initMenu(deps: MenuDeps) {
  document.body.appendChild(menuEl)

  const mapsEl = menuEl.querySelector('.menu-maps') as HTMLElement
  if (deps.maps) {
    const maps = deps.maps
    for (const m of maps.list) {
      const b = document.createElement('button')
      b.className = 'menu-btn'
      b.dataset.action = `map-${m.id}`
      b.textContent = m.name
      mapsEl.appendChild(b)
    }
    const mark = (id: string) => {
      for (const b of mapsEl.querySelectorAll<HTMLButtonElement>('.menu-btn')) {
        const on = b.dataset.action === `map-${id}`
        b.classList.toggle('active', on)
        b.setAttribute('aria-pressed', String(on))
      }
    }
    mark(maps.current())
    maps.onChange(mark)
  } else mapsEl.previousElementSibling?.remove()

  // Map editor link: opt-in on the published site (local dev, ?editor, or once the editor has been opened here)
  const editorLink = menuEl.querySelector('.menu-editor') as HTMLElement
  let editorOptIn = /^(localhost|127\.|192\.168\.|10\.)/.test(location.hostname) || new URLSearchParams(location.search).has('editor')
  try { editorOptIn ||= localStorage.getItem('gubbe-editor:seen') === '1' } catch { /* storage blocked */ }
  editorLink.hidden = !deps.maps || !editorOptIn

  // Game: respawn, bots (labels follow the state each time the menu opens)
  const gameEl = menuEl.querySelector('.menu-game') as HTMLElement
  const respawnBtn = gameEl.querySelector('[data-action="respawn"]') as HTMLButtonElement
  const addBtn = gameEl.querySelector('[data-action="bot-add"]') as HTMLButtonElement
  const clearBtn = gameEl.querySelector('[data-action="bot-clear"]') as HTMLButtonElement
  const note = gameEl.querySelector('.menu-note') as HTMLElement
  const setOff = (b: HTMLButtonElement, off: boolean, why = '') => {
    b.disabled = off
    b.title = off ? why : ''
  }
  const syncGame = async () => {
    const g = deps.game
    if (!g) return
    const online = !g.canRespawn()
    setOff(respawnBtn, online, 'Online the server respawns you')
    const n = await g.bots()
    addBtn.textContent = n === null ? 'Add bot' : `Add bot (Bots: ${n})`
    setOff(addBtn, n === null, 'Bots are offline only')
    setOff(clearBtn, n === null || n === 0, n === null ? 'Bots are offline only' : 'No bots')
    const why = [online ? 'Online the server respawns you' : '', n === null ? 'bots are offline only' : ''].filter(Boolean).join('; ')
    note.textContent = why ? why[0].toUpperCase() + why.slice(1) + '.' : ''
    note.hidden = !why
  }
  if (deps.game) {
    gameEl.hidden = false
    openListeners.push(() => void syncGame())
  }

  // Fullscreen: only where the page can go fullscreen (not iPhone Safari, not touch)
  const fsBtn = menuEl.querySelector('[data-action="fullscreen"]') as HTMLButtonElement
  if (document.fullscreenEnabled) {
    onInputModeChange(() => { fsBtn.hidden = !fullscreenSupported() })
    onFullscreenChange((on) => {
      fsBtn.textContent = on ? 'Exit fullscreen' : 'Fullscreen'
      fsBtn.setAttribute('aria-pressed', String(on))
    })
  }

  // Menu button clicks
  menuEl.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    const action = target.dataset.action
    if (!action) return

    if (action === 'resume') {
      toggleMenu()
    } else if (action === 'respawn') {
      if (!deps.game?.canRespawn()) return
      deps.game.respawn()
      toggleMenu()
    } else if (action === 'bot-add') {
      void deps.game?.addBot().then(syncGame)
    } else if (action === 'bot-clear') {
      void deps.game?.clearBots().then(syncGame)
    } else if (action.startsWith('env-')) {
      const envName = action.slice(4) as EnvironmentType
      deps.switchEnvironment(envName)
      toggleMenu()
      addChatMessage(`* Switched to ${envName} environment`, 'system-msg')
    } else if (action.startsWith('map-')) {
      deps.maps?.switchTo(action.slice(4))
      toggleMenu()
    } else if (action === 'fullscreen') {
      void toggleFullscreen()
      toggleMenu()
    } else if (action === 'help') {
      addChatMessage('* Controls: WASD move | Click to capture the mouse (Esc frees it) | Right aim | Drag orbit when zoomed out | M camera mode | F first person | Alt free look (hold) | Tab scoreboard (hold) | 1–7 weapons, Q last, R reload | Shift sprint; in the scope, hold breath | G interact, get in/out of a vehicle | X mount | Z prone | C crouch | Space jump | E emotes | Enter chat | Esc menu | Shift+Enter fullscreen', 'system-msg')
      toggleMenu()
    }
  })

  // Esc opens menu (when not in chat)
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && !isChatActive()) {
      toggleMenu()
    }
  })
}
