import type { Me } from './me'
import type { OrbitRig } from './camera'
import type { Lang } from './hints'
import { hitsBody } from './touch'

/**
 * Mouse: press on the floor and drag – he walks in the drag direction (screen /
 * camera-relative), a long drag runs, letting go stops him. Pressing on him is
 * still pick-up (Grab), right/Shift-drag still turns the camera.
 */
export class DragWalk {
  enabled = false
  private start: { x: number; y: number; id: number } | null = null

  private el: HTMLElement
  private me: Me
  private rig: OrbitRig

  constructor(el: HTMLElement, me: Me, rig: OrbitRig) {
    this.el = el
    this.me = me
    this.rig = rig
    el.addEventListener('pointerdown', this.onDown)
    window.addEventListener('pointermove', this.onMove)
    window.addEventListener('pointerup', this.onUp)
    window.addEventListener('pointercancel', this.onUp)
  }

  private onDown = (e: PointerEvent) => {
    if (!this.enabled || e.pointerType !== 'mouse' || e.button !== 0 || e.shiftKey) return
    if (hitsBody(this.me, this.rig.camera, this.el.getBoundingClientRect(), e.clientX, e.clientY)) return
    this.start = { x: e.clientX, y: e.clientY, id: e.pointerId }
  }

  private onMove = (e: PointerEvent) => {
    const s = this.start
    if (!s || e.pointerId !== s.id) return
    const dx = e.clientX - s.x
    const dy = e.clientY - s.y
    const len = Math.hypot(dx, dy)
    if (len < 12) {
      this.me.pad = null
      return
    }
    this.me.pad = { x: dx / len, y: dy / len, run: len > 160 }
    this.me.lastInput = this.me.clock
    this.el.style.cursor = 'move'
  }

  private onUp = (e: PointerEvent) => {
    if (!this.start || e.pointerId !== this.start.id) return
    this.start = null
    this.me.pad = null
    this.el.style.cursor = ''
  }

  dispose() {
    this.el.removeEventListener('pointerdown', this.onDown)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onUp)
  }
}

type Label = [sv: string, en: string]
const L = {
  left: ['Gå vänster (håll)', 'Walk left (hold)'],
  right: ['Gå höger (håll)', 'Walk right (hold)'],
  sit: ['Sitt', 'Sit'],
  stand: ['Res dig', 'Stand up'],
  hop: ['Hoppa', 'Hop'],
  reset: ['Återställ vyn', 'Reset view'],
} satisfies Record<string, Label>

/**
 * Mobile: one small, explicit row of buttons instead of gestures on the scene.
 *   ◀ / ▶ hold = walk (camera-relative)   Sitt ⇄ Res dig   Hoppa   ⟲ reset view
 * Each button captures its pointer, so a held walk keeps going even if the
 * finger slides off, and stops on release/cancel.
 */
export class ButtonBar {
  readonly el = document.createElement('div')
  private sitBtn!: HTMLButtonElement
  private sitLabel = ''
  private lang: Lang
  private me: Me
  private rig: OrbitRig

  constructor(parent: HTMLElement, me: Me, rig: OrbitRig, lang: Lang) {
    this.me = me
    this.rig = rig
    this.lang = lang
    this.el.className = 'me-bar'
    this.el.hidden = true
    this.el.setAttribute('role', 'toolbar')
    this.el.setAttribute('aria-label', lang === 'sv' ? 'Styr Daniel' : 'Control Daniel')
    this.el.append(
      this.hold('◀', L.left, -1),
      this.button('', L.sit, () => this.toggleSit(), 'me-bar-text', (b) => (this.sitBtn = b)),
      this.button('', L.hop, () => me.hop(), 'me-bar-text'),
      this.button('⟲', L.reset, () => rig.reset()),
      this.hold('▶', L.right, 1),
    )
    parent.appendChild(this.el)
    this.update()
  }

  private t(l: Label) {
    return this.lang === 'sv' ? l[0] : l[1]
  }

  private button(icon: string, label: Label, onTap: () => void, cls = '', ref?: (b: HTMLButtonElement) => void) {
    const b = document.createElement('button')
    b.type = 'button'
    if (cls) b.className = cls
    if (icon) {
      b.textContent = icon
      b.setAttribute('aria-label', this.t(label))
    } else b.textContent = this.t(label)
    b.addEventListener('click', () => {
      this.me.lastInput = this.me.clock
      onTap()
    })
    ref?.(b)
    return b
  }

  private hold(icon: string, label: Label, dir: -1 | 1) {
    const b = this.button(icon, label, () => {})
    let id = -1
    const stop = () => {
      if (id < 0) return
      id = -1
      this.me.pad = null
      b.classList.remove('on')
    }
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      id = e.pointerId
      b.setPointerCapture(e.pointerId)
      this.me.pad = { x: dir, y: 0, run: false }
      this.me.lastInput = this.me.clock
      b.classList.add('on')
      e.preventDefault()
    })
    b.addEventListener('pointerup', stop)
    b.addEventListener('pointercancel', stop)
    b.addEventListener('lostpointercapture', stop)
    b.addEventListener('contextmenu', (e) => e.preventDefault())
    // keyboard: Enter/Space on the button = a short step
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      this.me.steer = this.me.pos.clone().addScaledVector(this.rightOnFloor(), dir * 0.8)
    })
    return b
  }

  private rightOnFloor() {
    const f = this.me.pos.clone()
    const r = this.me.pos.clone()
    this.rig.floorBasis(f, r)
    return r
  }

  private toggleSit() {
    const me = this.me
    if (me.seatedNow) {
      if (me.state !== 'sittingDown' && me.state !== 'standingUp') me.go('standingUp')
    } else me.emote('sit')
  }

  /** Sit ⇄ Stand up follows his state */
  update() {
    const label = this.t(this.me.seatedNow ? L.stand : L.sit)
    if (label === this.sitLabel) return
    this.sitLabel = label
    this.sitBtn.textContent = label
  }

  dispose() {
    this.me.pad = null
    this.el.remove()
  }
}

/** Speech bubble above his head; follows him, fades out on its own */
export class Bubble {
  readonly el = document.createElement('div')
  private until = -1

  constructor(parent: HTMLElement) {
    this.el.className = 'me-bubble'
    this.el.hidden = true
    this.el.setAttribute('role', 'status')
    parent.appendChild(this.el)
  }

  show(text: string, clock: number, seconds: number) {
    this.el.textContent = text
    this.el.hidden = false
    this.until = clock + seconds
  }

  /** x/y in container pixels; hides after its time */
  update(clock: number, x: number, y: number) {
    if (this.el.hidden) return
    if (clock > this.until) {
      this.el.hidden = true
      return
    }
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`
  }

  dispose() {
    this.el.remove()
  }
}
