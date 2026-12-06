import * as THREE from 'three'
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
  start: ['Tryck för att styra', 'Tap to play'],
  done: ['Klar', 'Done'],
  hop: ['Hoppa', 'Hop'],
  sit: ['Sätt dig', 'Sit down'],
  stand: ['Res dig', 'Stand up'],
  emote: ['Känslor', 'Emotes'],
  reset: ['Återställ vyn', 'Reset view'],
} satisfies Record<string, Label>

const STICK = 52 // px from the stick centre to full deflection

/**
 * Mobile game controls. The scene starts as part of the page (one finger
 * scrolls); a tap switches to play mode – then:
 *   left half   virtual joystick where the thumb lands: camera-relative walk,
 *               full deflection runs; seated it drives the chair
 *   right half  drag = turn the camera (yaw + a little pitch)
 *   two fingers pinch zoom (clamped)
 *   buttons     Hop · Sit ⇄ Stand · Emotes · ⟲ in an arc at the bottom right
 *   Done        back to scrolling (also when the scene leaves the screen)
 */
export class GamePad {
  readonly el = document.createElement('div')
  active = false
  enabled = false
  minDist = 4
  maxDist = 14
  onEmotes: () => void = () => {}
  onTap: (x: number, y: number) => void = () => {}
  private start: HTMLButtonElement
  private done: HTMLButtonElement
  private sit: HTMLButtonElement
  private base = document.createElement('div')
  private knob = document.createElement('div')
  private stick: { id: number; x: number; y: number } | null = null
  private look: { id: number; x: number; y: number; yaw: number; pitch: number; t: number; moved: boolean } | null = null
  private pts = new Map<number, [number, number]>()
  private pinch: { d: number; dist: number } | null = null
  private sitIcon = ''

  private host: HTMLElement
  private canvas: HTMLCanvasElement
  private me: Me
  private rig: OrbitRig
  private lang: Lang

  constructor(host: HTMLElement, canvas: HTMLCanvasElement, me: Me, rig: OrbitRig, lang: Lang) {
    this.host = host
    this.canvas = canvas
    this.me = me
    this.rig = rig
    this.lang = lang
    this.el.className = 'me-pad'
    this.el.hidden = true
    this.base.className = 'me-stick'
    this.knob.className = 'me-knob'
    this.base.append(this.knob)
    this.start = this.btn('me-start', '', L.start, () => this.setActive(true))
    this.start.textContent = this.t(L.start)
    this.done = this.btn('me-done', '', L.done, () => this.setActive(false))
    this.done.textContent = this.t(L.done)
    const arc = document.createElement('div')
    arc.className = 'me-arc'
    arc.setAttribute('role', 'toolbar')
    arc.setAttribute('aria-label', lang === 'sv' ? 'Styr Daniel' : 'Control Daniel')
    arc.append(
      this.btn('me-b-hop', '⬆', L.hop, () => me.hop()),
      (this.sit = this.btn('me-b-sit', '🪑', L.sit, () => this.toggleSit())),
      this.btn('me-b-emo', '😊', L.emote, () => this.onEmotes()),
      this.btn('me-b-reset', '⟲', L.reset, () => rig.reset()),
    )
    this.el.append(this.base, arc, this.start, this.done)
    host.appendChild(this.el)
    canvas.addEventListener('pointerdown', this.onDown)
    window.addEventListener('pointermove', this.onMove)
    window.addEventListener('pointerup', this.onUp)
    window.addEventListener('pointercancel', this.onUp)
    canvas.addEventListener('contextmenu', this.onContext)
    this.setActive(false)
  }

  private t(l: Label) {
    return this.lang === 'sv' ? l[0] : l[1]
  }

  private btn(cls: string, icon: string, label: Label, onTap: () => void) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = cls
    b.textContent = icon
    b.setAttribute('aria-label', this.t(label))
    b.addEventListener('click', () => {
      this.me.lastInput = this.me.clock
      onTap()
    })
    b.addEventListener('contextmenu', (e) => e.preventDefault())
    return b
  }

  setEnabled(on: boolean) {
    this.enabled = on
    this.el.hidden = !on
    if (!on) this.setActive(false)
  }

  /** Play mode: the scene takes the touches (no page scroll on it) until Done */
  setActive(on: boolean) {
    this.active = on && this.enabled
    this.host.classList.toggle('me-playing', this.active)
    this.canvas.style.touchAction = this.active ? 'none' : 'pan-y'
    if (!this.active) this.release()
  }

  private release() {
    this.stick = null
    this.look = null
    this.pinch = null
    this.pts.clear()
    this.me.pad = null
    this.base.classList.remove('on')
    this.knob.style.transform = ''
    this.base.style.left = ''
    this.base.style.top = ''
  }

  private toggleSit() {
    const me = this.me
    if (me.seatedNow) {
      if (me.state !== 'sittingDown' && me.state !== 'standingUp') me.go('standingUp')
    } else me.emote('sit')
  }

  /** Sit ⇄ Stand follows his state */
  update() {
    const icon = this.me.seatedNow ? '🧍' : '🪑'
    if (icon === this.sitIcon) return
    this.sitIcon = icon
    this.sit.textContent = icon
    this.sit.setAttribute('aria-label', this.t(this.me.seatedNow ? L.stand : L.sit))
  }

  private onDown = (e: PointerEvent) => {
    if (!this.enabled || e.pointerType === 'mouse') return
    if (!this.active) {
      // a tap (not a scroll) on the scene starts play mode
      this.look = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: 0, pitch: 0, t: performance.now(), moved: false }
      return
    }
    this.pts.set(e.pointerId, [e.clientX, e.clientY])
    if (this.pts.size === 2) {
      const [a, b] = [...this.pts.values()]
      this.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), dist: this.rig.distT }
      this.look = null
      return
    }
    const r = this.host.getBoundingClientRect()
    if (e.clientX < r.left + r.width / 2 && !this.stick) {
      this.stick = { id: e.pointerId, x: e.clientX, y: e.clientY }
      this.base.style.left = `${e.clientX - r.left}px`
      this.base.style.top = `${e.clientY - r.top}px`
      this.base.classList.add('on')
    } else if (!this.look) {
      this.look = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: this.rig.yawT, pitch: this.rig.pitchT, t: performance.now(), moved: false }
    }
    e.preventDefault()
  }

  private onMove = (e: PointerEvent) => {
    if (!this.enabled) return
    if (this.pts.has(e.pointerId)) this.pts.set(e.pointerId, [e.clientX, e.clientY])
    if (this.pinch && this.pts.size >= 2) {
      const [a, b] = [...this.pts.values()]
      const d = Math.hypot(a[0] - b[0], a[1] - b[1])
      this.rig.distT = Math.min(this.maxDist, Math.max(this.minDist, (this.pinch.dist * this.pinch.d) / Math.max(20, d)))
      return
    }
    const s = this.stick
    if (s && s.id === e.pointerId) {
      let dx = e.clientX - s.x
      let dy = e.clientY - s.y
      const len = Math.hypot(dx, dy)
      if (len > STICK) {
        dx *= STICK / len
        dy *= STICK / len
      }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`
      const mag = Math.min(1, len / STICK)
      this.me.pad = mag < 0.18 ? null : { x: dx / STICK, y: dy / STICK, run: mag > 0.85 }
      this.me.lastInput = this.me.clock
      return
    }
    const l = this.look
    if (l && l.id === e.pointerId) {
      const dx = e.clientX - l.x
      const dy = e.clientY - l.y
      if (Math.hypot(dx, dy) > 10) l.moved = true
      if (!this.active || !l.moved) return
      this.rig.yawT = l.yaw - dx * 0.008
      this.rig.pitchT = Math.min(0.6, Math.max(0.05, l.pitch + dy * 0.003))
      this.me.lastInput = this.me.clock
    }
  }

  private onUp = (e: PointerEvent) => {
    this.pts.delete(e.pointerId)
    if (this.pts.size < 2) this.pinch = null
    if (this.stick?.id === e.pointerId) {
      this.stick = null
      this.me.pad = null
      this.base.classList.remove('on')
      this.knob.style.transform = ''
      this.base.style.left = ''
      this.base.style.top = ''
    }
    const l = this.look
    if (l && l.id === e.pointerId) {
      this.look = null
      const tap = !l.moved && e.type === 'pointerup' && performance.now() - l.t < 400
      if (!tap) return
      if (!this.active) this.setActive(true)
      else this.onTap(e.clientX, e.clientY)
    }
  }

  private onContext = (e: Event) => {
    if (this.active) e.preventDefault()
  }

  dispose() {
    this.release()
    this.canvas.removeEventListener('pointerdown', this.onDown)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onUp)
    this.canvas.removeEventListener('contextmenu', this.onContext)
    this.el.remove()
  }
}

/**
 * Strip on a phone: the canvas lets touches through, so listen passively on the
 * page. A horizontal swipe in the strip's band sends him that way (longer swipe
 * = further, and runs); vertical moves are left alone so the page scrolls.
 */
export class StripSwipe {
  enabled = false
  private s: { x: number; y: number } | null = null
  private host: HTMLElement
  private me: Me

  constructor(host: HTMLElement, me: Me) {
    this.host = host
    this.me = me
    // touch events, not pointer events: the browser cancels pointers as soon as it pans
    document.addEventListener('touchstart', this.onDown, { passive: true })
    document.addEventListener('touchend', this.onUp, { passive: true })
  }

  private onDown = (e: TouchEvent) => {
    if (!this.enabled || e.touches.length !== 1) return (this.s = null), undefined
    const t = e.touches[0]
    const r = this.host.getBoundingClientRect()
    if (t.clientY < r.top - 60 || t.clientY > r.bottom) return
    this.s = { x: t.clientX, y: t.clientY }
  }

  private onUp = (e: TouchEvent) => {
    const s = this.s
    const t = e.changedTouches[0]
    if (!s || !t) return
    this.s = null
    const dx = t.clientX - s.x
    const dy = t.clientY - s.y
    if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(dy) * 1.3) return
    const me = this.me
    if (!me.grounded) return
    const r = this.host.getBoundingClientRect()
    // a swipe across a third of the bar ≈ 3 m, at least 1.2 m
    const lane = me.bounds.maxX - me.bounds.minX
    const dist = Math.max(1.2, (Math.abs(dx) / Math.max(1, r.width)) * lane * 0.9)
    const x = Math.min(me.bounds.maxX - 0.4, Math.max(me.bounds.minX + 0.4, me.pos.x + Math.sign(dx) * dist))
    me.steer = new THREE.Vector3(x, 0, 0)
    me.steerRun = Math.abs(dx) > 160
    me.lastInput = me.clock
  }

  dispose() {
    document.removeEventListener('touchstart', this.onDown)
    document.removeEventListener('touchend', this.onUp)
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
