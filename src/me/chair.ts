import * as THREE from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import type { DeskCorner } from './world'
import type { Bounds } from './physics'

export const CHAIR_HEIGHT = 1.02
/** Seat point sits this far in front of the chair's centre (towards the knees) */
export const SEAT_FORWARD = 0.02
export const CHAIR_RADIUS = 0.3

const _v = new THREE.Vector3()

/**
 * Office chair as its own object. One mesh (wheels are baked in), so rolling is
 * sold with a small wobble + bob instead of spinning wheels.
 *
 * The model's facing is auto-detected (the backrest side is the back), then the
 * mesh is turned so +Z local = the direction a sitter faces.
 */
export class Chair {
  readonly group = new THREE.Group()
  private readonly wobble = new THREE.Group()
  readonly vel = new THREE.Vector2()
  spin = 0
  seatY = 0.5
  /** Hop height (Space while seated: chair and rider jump together) */
  lift = 0
  private liftV = 0
  /** Rolling back to its spot at the desk, facing the screen */
  homing = false
  /** Last position not inside the desk or the wall */
  private lastFree = new THREE.Vector2()
  private phase = 0
  /** Home spot (tucked in at the desk) */
  readonly home = new THREE.Vector3()
  homeYaw = 0

  constructor(gltf: GLTF) {
    const m = gltf.scene
    const bb = new THREE.Box3().setFromObject(m)
    const sz = bb.getSize(new THREE.Vector3())
    const k = CHAIR_HEIGHT / sz.y
    m.scale.setScalar(k)
    const c = bb.getCenter(new THREE.Vector3())
    m.position.set(-c.x * k, -bb.min.y * k, -c.z * k)
    m.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) {
        mesh.castShadow = true
        mesh.receiveShadow = true
        const mat = mesh.material as THREE.MeshStandardMaterial
        if (mat && 'roughness' in mat) mat.roughness = 0.7
      }
    })
    const holder = new THREE.Group()
    holder.add(m)
    holder.updateMatrixWorld(true)

    // Backrest = vertices well above the seat; its centre is behind the seat
    const back = new THREE.Vector3()
    let n = 0
    holder.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      const pos = mesh.geometry.getAttribute('position')
      for (let i = 0; i < pos.count; i += 7) {
        _v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
        if (_v.y > CHAIR_HEIGHT * 0.78) {
          back.add(_v)
          n++
        }
      }
    })
    if (n) back.divideScalar(n)
    const yaw = Math.atan2(-back.x, -back.z) // forward = away from backrest
    holder.rotation.y = -yaw
    holder.updateMatrixWorld(true)

    // Seat height: ray straight down just in front of the centre
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 2, 0.06), new THREE.Vector3(0, -1, 0))
    const hit = ray.intersectObject(holder, true).find((h) => h.point.y > 0.25 && h.point.y < 0.8)
    if (hit) this.seatY = hit.point.y

    this.wobble.add(holder)
    this.group.add(this.wobble)
  }

  get position() {
    return this.group.position
  }

  get yaw() {
    return this.group.rotation.y
  }

  set yaw(v: number) {
    this.group.rotation.y = v
  }

  forward(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw))
  }

  /** Where the hips should be when seated (world, y = seat height) */
  seatPoint(out = new THREE.Vector3()) {
    this.forward(out).multiplyScalar(SEAT_FORWARD).add(this.group.position)
    out.y = this.seatY
    return out
  }

  setHome(p: THREE.Vector3, yaw: number) {
    this.lastFree.set(p.x, p.z)
    this.home.copy(p)
    this.homeYaw = yaw
    this.group.position.copy(p)
    this.yaw = yaw
  }

  isHome(tol = 0.35) {
    return this.group.position.distanceTo(this.home) < tol
  }

  /** Knock the chair: impulse along dir (unit xz) + some spin */
  push(dx: number, dz: number, amount: number, spin: number) {
    this.vel.x += dx * amount
    this.vel.y += dz * amount
    this.spin += spin
  }

  /**
   * @param drive  desired velocity while someone rides it (world xz), or null
   * @param faceTravel  turn the chair towards the direction of travel
   */
  /** Chair + rider hop (only from the floor) */
  hop() {
    if (this.lift > 0.001) return
    this.liftV = 4.2
    this.lift = 0.001
    // a small playful twist; small enough that he scoots back to face the screen
    this.spin += 0.8
  }

  update(dt: number, desk: DeskCorner | null, bounds: Bounds, drive: THREE.Vector2 | null) {
    if (this.lift > 0 || this.liftV) {
      this.liftV -= 15 * dt
      this.lift = Math.max(0, this.lift + this.liftV * dt)
      if (this.lift === 0) this.liftV = 0
    }
    if (this.homing) {
      // glide straight to the desk spot and turn to the screen
      const p = this.group.position
      const d = p.distanceTo(this.home)
      const k = 1 - Math.exp(-dt * 5)
      p.lerp(this.home, k)
      this.yaw += angleDiff(this.homeYaw, this.yaw) * k
      this.vel.set(0, 0)
      this.spin = 0
      if (d < 0.01 && Math.abs(angleDiff(this.homeYaw, this.yaw)) < 0.02) {
        p.copy(this.home)
        this.yaw = this.homeYaw
        this.homing = false
        this.lastFree.set(p.x, p.z)
      }
      this.group.position.y = this.lift
      return
    }
    if (drive) {
      const a = 1 - Math.exp(-dt * 6)
      this.vel.x += (drive.x - this.vel.x) * a
      this.vel.y += (drive.y - this.vel.y) * a
    } else {
      const f = Math.exp(-dt * 2.2)
      this.vel.multiplyScalar(f)
    }
    const p = this.group.position
    const nx = p.x + this.vel.x * dt
    const nz = p.z + this.vel.y * dt
    // Desk/wall: blocked where anything is taller than the seat front edge
    const blocked = (x: number, z: number) => !!desk && desk.heightUnder(x, z, CHAIR_RADIUS * 0.75) > 0.6
    // anything else moved it into the desk/wall (a bump): back to the last free spot.
    // Its own place at the desk counts as free (tucked in, the grid touches the desk).
    const atHome = Math.hypot(p.x - this.home.x, p.z - this.home.z) < 0.35
    if (!atHome && blocked(p.x, p.z)) {
      p.x = this.lastFree.x
      p.z = this.lastFree.y
      this.vel.set(0, 0)
    }
    if (!blocked(nx, p.z)) p.x = nx
    else this.vel.x *= -0.25
    if (!blocked(p.x, nz)) p.z = nz
    else this.vel.y *= -0.25
    // Play-area edges
    if (p.x < bounds.minX + CHAIR_RADIUS) { p.x = bounds.minX + CHAIR_RADIUS; this.vel.x = Math.abs(this.vel.x) * 0.4 }
    if (p.x > bounds.maxX - CHAIR_RADIUS) { p.x = bounds.maxX - CHAIR_RADIUS; this.vel.x = -Math.abs(this.vel.x) * 0.4 }
    if (p.z < bounds.minZ + CHAIR_RADIUS) { p.z = bounds.minZ + CHAIR_RADIUS; this.vel.y = Math.abs(this.vel.y) * 0.4 }
    if (p.z > bounds.maxZ - CHAIR_RADIUS) { p.z = bounds.maxZ - CHAIR_RADIUS; this.vel.y = -Math.abs(this.vel.y) * 0.4 }

    if (atHome || !blocked(p.x, p.z)) this.lastFree.set(p.x, p.z)
    this.yaw += this.spin * dt
    this.spin *= Math.exp(-dt * 1.6)
    if (Math.abs(this.spin) < 0.01) this.spin = 0

    // Rolling wobble: small tilt + bob proportional to speed
    const speed = this.vel.length()
    this.phase += dt * (8 + speed * 10)
    const amt = Math.min(speed / 1.5, 1)
    this.wobble.rotation.z = Math.sin(this.phase) * 0.014 * amt
    this.wobble.rotation.x = Math.sin(this.phase * 0.5 + 1) * 0.01 * amt
    this.wobble.position.y = Math.abs(Math.sin(this.phase)) * 0.006 * amt
    this.group.position.y = this.lift
  }

  /** Turn towards a yaw (shortest way) */
  turnTowards(yaw: number, rate: number, dt: number) {
    this.yaw += angleDiff(yaw, this.yaw) * (1 - Math.exp(-rate * dt))
  }

  /** Current wobble offset (applied to the rider too) */
  get wobbleY() {
    return this.wobble.position.y
  }
}

export function angleDiff(a: number, b: number) {
  let d = (a - b) % (Math.PI * 2)
  if (d > Math.PI) d -= Math.PI * 2
  if (d < -Math.PI) d += Math.PI * 2
  return d
}
