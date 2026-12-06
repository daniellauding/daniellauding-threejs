import * as THREE from 'three'

export interface CameraHome {
  yaw: number
  pitch: number
  distance: number
  target: THREE.Vector3
}

/**
 * Orbit camera: right-drag or Shift+drag orbits, Q turns 45°, R resets,
 * wheel/+/- zooms. Everything eases towards its target value.
 */
export class OrbitRig {
  readonly camera: THREE.PerspectiveCamera
  yaw: number
  pitch: number
  distance: number
  readonly target = new THREE.Vector3()
  yawT: number
  pitchT: number
  distT: number
  readonly targetT = new THREE.Vector3()
  /** Extra target follow (0 = fixed, 1 = locked on the character) */
  follow = 0.35
  private drag: { x: number; y: number; yaw: number; pitch: number; id: number } | null = null

  private home: CameraHome
  private el: HTMLElement
  private wheel: 'always' | 'modifier'

  constructor(home: CameraHome, el: HTMLElement, wheel: 'always' | 'modifier') {
    this.home = home
    this.el = el
    this.wheel = wheel
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100)
    this.yaw = this.yawT = home.yaw
    this.pitch = this.pitchT = home.pitch
    this.distance = this.distT = home.distance
    this.target.copy(home.target)
    this.targetT.copy(home.target)
    el.addEventListener('pointerdown', this.onDown)
    window.addEventListener('pointermove', this.onMove)
    window.addEventListener('pointerup', this.onUp)
    el.addEventListener('contextmenu', this.onContext)
    el.addEventListener('wheel', this.onWheel, { passive: false })
  }

  /** Close-up (monitor): blends the orbit camera towards this pose, 0..1 */
  private focusW = 0
  private focusOn = false
  private readonly focusPos = new THREE.Vector3()
  private readonly focusLook = new THREE.Vector3()
  private readonly _p = new THREE.Vector3()
  private readonly _l = new THREE.Vector3()

  /** Glide to a close-up (camera at `pos` looking at `look`), or back with null */
  focus(pos: THREE.Vector3 | null, look?: THREE.Vector3) {
    this.focusOn = !!pos
    if (pos && look) {
      this.focusPos.copy(pos)
      this.focusLook.copy(look)
    }
  }

  get focused() {
    return this.focusOn
  }

  /** 0..1 how far into the close-up the camera is */
  get focusAmount() {
    return this.focusW
  }

  /** True while the user is orbiting (so a left-drag is not also a grab) */
  get orbiting() {
    return this.drag !== null
  }

  wantsOrbit(e: PointerEvent) {
    return e.button === 2 || (e.button === 0 && e.shiftKey)
  }

  private onDown = (e: PointerEvent) => {
    if (!this.wantsOrbit(e)) return
    this.drag = { x: e.clientX, y: e.clientY, yaw: this.yawT, pitch: this.pitchT, id: e.pointerId }
    e.preventDefault()
  }

  private onMove = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.id) return
    this.yawT = this.drag.yaw - (e.clientX - this.drag.x) * 0.006
    this.pitchT = THREE.MathUtils.clamp(this.drag.pitch + (e.clientY - this.drag.y) * 0.004, -0.05, 1.2)
  }

  private onUp = (e: PointerEvent) => {
    if (this.drag && e.pointerId === this.drag.id) this.drag = null
  }

  private onContext = (e: Event) => e.preventDefault()

  private onWheel = (e: WheelEvent) => {
    if (this.wheel === 'modifier' && !e.ctrlKey && !e.altKey && !e.metaKey) return
    e.preventDefault()
    this.zoom(e.deltaY * 0.01)
  }

  /** Zoom range (camera distance, metres) */
  minDist = 3
  maxDist = 18

  zoom(d: number) {
    this.distT = THREE.MathUtils.clamp(this.distT + d, this.minDist, this.maxDist)
  }

  turn(d: number) {
    this.yawT += d
  }

  reset() {
    this.yawT = this.home.yaw
    this.pitchT = this.home.pitch
    this.distT = this.home.distance
  }

  /** New home view (mode change / resize); snaps there */
  setHome(home: CameraHome) {
    this.home = { ...home, target: home.target.clone() }
    this.snap(home.yaw, home.pitch, home.distance, home.target)
  }

  /** Jump straight to a view (tests/screenshots) */
  snap(yaw: number, pitch: number, distance: number, target?: THREE.Vector3) {
    this.yaw = this.yawT = yaw
    this.pitch = this.pitchT = pitch
    this.distance = this.distT = distance
    if (target) {
      this.target.copy(target)
      this.targetT.copy(target)
    }
  }

  /** Forward direction of the camera on the floor plane (for camera-relative movement) */
  floorBasis(fwd: THREE.Vector3, right: THREE.Vector3) {
    fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))
    right.set(-fwd.z, 0, fwd.x)
  }

  update(dt: number, focus: THREE.Vector3 | null) {
    const a = 1 - Math.exp(-dt * 8)
    this.yaw += (this.yawT - this.yaw) * a
    this.pitch += (this.pitchT - this.pitch) * a
    this.distance += (this.distT - this.distance) * a
    if (focus) this.targetT.lerpVectors(this.home.target, focus, this.follow).setY(this.home.target.y)
    this.target.lerp(this.targetT, 1 - Math.exp(-dt * 3))
    const c = Math.cos(this.pitch)
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * c * this.distance,
      this.target.y + Math.sin(this.pitch) * this.distance,
      this.target.z + Math.cos(this.yaw) * c * this.distance,
    )
    this.camera.lookAt(this.target)
    this.focusW += ((this.focusOn ? 1 : 0) - this.focusW) * Math.min(1, dt * 3.5)
    if (this.focusW > 0.002) {
      const e = this.focusW * this.focusW * (3 - 2 * this.focusW)
      this._p.copy(this.camera.position).lerp(this.focusPos, e)
      this._l.copy(this.target).lerp(this.focusLook, e)
      this.camera.position.copy(this._p)
      this.camera.lookAt(this._l)
    }
  }

  /** Horizontal shift of the picture in px (frames the scene left/right without changing the perspective) */
  viewShift = 0

  resize(w: number, h: number) {
    this.camera.aspect = w / Math.max(h, 1)
    if (this.viewShift) this.camera.setViewOffset(w, h, this.viewShift, 0, w, h)
    else this.camera.clearViewOffset()
    this.camera.updateProjectionMatrix()
  }

  dispose() {
    this.el.removeEventListener('pointerdown', this.onDown)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    this.el.removeEventListener('contextmenu', this.onContext)
    this.el.removeEventListener('wheel', this.onWheel)
  }
}
