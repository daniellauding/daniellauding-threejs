import { setAim, isAiming, toggleFpsMode, isFpsMode } from './keyboard'
import { isTouchUi } from './inputMode'

/**
 * Touch: AIM (scope / aim down sights) and 1P/3P buttons, stacked above the ammo panel
 * while a weapon is out and the touch UI is on (src/input/inputMode.ts). Additive: the action bar keeps its buttons.
 */
export function initTouchAim() {
  const box = document.createElement('div')
  box.id = 'touch-aim'
  box.className = 'hidden'
  const mk = (label: string, aria: string) => {
    const b = document.createElement('button')
    b.className = 'ta-btn'
    b.type = 'button'
    b.textContent = label
    b.setAttribute('aria-label', aria)
    box.appendChild(b)
    return b
  }
  const aim = mk('AIM', 'Aim down sights')
  const view = mk('1P', 'Switch first / third person')
  document.body.appendChild(box)

  const tap = (b: HTMLElement, fn: () => void) => {
    b.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); fn() }, { passive: false })
    b.addEventListener('click', (e) => { e.stopPropagation(); if (!(e as PointerEvent).pointerType || (e as PointerEvent).pointerType === 'mouse') fn() })
  }
  tap(aim, () => { void setAim(!isAiming()) })
  tap(view, () => toggleFpsMode())

  let shown = false
  const tick = () => {
    const fire = document.getElementById('btn-fire')
    const want = isTouchUi() && !!fire && !fire.classList.contains('hidden')
    if (want !== shown) { shown = want; box.classList.toggle('hidden', !want); if (!want && isAiming()) void setAim(false) }
    if (shown) {
      const ammo = document.getElementById('weapon-ammo')
      const r = ammo && ammo.offsetParent ? ammo.getBoundingClientRect() : null
      const bottom = r ? Math.round(innerHeight - r.top + 10) : 170
      if (box.style.bottom !== bottom + 'px') box.style.bottom = bottom + 'px'
      aim.classList.toggle('on', isAiming())
      const t = isFpsMode() ? '3P' : '1P'
      if (view.textContent !== t) view.textContent = t
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
