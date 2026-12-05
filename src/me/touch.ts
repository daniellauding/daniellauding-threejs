import * as THREE from 'three'
import type { Me } from './me'
import type { OrbitRig } from './camera'

const _ray = new THREE.Ray()
const _s0 = new THREE.Vector3()
const _s1 = new THREE.Vector3()
const _v = new THREE.Vector3()
const _fwd = new THREE.Vector3()
const _right = new THREE.Vector3()
/** px/ms: faster than this is a swipe (walk there), slower a drag (turn the camera) */
const SWIPE_SPEED = 0.45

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
 * Mobile gestures on the canvas (touch-action: pan-y keeps vertical page scroll):
 *   quick horizontal swipe        → walk that way (camera-relative), further for a longer swipe
 *   slow one-finger drag sideways → turn the camera
 *   two fingers                   → pinch zoom + twist to turn
 *   tap the chair                 → sit down / stand up
 *   tap him                       → hop
 */
export class TouchControls {
  enabled = false
  private pts = new Map<number, [number, number]>()
  private one: { x: number; y: number; t: number; yaw: number; orbit: boolean; id: number } | null = null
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
  }

  private onDown = (e: PointerEvent) => {
    if (!this.enabled || e.pointerType === 'mouse') return
    this.pts.set(e.pointerId, [e.clientX, e.clientY])
    if (this.pts.size === 1) {
      this.one = { x: e.clientX, y: e.clientY, t: performance.now(), yaw: this.rig.yawT, orbit: false, id: e.pointerId }
    } else if (this.pts.size === 2) {
      const [a, b] = [...this.pts.values()]
      this.pinch = {
        d: Math.hypot(a[0] - b[0], a[1] - b[1]),
        ang: Math.atan2(b[1] - a[1], b[0] - a[0]),
        dist: this.rig.distT,
        yaw: this.rig.yawT,
      }
      this.one = null
    }
  }

  private onMove = (e: PointerEvent) => {
    if (!this.enabled || !this.pts.has(e.pointerId)) return
    this.pts.set(e.pointerId, [e.clientX, e.clientY])
    if (this.pinch && this.pts.size >= 2) {
      const [a, b] = [...this.pts.values()]
      const d = Math.hypot(a[0] - b[0], a[1] - b[1])
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0])
      this.rig.distT = THREE.MathUtils.clamp((this.pinch.dist * this.pinch.d) / Math.max(20, d), 3, 18)
      this.rig.yawT = this.pinch.yaw - (ang - this.pinch.ang)
      this.me.lastInput = this.me.clock
      return
    }
    const o = this.one
    if (!o || o.id !== e.pointerId) return
    const dx = e.clientX - o.x
    const dy = e.clientY - o.y
    // slow and sideways = turning the camera; a fast flick is decided on release
    const el = performance.now() - o.t
    if (!o.orbit && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) && el > 200 && Math.abs(dx) / el < SWIPE_SPEED) {
      o.orbit = true
      o.x = e.clientX // start turning from here, no jump
    }
    if (o.orbit) {
      this.rig.yawT = o.yaw - dx * 0.01
      this.me.lastInput = this.me.clock
    }
  }

  private onUp = (e: PointerEvent) => {
    if (!this.pts.has(e.pointerId)) return
    this.pts.delete(e.pointerId)
    if (this.pts.size < 2) this.pinch = null
    const o = this.one
    if (!this.enabled || !o || o.id !== e.pointerId) return
    this.one = null
    if (o.orbit) return
    const dx = e.clientX - o.x
    const dy = e.clientY - o.y
    const dt = performance.now() - o.t
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.3 && Math.abs(dx) / dt > SWIPE_SPEED * 0.8) return this.swipe(dx)
    if (Math.hypot(dx, dy) < 12 && dt < 400) this.tap(e.clientX, e.clientY)
  }

  /** The browser took the gesture (vertical scroll) */
  private onCancel = (e: PointerEvent) => {
    this.pts.delete(e.pointerId)
    if (this.pts.size < 2) this.pinch = null
    if (this.one?.id === e.pointerId) this.one = null
  }

  swipe(dx: number) {
    const me = this.me
    me.lastInput = me.clock
    if (me.seatedNow) {
      if (me.state !== 'sittingDown' && me.state !== 'standingUp') me.go('standingUp')
      return
    }
    if (!me.grounded) return
    this.rig.floorBasis(_fwd, _right)
    const far = Math.abs(dx) > 140
    const dist = far ? 2.4 : 1.2
    me.steer = new THREE.Vector3().copy(me.pos).addScaledVector(_right, Math.sign(dx) * dist)
    me.steerRun = far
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
    this.el.removeEventListener('pointerdown', this.onDown)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onCancel)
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
  }

  private onDown = (e: PointerEvent) => {
    if (!this.enabled || (e.pointerType === 'mouse' && e.button !== 0)) return
    const rect = this.el.getBoundingClientRect()
    if (hitsBody(this.me, this.camera(), rect, e.clientX, e.clientY, 0.42)) this.me.hop()
  }

  dispose() {
    window.removeEventListener('pointerdown', this.onDown)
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
