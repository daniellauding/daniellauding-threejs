import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Horse, RideProfile } from './horse'
import { mapHooks } from '../maps/hooks'

/**
 * Vehicles you drive like the horses (src/tps/mount.ts, stable.ts): a jeep and a quad
 * bike, low-poly boxes in code (no asset to load). They plug into the mount as a
 * `Horse` with a `ride` profile: their own top speed, grip and turning, the rider's
 * seat height, and an animation (wheels turn, the body tilts with the ground under
 * its wheels). Facing +z, wheels on y = 0; the driver's seat is over the root.
 */

export type VehicleKind = 'jeep' | 'quad'

const _p = new THREE.Vector3()

function tiltOnGround(h: Horse, len: number, wid: number, dt: number) {
  const f = mapHooks.floorAt
  if (!f) { h.body.rotation.x *= 0.8; h.body.rotation.z *= 0.8; return }
  const r = h.root
  const yaw = r.rotation.y
  const fx = Math.sin(yaw), fz = Math.cos(yaw)
  const lx = Math.cos(yaw), lz = -Math.sin(yaw)
  r.getWorldPosition(_p)
  const y = _p.y + 1
  const front = f(_p.x + fx * len / 2, y, _p.z + fz * len / 2)
  const back = f(_p.x - fx * len / 2, y, _p.z - fz * len / 2)
  const left = f(_p.x + lx * wid / 2, y, _p.z + lz * wid / 2)
  const right = f(_p.x - lx * wid / 2, y, _p.z - lz * wid / 2)
  const pitch = -Math.atan2(front - back, len)
  const roll = Math.atan2(left - right, wid)
  const k = Math.min(1, dt * 8)
  h.body.rotation.x += (pitch - h.body.rotation.x) * k
  h.body.rotation.z += (roll - h.body.rotation.z) * k
}

let shared: { body: THREE.MeshStandardMaterial; glass: THREE.MeshStandardMaterial } | null = null
/** One vertex-coloured material for every vehicle's body and wheels, one for the glass */
function materials() {
  shared ??= {
    body: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.7, metalness: 0.05 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x26333d, roughness: 0.2, metalness: 0.3, transparent: true, opacity: 0.55 }),
  }
  return shared
}

/** Boxes and shapes in one colour each, merged into a single mesh (a vehicle is a few draw calls, not dozens) */
class Parts {
  private list: THREE.BufferGeometry[] = []
  add(geo: THREE.BufferGeometry, color: number, m?: THREE.Matrix4) {
    const g = geo.index ? geo.toNonIndexed() : geo
    if (g !== geo) geo.dispose()
    g.deleteAttribute('uv')
    if (m) g.applyMatrix4(m)
    const c = new THREE.Color(color)
    const n = g.getAttribute('position').count
    const col = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    this.list.push(g)
  }
  box(w: number, h: number, d: number, color: number, x: number, y: number, z: number) {
    this.add(new THREE.BoxGeometry(w, h, d), color, new THREE.Matrix4().makeTranslation(x, y, z))
  }
  geometry() {
    const geo = mergeGeometries(this.list, false)
    for (const l of this.list) l.dispose()
    this.list = []
    return geo
  }
  mesh(parent: THREE.Object3D, material: THREE.Material, at?: THREE.Vector3) {
    const geo = this.geometry()
    const mesh = new THREE.Mesh(geo, material)
    if (at) mesh.position.copy(at)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
}

export function buildVehicle(kind: VehicleKind): Horse {
  const M = materials()
  const root = new THREE.Group()
  root.name = 'mount'
  const body = new THREE.Group()
  root.add(body)
  const TYRE = 0x222428, RIM = 0x8a949b
  /** the four wheels: one InstancedMesh (tyre and hub), turned about their axles in `spin` */
  const wheelAt: THREE.Vector3[] = []
  let wheelMesh: THREE.InstancedMesh | null = null
  let turn = 0
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _one = new THREE.Vector3(1, 1, 1), _x = new THREE.Vector3(1, 0, 0)
  const wheels = (list: ReadonlyArray<readonly [number, number]>, r: number, w: number, parent: THREE.Object3D) => {
    const p = new Parts()
    p.add(new THREE.CylinderGeometry(r, r, w, 10).rotateZ(Math.PI / 2), TYRE)
    p.box(w + 0.02, r * 0.9, r * 0.25, RIM, 0, 0, 0)
    const geo = p.geometry()
    wheelMesh = new THREE.InstancedMesh(geo, M.body, list.length)
    wheelMesh.castShadow = true
    for (const [x, z] of list) wheelAt.push(new THREE.Vector3(x, r, z))
    parent.add(wheelMesh)
    spin(0, r)
  }
  const spin = (dist: number, r: number) => {
    if (!wheelMesh) return
    turn += dist / r
    _q.setFromAxisAngle(_x, turn)
    wheelAt.forEach((at, i) => wheelMesh!.setMatrixAt(i, _m.compose(at, _q, _one)))
    wheelMesh.instanceMatrix.needsUpdate = true
    wheelMesh.computeBoundingSphere()
  }

  let ride: RideProfile
  let reinsY: number
  if (kind === 'jeep') {
    // the driver sits on the left (+x when facing +z): the body is shifted so his seat is over the root
    const shell = new THREE.Group()
    shell.position.x = -0.42
    body.add(shell)
    const PAINT = 0x6b7a4a, DARK = 0x45502f, SEAT = 0x2b2b30, LAMP = 0xf2d27a
    const p = new Parts()
    p.box(1.8, 0.55, 3.7, PAINT, 0, 0.72, 0) // tub
    p.box(1.82, 0.3, 1.3, PAINT, 0, 1.12, 1.15) // bonnet
    p.box(1.86, 0.12, 0.7, DARK, 0, 0.86, 1.9) // bumper
    p.box(1.7, 0.08, 0.08, DARK, 0, 1.78, 0.48) // windscreen frame
    for (const x of [-0.83, 0.83]) p.box(0.06, 0.62, 0.06, DARK, x, 1.48, 0.48)
    // roll bar and seats
    p.box(1.7, 0.07, 0.07, DARK, 0, 1.85, -0.55)
    for (const x of [-0.83, 0.83]) p.box(0.07, 0.9, 0.07, DARK, x, 1.42, -0.55)
    for (const x of [-0.42, 0.42]) {
      p.box(0.5, 0.12, 0.5, SEAT, x, 1.0, -0.15)
      p.box(0.5, 0.55, 0.1, SEAT, x, 1.3, -0.42)
    }
    // steering wheel in front of the driver (over the root), lamps, spare wheel
    p.add(new THREE.TorusGeometry(0.17, 0.025, 5, 12), DARK, new THREE.Matrix4().compose(new THREE.Vector3(0.42, 1.28, 0.25), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.9, 0, 0)), new THREE.Vector3(1, 1, 1)))
    for (const x of [-0.6, 0.6]) p.box(0.28, 0.14, 0.04, LAMP, x, 1.05, 1.86)
    p.add(new THREE.CylinderGeometry(0.36, 0.36, 0.22, 10).rotateX(Math.PI / 2), TYRE, new THREE.Matrix4().makeTranslation(0, 1.0, -1.95))
    p.mesh(shell, M.body)
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.55, 0.06), M.glass)
    glass.position.set(0, 1.5, 0.48)
    shell.add(glass)
    wheels([[-0.86, 1.2], [0.86, 1.2], [-0.86, -1.2], [0.86, -1.2]], 0.42, 0.32, shell)
    reinsY = 1.42
    ride = {
      kind, label: 'Jeep', speed: 26, accel: 9, brake: 14, turnSlow: 2.2, turnFast: 1.1, seatY: 0.42, straddle: false,
      animate: (h, speed, dt) => {
        if (speed > 0.05) spin(speed * dt, 0.42)
        tiltOnGround(h, 2.4, 1.7, dt)
      },
    }
  } else {
    const PAINT = 0xd8692e, DARK = 0x2a2a30
    const p = new Parts()
    p.box(0.8, 0.35, 1.5, PAINT, 0, 0.62, 0.05) // frame
    p.box(0.95, 0.12, 0.55, PAINT, 0, 0.86, 0.72) // front rack
    p.box(0.95, 0.12, 0.55, PAINT, 0, 0.86, -0.6) // back rack
    p.box(0.42, 0.16, 0.7, DARK, 0, 0.88, -0.05) // seat
    p.box(0.12, 0.4, 0.12, DARK, 0, 1.0, 0.55) // steering column
    p.box(0.75, 0.06, 0.06, DARK, 0, 1.2, 0.6) // handlebar
    p.mesh(body, M.body)
    wheels([[-0.52, 0.62], [0.52, 0.62], [-0.52, -0.55], [0.52, -0.55]], 0.33, 0.3, body)
    reinsY = 1.36
    ride = {
      kind, label: 'Quad', speed: 22, accel: 11, brake: 14, turnSlow: 3.0, turnFast: 1.6, seatY: 0.34, straddle: true,
      animate: (h, speed, dt) => {
        if (speed > 0.05) spin(speed * dt, 0.33)
        tiltOnGround(h, 1.2, 1.04, dt)
      },
    }
  }
  // the mount's bits a horse has: none move here (legs/neck/tail are empty groups)
  return { root, body, legs: [], neck: new THREE.Group(), tail: new THREE.Group(), reins: new THREE.Vector3(0, reinsY, 0.45), ride }
}
