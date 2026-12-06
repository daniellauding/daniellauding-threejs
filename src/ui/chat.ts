import * as THREE from 'three'
import { EMOTES, type Emote } from '../emotes'
import { camera } from '../scene'
import type { Character } from '../character'

// --- Chat system ---
interface ChatDeps {
  character: Character
  player: { position: THREE.Vector3; height: number }
  triggerEmote: (emote: Emote) => void
  toggleFpsMode: () => void
}

let deps: ChatDeps

const chatInput = document.getElementById('chat-input') as HTMLInputElement
const chatLog = document.getElementById('chat-log')!

let chatActive = false

/** Set by multiplayer: plain chat lines go to everyone instead of a local bubble (true = sent) */
let chatSender: ((text: string) => boolean) | null = null
export function setChatSender(send: ((text: string) => boolean) | null) {
  chatSender = send
}

export function isChatActive(): boolean {
  return chatActive
}

export function openChat() {
  chatActive = true
  chatInput.classList.add('active')
  chatInput.focus()
}

export function addChatMessage(text: string, className = 'chat-msg') {
  const msg = document.createElement('div')
  msg.className = `chat-msg ${className}`
  msg.textContent = text
  chatLog.appendChild(msg)
  chatLog.scrollTop = chatLog.scrollHeight

  // Auto-remove after 8 seconds
  setTimeout(() => {
    msg.style.transition = 'opacity 0.5s'
    msg.style.opacity = '0'
    setTimeout(() => msg.remove(), 500)
  }, 8000)
}

export function handleChatCommand(text: string): boolean {
  const cmd = text.toLowerCase().trim()

  // Check emote commands
  const emote = EMOTES.find(e => e.command === cmd)
  if (emote) {
    deps.triggerEmote(emote)
    return true
  }

  // Built-in commands
  if (cmd === '/stop' || cmd === '/cancel') {
    deps.character.stopEmote()
    addChatMessage('* Stopped emote', 'system-msg')
    return true
  }

  if (cmd === '/help') {
    addChatMessage('Commands: /say, /yell, ' + EMOTES.map(e => e.command).join(', ') + ', /stop, /fps, /map', 'system-msg')
    return true
  }

  if (cmd === '/fps') {
    deps.toggleFpsMode()
    return true
  }

  // /say <text> = speech bubble
  if (text.toLowerCase().startsWith('/say ')) {
    const msg = text.slice(5).trim()
    if (msg) showSpeechBubble(msg, false)
    return true
  }

  // /yell <text> = red speech bubble
  if (text.toLowerCase().startsWith('/yell ')) {
    const msg = text.slice(6).trim()
    if (msg) showSpeechBubble(msg, true)
    return true
  }

  // commands added by other modules (/bot …)
  for (const h of commandHooks) if (h(text)) return true

  return false
}

const commandHooks: Array<(text: string) => boolean> = []
/** Add a /command handler (returns true when it handled the line) */
export function addChatCommand(handler: (text: string) => boolean) {
  commandHooks.push(handler)
}

// --- Speech bubble ---
const bubbleEl = document.createElement('div')
bubbleEl.id = 'speech-bubble'
bubbleEl.className = 'hidden'

let bubbleTimeout: ReturnType<typeof setTimeout> | null = null

export function showSpeechBubble(text: string, isYell: boolean) {
  bubbleEl.textContent = isYell ? text.toUpperCase() + '!' : text
  bubbleEl.className = isYell ? 'yell' : ''
  addChatMessage(isYell ? `Daniel yells: ${text.toUpperCase()}!` : `Daniel says: ${text}`, isYell ? 'yell-msg' : 'chat-msg')

  if (bubbleTimeout) clearTimeout(bubbleTimeout)
  bubbleTimeout = setTimeout(() => {
    bubbleEl.className = 'hidden'
  }, isYell ? 5000 : 4000)
}

// Update bubble position each frame (called from update loop)
const headPos = new THREE.Vector3()
export function updateBubblePosition() {
  if (bubbleEl.classList.contains('hidden')) return
  if (!deps.character.model) return

  headPos.set(
    deps.player.position.x,
    deps.player.position.y + deps.player.height + 0.5,
    deps.player.position.z
  )
  headPos.project(camera)

  const x = (headPos.x * 0.5 + 0.5) * window.innerWidth
  const y = (-headPos.y * 0.5 + 0.5) * window.innerHeight
  bubbleEl.style.left = `${x}px`
  bubbleEl.style.top = `${y}px`
}

export function initChat(d: ChatDeps) {
  deps = d
  document.body.appendChild(bubbleEl)

  document.addEventListener('keydown', (e) => {
    // Enter toggles chat
    if (e.code === 'Enter') {
      if (!chatActive) {
        chatActive = true
        chatInput.classList.add('active')
        chatInput.focus()
        // focus chat input
        e.preventDefault()
      } else {
        const text = chatInput.value.trim()
        if (text) {
          if (!handleChatCommand(text)) {
            // No slash command = treat as /say
            if (!chatSender?.(text)) showSpeechBubble(text, false)
          }
        }
        chatInput.value = ''
        chatInput.classList.remove('active')
        chatInput.blur()
        chatActive = false
        e.preventDefault()
      }
    }

    // Escape closes chat
    if (e.code === 'Escape' && chatActive) {
      chatInput.value = ''
      chatInput.classList.remove('active')
      chatInput.blur()
      chatActive = false
      e.stopImmediatePropagation()
    }
  })

  // Prevent game input when typing, but let Enter and Escape through
  chatInput.addEventListener('keydown', (e) => {
    if (e.code !== 'Enter' && e.code !== 'Escape') e.stopPropagation()
  })
  chatInput.addEventListener('keyup', (e) => {
    if (e.code !== 'Enter' && e.code !== 'Escape') e.stopPropagation()
  })
}
