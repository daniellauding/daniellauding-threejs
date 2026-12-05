import * as THREE from 'three'
import type { Me } from './me'
import type { OrbitRig } from './camera'

const _ray = new THREE.Ray()
const _p = new THREE.Vector3()
const _seg0 = new THREE.Vector3()
const _seg1 = new THREE.Vector3()
const _n = new THREE.Vector3()

/**
 * Left-drag on the character picks him up; letting go with speed throws him.
 * A click without dragging makes him dance. Right-drag / Shift-drag belongs to
 * the camera and is ignored here.
 */
export class Grab {
  private down: { x: number; y: number; id: number; t: number } | null = null
  private dragging = false
  /** Off in the strip/mobile modes (touch drag means walk/turn there) */
  enabled = true
  private plane = new THREE.Plane()
  private offset = new THREE.Vector3()
  private ndc = new THREE.Vector2()

  private el: HTMLElement
  private me: Me
  private rig: OrbitRig

  constructor(el: HTMLElement, me: Me, rig: OrbitRig) {
    this.el = el
    this.me = me
    this.rig = rig
    el.addEventListener('pointerdown', this.onDown)
    el.addEventListener('pointermove', this.onHover)
    window.addEventListener('pointermove', this.onMove)
    window.addEventListener('pointerup', this.onUp)
    window.addEventListener('pointercancel', this.onUp)
  }

  private rayFrom(e: { clientX: number; clientY: number }) {
    const r = this.el.getBoundingClientRect()
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    _ray.origin.setFromMatrixPosition(this.rig.camera.matrixWorld)
    _ray.direction.set(this.ndc.x, this.ndc.y, 0.5).unproject(this.rig.camera).sub(_ray.origin).normalize()
    return _ray
  }

  /** Does the pointer hit his body (a 0.32 m capsule from feet to head)? */
  hits(e: { clientX: number; clientY: number }) {
    const ray = this.rayFrom(e)
    const root = this.me.avatar.root.position
    _seg0.set(root.x, root.y + 0.25, root.z)
    _seg1.set(root.x, root.y + 1.6, root.z)
    const d2 = ray.distanceSqToSegment(_seg0, _seg1)
    return d2 < 0.32 * 0.32
  }

  private onHover = (e: PointerEvent) => {
    if (!this.enabled) return
    if (this.down || this.rig.orbiting) return
    this.el.style.cursor = this.hits(e) ? 'grab' : ''
  }

  private onDown = (e: PointerEvent) => {
    if (!this.enabled || e.button !== 0 || e.shiftKey || !this.hits(e)) return
    this.down = { x: e.clientX, y: e.clientY, id: e.pointerId, t: performance.now() }
    this.dragging = false
    this.el.setPointerCapture?.(e.pointerId)
    e.preventDefault()
  }

  private onMove = (e: PointerEvent) => {
    if (!this.down || e.pointerId !== this.down.id) return
    if (!this.dragging) {
      if (Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 6) return
      if (!this.me.go('held')) {
        this.down = null
        return
      }
      this.dragging = true
      this.el.style.cursor = 'grabbing'
      // drag plane faces the camera, through the grab point
      const root = this.me.avatar.root.position
      this.rig.camera.getWorldDirection(_n)
      _p.set(root.x, root.y + 0.9, root.z)
      this.plane.setFromNormalAndCoplanarPoint(_n, _p)
      const ray = this.rayFrom({ clientX: this.down.x, clientY: this.down.y })
      if (ray.intersectPlane(this.plane, this.offset)) this.offset.sub(this.me.pos)
      else this.offset.set(0, 0.9, 0)
      this.me.holdTarget.copy(this.me.pos)
    }
    const ray = this.rayFrom(e)
    if (ray.intersectPlane(this.plane, _p)) this.me.holdTarget.copy(_p.sub(this.offset))
  }

  private onUp = (e: PointerEvent) => {
    if (!this.down || e.pointerId !== this.down.id) return
    const quick = performance.now() - this.down.t < 350
    this.down = null
    this.el.style.cursor = ''
    if (this.dragging) {
      this.dragging = false
      this.me.release()
      return
    }
    if (quick) {
      if (this.me.state === 'dance') this.me.go('idle')
      else this.me.go('dance')
    }
  }

  dispose() {
    this.el.removeEventListener('pointerdown', this.onDown)
    this.el.removeEventListener('pointermove', this.onHover)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onUp)
  }
}
