import * as THREE from 'three'
import type { VehicleState } from './vehicleSim'

/**
 * The mount: a stylised low-poly horse built from boxes (no asset to load).
 * Faces +Z, hooves on y = 0, saddle top at SADDLE_Y. Legs, neck and tail hang on
 * pivots so gallop() can swing them.
 */

export const SADDLE_Y = 1.42

export interface Horse {
  root: THREE.Group
  /** Everything above the legs: bobs with the gait */
  body: THREE.Group
  legs: THREE.Group[]
  neck: THREE.Group
  tail: THREE.Group
  /** Where the reins meet the neck, in horse space (the rider's hands go there) */
  reins: THREE.Vector3
  /** Not a horse: a vehicle (src/tps/vehicle.ts) with its own handling and look */
  ride?: RideProfile
  /** A vehicle's hit points, air and wreck state (src/tps/vehicleSim.ts) */
  veh?: VehicleState
  /** A vehicle: blackened as a burnt-out wreck, or clean again */
  wrecked?: (on: boolean) => void
}

/** How a vehicle drives (instead of the horse's MOUNT_* tuning) and how it animates */
export interface RideProfile {
  kind: string
  /** "Jeep": the prompt and the chat say it */
  label: string
  /** top speed (m/s), accelerations (m/s²), turn rates (rad/s) slow and at top speed */
  speed: number
  accel: number
  brake: number
  turnSlow: number
  turnFast: number
  /** rider's root above the ground */
  seatY: number
  /** legs apart round the body (a quad), or straight forward (a seat) */
  straddle: boolean
  /** every frame it is drawn: wheels, tilt (speed in m/s) */
  animate(h: Horse, speed: number, dt: number): void
}

export function buildHorse(): Horse {
  const coat = new THREE.MeshStandardMaterial({ color: 0x8a5634, roughness: 0.75, flatShading: true })
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a2418, roughness: 0.8, flatShading: true })
  const hoof = new THREE.MeshStandardMaterial({ color: 0x1d1622, roughness: 0.6 })
  // saddle cloth in the scene's pink rim-light colour, the saddle in deep indigo
  const cloth = new THREE.MeshStandardMaterial({ color: 0xff6b9d, roughness: 0.6 })
  const saddle = new THREE.MeshStandardMaterial({ color: 0x2a2a5e, roughness: 0.5, metalness: 0.2 })

  const box = (w: number, h: number, d: number, m: THREE.Material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m)
    mesh.castShadow = true
    mesh.receiveShadow = true
    return mesh
  }

  const root = new THREE.Group()
  root.name = 'mount'
  const body = new THREE.Group()
  root.add(body)

  const torso = box(0.56, 0.6, 1.5, coat)
  torso.position.set(0, 1.08, 0)
  body.add(torso)
  const chest = box(0.5, 0.5, 0.3, coat)
  chest.position.set(0, 1.02, 0.82)
  body.add(chest)
  const rump = box(0.54, 0.5, 0.3, coat)
  rump.position.set(0, 1.12, -0.8)
  body.add(rump)

  const clothM = box(0.6, 0.08, 0.62, cloth)
  clothM.position.set(0, 1.39, 0.02)
  body.add(clothM)
  const seat = box(0.42, 0.08, 0.5, saddle)
  seat.position.set(0, SADDLE_Y - 0.04, 0.02)
  body.add(seat)
  const horn = box(0.1, 0.12, 0.08, saddle)
  horn.position.set(0, SADDLE_Y + 0.04, 0.26)
  body.add(horn)

  // neck: pivots at the withers, leans forward
  const neck = new THREE.Group()
  neck.position.set(0, 1.25, 0.72)
  neck.rotation.x = 0.62
  body.add(neck)
  const neckM = box(0.3, 0.8, 0.36, coat)
  neckM.position.set(0, 0.36, 0)
  neck.add(neckM)
  const mane = box(0.08, 0.84, 0.1, dark)
  mane.position.set(0, 0.38, -0.2)
  neck.add(mane)
  const head = new THREE.Group()
  head.position.set(0, 0.74, 0.04)
  head.rotation.x = 0.95
  neck.add(head)
  const skull = box(0.28, 0.3, 0.62, coat)
  skull.position.set(0, 0, 0.24)
  head.add(skull)
  const muzzle = box(0.24, 0.22, 0.16, dark)
  muzzle.position.set(0, -0.03, 0.56)
  head.add(muzzle)
  for (const x of [-0.08, 0.08]) {
    const ear = box(0.06, 0.16, 0.05, coat)
    ear.position.set(x, 0.2, 0.02)
    head.add(ear)
  }

  // tail
  const tail = new THREE.Group()
  tail.position.set(0, 1.28, -0.95)
  tail.rotation.x = -0.5
  body.add(tail)
  const tailM = box(0.12, 0.7, 0.12, dark)
  tailM.position.set(0, -0.32, -0.02)
  tail.add(tailM)

  // legs: pivot at the top, hoof at y = 0 when straight
  const legs: THREE.Group[] = []
  for (const [x, z] of [[-0.18, 0.6], [0.18, 0.6], [-0.18, -0.6], [0.18, -0.6]] as const) {
    const leg = new THREE.Group()
    leg.position.set(x, 0.86, z)
    root.add(leg)
    const upper = box(0.17, 0.5, 0.2, coat)
    upper.position.set(0, -0.22, 0)
    leg.add(upper)
    const lower = box(0.12, 0.36, 0.13, coat)
    lower.position.set(0, -0.62, 0)
    leg.add(lower)
    const h = box(0.15, 0.08, 0.17, hoof)
    h.position.set(0, -0.82, 0.01)
    leg.add(h)
    legs.push(leg)
  }

  return { root, body, legs, neck, tail, reins: new THREE.Vector3(0, 1.62, 0.62) }
}

/**
 * Gait from speed: a four-beat walk blending into a gallop (legs swing wider and
 * faster, body bobs, head nods). `phase` is advanced by the caller.
 */
export function animateHorse(h: Horse, phase: number, speed: number, t: number) {
  const k = Math.min(1, speed / 12)
  const swing = 0.18 + 0.55 * k
  // walk: diagonal pairs; gallop: front pair then hind pair (offsets blend)
  const off = [0, Math.PI * (1 - 0.8 * k), Math.PI * (0.5 + 0.5 * k), Math.PI * (1.5 - 0.3 * k)]
  const moving = speed > 0.3 ? 1 : 0
  for (let i = 0; i < 4; i++) h.legs[i].rotation.x = Math.sin(phase + off[i]) * swing * moving
  // body bob twice per stride, more at the gallop; idle: breathing
  h.body.position.y = moving ? Math.abs(Math.sin(phase)) * (0.02 + 0.07 * k) - 0.03 * k : Math.sin(t * 1.6) * 0.01
  h.body.rotation.x = moving ? Math.sin(phase + 0.6) * 0.035 * k : 0
  h.neck.rotation.x = 0.62 + (moving ? Math.sin(phase + 1.2) * (0.06 + 0.1 * k) : Math.sin(t * 0.7) * 0.03)
  h.tail.rotation.x = -0.5 - 0.5 * k + Math.sin(phase * 0.5) * 0.12
}
