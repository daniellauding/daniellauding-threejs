import * as THREE from 'three'
import type { Me } from './me'
import type { OrbitRig } from './camera'

const _ray = new THREE.Ray()
const _s0 = new THREE.Vector3()
const _s1 = new THREE.Vector3()
const _v = new THREE.Vector3()

/** Ray through a client point for any camera (perspective or orthographic) */
export function rayAt(camera: THREE.Camera, rect: DOMRect, x: number, y: number) {
  const nx = ((x - rect.left) / rect.width) * 2 - 1
  const ny = -((y - rect.top) / rect.height) * 2 + 1
  _ray.origin.set(nx, ny, -1).unproject(camera)
  _ray.direction.set(nx, ny, 1).unproject(camera).sub(_ray.origin).normalize()
  return _ray
}

/** Does a client point hit his body (capsule feet → head, `radius` metres)? */
export function hitsBody(me: Me, camera: THREE.Camera, rect: DOMRect, x: number, y: number, radius = 0.36) {
  const p = me.avatar.root.position
  _s0.set(p.x, p.y + 0.2, p.z)
  _s1.set(p.x, p.y + 1.65, p.z)
  return rayAt(camera, rect, x, y).distanceSqToSegment(_s0, _s1) < radius * radius
}

/** Client coordinates of a world point */
export function screenOf(camera: THREE.Camera, rect: DOMRect, x: number, y: number, z: number): [number, number] {
  _v.set(x, y, z).project(camera)
  return [rect.left + ((_v.x + 1) / 2) * rect.width, rect.top + ((1 - _v.y) / 2) * rect.height]
}

/**
 * Mobile gestures on the canvas. One finger belongs to the page (touch-action:
 * pan-y scrolls it); walking, sitting and hopping live on the button bar.
 *   two fingers      → pinch zoom (clamped) + twist to turn the camera
 *   tap him          → hop          long-press him → emote wheel
 *   tap the chair    → sit down / stand up
 */
export class TouchControls {
  enabled = false
  /** Pinch zoom range (camera distance, metres) */
  minDist = 4
  maxDist = 14
  onLongPress: () => void = () => {}
  private pts = new Map<number, [number, number]>()
  private one: { x: number; y: number; t: number; id: number; timer: number; fired: boolean } | null = null
  private pinch: { d: number; ang: number; dist: number; yaw: number } | null = null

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
    window.addEventListener('pointercancel', this.onCancel)
    el.addEventListener('contextmenu', this.onContext)
  }

  private onDown = (e: PointerEvent) => {
    if (!this.enabled || e.pointerType === 'mouse') return
    this.pts.set(e.pointerId, [e.clientX, e.clientY])
    if (this.pts.size === 1) {
      const onMe = hitsBody(this.me, this.rig.camera, this.el.getBoundingClientRect(), e.clientX, e.clientY)
      const o = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, timer: 0, fired: false }
      if (onMe) {
        o.timer = window.setTimeout(() => {
          o.fired = true
          this.onLongPress()
        }, 520)
      }
      this.one = o
    } else if (this.pts.size === 2) {
      this.cancelOne()
      const [a, b] = [...this.pts.values()]
      this.pinch = {
        d: Math.hypot(a[0] - b[0], a[1] - b[1]),
        ang: Math.atan2(b[1] - a[1], b[0] - a[0]),
        dist: this.rig.distT,
        yaw: this.rig.yawT,
      }
    }
  }

  private cancelOne() {
    if (this.one) window.clearTimeout(this.one.timer)
    this.one = null
  }

  private onMove = (e: PointerEvent) => {
    if (!this.enabled || !this.pts.has(e.pointerId)) return
    this.pts.set(e.pointerId, [e.clientX, e.clientY])
    if (this.pinch && this.pts.size >= 2) {
      const [a, b] = [...this.pts.values()]
      const d = Math.hypot(a[0] - b[0], a[1] - b[1])
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0])
      this.rig.distT = THREE.MathUtils.clamp((this.pinch.dist * this.pinch.d) / Math.max(20, d), this.minDist, this.maxDist)
      this.rig.yawT = this.pinch.yaw - (ang - this.pinch.ang)
      this.me.lastInput = this.me.clock
      return
    }
    const o = this.one
    if (o && o.id === e.pointerId && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) this.cancelOne()
  }

  private onUp = (e: PointerEvent) => {
    if (!this.pts.has(e.pointerId)) return
    this.pts.delete(e.pointerId)
    if (this.pts.size < 2) this.pinch = null
    const o = this.one
    if (!this.enabled || !o || o.id !== e.pointerId) return
    this.cancelOne()
    if (o.fired) return
    if (Math.hypot(e.clientX - o.x, e.clientY - o.y) < 12 && performance.now() - o.t < 400) this.tap(e.clientX, e.clientY)
  }

  /** The browser took the gesture (vertical scroll) */
  private onCancel = (e: PointerEvent) => {
    this.pts.delete(e.pointerId)
    if (this.pts.size < 2) this.pinch = null
    if (this.one?.id === e.pointerId) this.cancelOne()
  }

  /** Long-press on a phone would otherwise open the browser's own menu */
  private onContext = (e: Event) => {
    if (this.enabled) e.preventDefault()
  }

  tap(x: number, y: number) {
    const me = this.me
    me.lastInput = me.clock
    const rect = this.el.getBoundingClientRect()
    const cam = this.rig.camera
    const seat = me.chair.seatPoint(_v)
    const [cx, cy] = screenOf(cam, rect, seat.x, seat.y, seat.z)
    const onChair = Math.hypot(x - cx, y - cy) < 56
    const onMe = hitsBody(me, cam, rect, x, y)
    // seated: he is on the chair, so either tap means "stand up"
    if (me.seatedNow && (onChair || onMe)) {
      if (me.state !== 'sittingDown' && me.state !== 'standingUp') me.go('standingUp')
      return
    }
    if (onMe) return me.hop()
    if (onChair) me.emote('sit')
  }

  dispose() {
    this.cancelOne()
    this.el.removeEventListener('pointerdown', this.onDown)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onCancel)
    this.el.removeEventListener('contextmenu', this.onContext)
  }
}

/**
 * Strip: the canvas lets every pointer through (pointer-events: none) so the page
 * under the bar stays clickable. A tap/click that lands on him makes him hop.
 */
export class StripTap {
  enabled = false
  private me: Me
  private el: HTMLElement
  private camera: () => THREE.Camera

  constructor(el: HTMLElement, me: Me, camera: () => THREE.Camera) {
    this.el = el
    this.me = me
    this.camera = camera
    window.addEventListener('pointerdown', this.onDown)
    window.addEventListener('pointerup', this.onUp)
    window.addEventListener('pointercancel', this.onUp)
  }

  onLongPress: () => void = () => {}
  private press: { id: number; x: number; y: number; timer: number; fired: boolean } | null = null

  private onDown = (e: PointerEvent) => {
    if (!this.enabled || (e.pointerType === 'mouse' && e.button !== 0)) return
    const rect = this.el.getBoundingClientRect()
    if (!hitsBody(this.me, this.camera(), rect, e.clientX, e.clientY, 0.42)) return
    // hop on release; holding (touch) opens the emote wheel instead
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY, timer: 0, fired: false }
    if (e.pointerType !== 'mouse') {
      p.timer = window.setTimeout(() => {
        p.fired = true
        this.onLongPress()
      }, 520)
    }
    this.press = p
  }

  private onUp = (e: PointerEvent) => {
    const p = this.press
    if (!p || p.id !== e.pointerId) return
    window.clearTimeout(p.timer)
    this.press = null
    if (!p.fired && e.type === 'pointerup' && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 14) this.me.hop()
  }

  dispose() {
    window.removeEventListener('pointerdown', this.onDown)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onUp)
  }
}

/**
 * Strip autopilot: strolls from one end of the bar to the other, pauses, now and
 * then dances or has a coffee. Hands over to the visitor while they steer.
 */
export class Wander {
  enabled = false
  private dir = 1
  private next = 1.5

  update(me: Me, minX: number, maxX: number) {
    if (!this.enabled) return
    if (me.clock - me.lastInput < 6) {
      this.next = Math.max(this.next, me.clock + 2)
      return
    }
    if (me.state !== 'idle' || me.steer) return
    if (me.clock < me.talkUntil) {
      this.next = Math.max(this.next, me.clock + 1.5)
      return
    }
    if (this.next < 0) {
      // just arrived / finished: pause a moment
      this.next = me.clock + 1.2 + Math.random() * 2.8
      return
    }
    if (me.clock < this.next) return
    this.next = -1
    const r = Math.random()
    if (r < 0.12) return void me.go('dance')
    if (r < 0.2) return void me.go('drinking')
    // mostly end to end, sometimes stop halfway
    const span = maxX - minX
    const end = this.dir > 0 ? maxX : minX
    const x = r < 0.35 ? THREE.MathUtils.clamp(me.pos.x + this.dir * span * (0.25 + Math.random() * 0.3), minX, maxX) : end
    if (Math.abs(x - me.pos.x) < 0.3 || x === end) this.dir = -this.dir
    me.steer = new THREE.Vector3(x, 0, 0)
    me.steerRun = false
  }
}
