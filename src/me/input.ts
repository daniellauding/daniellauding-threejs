/**
 * Keyboard for the mounted scene.
 *
 * mode 'focus'  – keys only while the container has focus (safe default when
 *                 embedded in a normal page; clicking the scene focuses it).
 * mode 'global' – keys anywhere on the page except in form fields, but only
 *                 while the scene is on screen.
 */
export type KeyMode = 'focus' | 'global'

const MOVE = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
const OWNED = new Set([...MOVE, 'Space', 'KeyE', 'KeyF', 'KeyC', 'KeyQ', 'KeyR', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'KeyG', 'KeyH', 'KeyB', 'KeyK', 'KeyT', 'KeyV', 'KeyZ', 'KeyO', 'KeyL', 'KeyN', 'Equal', 'Minus'])
/** Strip: only sideways + hop + emotes; up/down stay with the page (scrolling) */
export const STRIP_KEYS = new Set(['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyK', 'KeyT', 'KeyB', 'KeyH'])

export class Keys {
  private down = new Set<string>()
  private handlers: ((code: string) => void)[] = []
  enabled = true
  visible = true
  /** Keys this scene reacts to (and keeps from the page) */
  owned: Set<string> = OWNED

  private container: HTMLElement
  mode: KeyMode

  constructor(container: HTMLElement, mode: KeyMode) {
    this.container = container
    this.mode = mode
    window.addEventListener('keydown', this.onDown)
    window.addEventListener('keyup', this.onUp)
    window.addEventListener('blur', this.clear)
  }

  private accepts(e: KeyboardEvent) {
    if (!this.enabled || !this.visible) return false
    const t = e.target as HTMLElement | null
    if (t && (t.closest?.('input, textarea, select, [contenteditable="true"]'))) return false
    if (e.metaKey || e.altKey) return false
    if (!this.owned.has(e.code) && !/^Digit[1-9]$|^Escape$/.test(e.code)) return false
    // Space/Enter on a focused control outside the scene belongs to that control
    if (this.mode === 'global' && t && !this.container.contains(t) && t.closest?.('a, button, summary, [role="button"]') && e.code === 'Space') return false
    if (this.mode === 'focus') return this.container.contains(document.activeElement)
    return true
  }

  private onDown = (e: KeyboardEvent) => {
    if (!this.accepts(e)) return
    if (this.owned.has(e.code)) e.preventDefault()
    const first = !this.down.has(e.code)
    this.down.add(e.code)
    if (first && !e.repeat) for (const h of this.handlers) h(e.code)
  }

  private onUp = (e: KeyboardEvent) => {
    this.down.delete(e.code)
  }

  clear = () => {
    this.down.clear()
  }

  onPress(h: (code: string) => void) {
    this.handlers.push(h)
  }

  /** Synthetic press/release (touch buttons, tests) */
  press(code: string) {
    if (!this.down.has(code)) for (const h of this.handlers) h(code)
    this.down.add(code)
  }

  release(code: string) {
    this.down.delete(code)
  }

  is(code: string) {
    return this.down.has(code)
  }

  get shift() {
    return this.is('ShiftLeft') || this.is('ShiftRight')
  }

  get duck() {
    return this.is('KeyC') || this.is('ControlLeft')
  }

  /** Screen-relative move axis: x = right, y = down (towards the viewer) */
  axis() {
    let x = 0
    let y = 0
    if (this.is('KeyA') || this.is('ArrowLeft')) x -= 1
    if (this.is('KeyD') || this.is('ArrowRight')) x += 1
    if (this.is('KeyW') || this.is('ArrowUp')) y -= 1
    if (this.is('KeyS') || this.is('ArrowDown')) y += 1
    return { x, y }
  }

  anyDown() {
    return this.down.size > 0
  }

  dispose() {
    window.removeEventListener('keydown', this.onDown)
    window.removeEventListener('keyup', this.onUp)
    window.removeEventListener('blur', this.clear)
  }
}
