/**
 * Fullscreen (button top right, Esc menu, Shift+Enter). In Chromium the keyboard
 * lock keeps Esc for the game (menu) while fullscreen: holding Esc leaves. Hidden
 * where an element cannot go fullscreen (iPhone Safari) and on touch screens.
 */

type KeyboardLock = { lock?: (codes?: string[]) => Promise<void>; unlock?: () => void }
const keyboardApi = () => (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard

export const fullscreenSupported = () =>
  !!document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === 'function' &&
  !matchMedia('(pointer: coarse)').matches

export const isFullscreen = () => !!document.fullscreenElement

export async function toggleFullscreen() {
  if (!fullscreenSupported()) return
  try {
    if (document.fullscreenElement) {
      keyboardApi()?.unlock?.()
      await document.exitFullscreen()
    } else {
      await document.documentElement.requestFullscreen()
      await keyboardApi()?.lock?.(['Escape'])
    }
  } catch {
    // refused (no user gesture, or a browser policy): stay as is
  }
}

const listeners: Array<(on: boolean) => void> = []
export function onFullscreenChange(fn: (on: boolean) => void) {
  listeners.push(fn)
  fn(isFullscreen())
}

const ICON_ENTER = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>'
const ICON_EXIT = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/></svg>'

export function initFullscreen() {
  if (!fullscreenSupported()) return
  const btn = document.createElement('button')
  btn.id = 'fullscreen-btn'
  btn.type = 'button'
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    void toggleFullscreen()
    btn.blur()
  })
  document.body.appendChild(btn)
  document.body.classList.add('has-fullscreen-btn')

  const sync = () => {
    const on = isFullscreen()
    btn.innerHTML = on ? ICON_EXIT : ICON_ENTER
    const label = on ? 'Exit fullscreen (hold Esc)' : 'Fullscreen (Shift+Enter)'
    btn.setAttribute('aria-label', label)
    btn.title = label
    btn.setAttribute('aria-pressed', String(on))
    if (!on) keyboardApi()?.unlock?.()
    for (const fn of listeners) fn(on)
  }
  document.addEventListener('fullscreenchange', sync)
  sync()

  // Shift+Enter (plain Enter is chat): caught before the chat's own Enter listener
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Enter' || !e.shiftKey || e.repeat) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
    e.preventDefault()
    e.stopImmediatePropagation()
    void toggleFullscreen()
  }, true)
}
