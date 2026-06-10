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
}

export function initMenu(deps: MenuDeps) {
  document.body.appendChild(menuEl)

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
