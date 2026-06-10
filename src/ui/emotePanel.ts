import { EMOTES, type Emote } from '../emotes'
import { isChatActive } from './chat'

// --- Emote panel ---
export const emotePanel = document.getElementById('emote-panel')!
const emoteGrid = document.getElementById('emote-grid')!
const emoteToggle = document.getElementById('emote-toggle')

interface EmotePanelDeps {
  triggerEmote: (emote: Emote) => void
}

export function initEmotePanel(deps: EmotePanelDeps) {
  EMOTES.forEach((emote) => {
    const btn = document.createElement('button')
    btn.className = 'emote-btn'
    btn.innerHTML = `<span class="icon">${emote.icon}</span><span class="label">${emote.name}</span>`
    btn.title = emote.command
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      deps.triggerEmote(emote)
    })
    emoteGrid.appendChild(btn)
  })

  emoteToggle?.addEventListener('click', (e) => {
    e.stopPropagation()
    emotePanel.classList.toggle('hidden')
  })

  // Close emote panel on click outside
  document.addEventListener('click', () => {
    if (!emotePanel.classList.contains('hidden')) {
      emotePanel.classList.add('hidden')
    }
  })

  // E key toggles emote panel
  document.addEventListener('keydown', (e) => {
    if (e.code === 'KeyE' && !isChatActive()) {
      emotePanel.classList.toggle('hidden')
    }
  })
}
