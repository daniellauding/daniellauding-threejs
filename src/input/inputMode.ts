/**
 * Touch UI or mouse UI, from what the player actually uses, not from what the device can
 * do: a Windows laptop with a touch screen and a mouse reports a coarse pointer, but its
 * player wants pointer lock, fullscreen and no joystick. Starts as touch only when there is
 * no fine pointer at all (phones, tablets); the first touch switches to the touch UI and
 * the first mouse press or move switches back.
 *
 * Sets `touch-ui` on <html> (the on-screen controls, src/style.css) and `compact-ui` on a
 * narrow window, which keeps the on-screen controls as before.
 */

type Mode = 'touch' | 'mouse'

const coarse = matchMedia('(pointer: coarse)').matches
const anyFine = matchMedia('(any-pointer: fine)').matches
let mode: Mode = coarse && !anyFine ? 'touch' : 'mouse'
const listeners: Array<(touch: boolean) => void> = []

export const isTouchUi = () => mode === 'touch'

/** Called now and on every switch */
export function onInputModeChange(fn: (touch: boolean) => void) {
  listeners.push(fn)
  fn(isTouchUi())
}

function set(next: Mode) {
  if (next === mode) return
  mode = next
  document.documentElement.classList.toggle('touch-ui', mode === 'touch')
  for (const fn of listeners) fn(isTouchUi())
}

document.documentElement.classList.toggle('touch-ui', mode === 'touch')
const narrow = matchMedia('(max-width: 768px)')
const syncNarrow = () => document.documentElement.classList.toggle('compact-ui', narrow.matches)
syncNarrow()
narrow.addEventListener('change', syncNarrow)

window.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') set('touch')
  else if (e.pointerType === 'mouse') set('mouse')
}, { capture: true, passive: true })
// a mouse that only moves (no click yet) also means the mouse UI; touches never fire this with 'mouse'
window.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) set('mouse')
}, { capture: true, passive: true })
