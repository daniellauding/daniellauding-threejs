import type { EnvironmentType } from '../environment'
import { addChatMessage, isChatActive } from './chat'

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
    <div class="menu-maps"></div>
    <a class="menu-btn menu-editor" href="/editor.html" hidden>Map editor</a>
    <div class="menu-divider"></div>
    <button class="menu-btn" data-action="help">Controls Help</button>
  </div>
`

let menuOpen = false

export function isMenuOpen(): boolean {
  return menuOpen
}

export function toggleMenu() {
  menuOpen = !menuOpen
  menuEl.className = menuOpen ? '' : 'hidden'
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

  // Menu button clicks
  menuEl.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    const action = target.dataset.action
    if (!action) return

    if (action === 'resume') {
      toggleMenu()
    } else if (action.startsWith('env-')) {
      const envName = action.slice(4) as EnvironmentType
      deps.switchEnvironment(envName)
      toggleMenu()
      addChatMessage(`* Switched to ${envName} environment`, 'system-msg')
    } else if (action.startsWith('map-')) {
      deps.maps?.switchTo(action.slice(4))
      toggleMenu()
    } else if (action === 'help') {
      addChatMessage('* Controls: WASD move | Right-drag orbit | Tab mode | E emotes | Enter chat | G interact | Z prone | Space jump | Shift sprint | Esc menu', 'system-msg')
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
