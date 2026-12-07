import * as THREE from 'three'
import type { Horse } from './horse'
import { mapHooks } from '../maps/hooks'
import { damageables } from '../weapon/damage'

/**
 * Vehicles 2 (src/tps/vehicle.ts builds them): air, damage and wrecks.
 *
 *  - Air: off a ramp, a crest or a rock at speed the vehicle keeps the ground's climb
 *    rate and flies (a lighter gravity than a man's); W/S pitch the nose and A/D roll it
 *    in the air. It lands on its springs (body dips, the camera shakes); hard landings
 *    hurt it, and one far off level rolls it over: the driver tumbles out, it lies on its
 *    side and rights itself after a few seconds (or at once with G).
 *  - Damage: hit points (jeep 300, quad 150). Every weapon's rounds and stabs hurt it
 *    as a damageable (src/weapon/damage.ts), rockets and grenades through
 *    `vehicleHits.splash`, and so do crashes and hard
 *    landings. Below half it smokes, below a quarter it burns and burns down; at 0 it
 *    blows up (hurting the driver and whoever stands near) and stays a burnt-out wreck
 *    for a minute, then a new one stands at its spot.
 *
 * The weapons' side:
 *    every vehicle in vehicleWorld.local/remote is a damageable while it is there, so a
 *    ray hit (rail, MG, sniper, pistol, knife) goes through damage.ts emitHit like any other
 *    vehicleHits.collect(list)               — in the hit list (driven and other players' vehicles)
 *    vehicleHits.splash(at, radius, damage)  — a rocket/grenade went off (own or someone else's)
 *    vehicleHits.remoteShot(end, damage)     — multiplayer: someone else's round landed here
 */

export type VehicleKind = 'jeep' | 'quad'

export const VEHICLE_HP: Record<VehicleKind, number> = { jeep: 300, quad: 150 }
/** The loop pulls with GRAVITY (-20); in the air a vehicle gets this much back: it falls at 14 m/s² */
const AIR_LIFT = 6
const AIR_G = 14
/** Under this share of its hit points it smokes; under this it burns (and burns down) */
const SMOKE_AT = 0.5
const FIRE_AT = 0.25
/** Burning: share of the full hit points lost per second */
const BURN_RATE = 0.06
/** Landing faster than this (m/s down) hurts, per m/s over */
const LAND_SAFE = 13
const LAND_HURT = 10
/** Losing this much speed in one frame on the ground is a crash, per m/s over */
const CRASH_MIN = 7
const CRASH_HURT = 6
/** Landing further off level than this (rad) rolls it over: sideways, or nose/tail first */
const ROLL_LIMIT = 0.85
const PITCH_LIMIT = 1.25
/** Air control: how fast the keys tilt it (rad/s) and how far from the flight path (rad) */
const AIR_PITCH_RATE = 1.0
const AIR_ROLL_RATE = 2.2
const AIR_TILT_MAX = 0.9
/** On its side this long before it rights itself */
const RIGHT_AFTER = 4
/** A wreck stays this long, then a new vehicle stands at its spot */
export const WRECK_TIME = 60
/** The blast: radius (m), damage to a man at the centre, to the driver, to other vehicles */
export const BLAST_RADIUS = 7
export const BLAST_HURT = 90
export const BLAST_DRIVER = 70
const BLAST_VEHICLES = 160
/** A rocket or grenade does this much more to a vehicle than to a man */
const SPLASH_VS_VEHICLE = 1.5

export interface VehicleState {
  kind: VehicleKind
  max: number
  hp: number
  burning: boolean
  wreck: boolean
  wreckT: number
  /** in the air (the driven one), seconds there, the body's attitude, and how far the keys tilted it */
  air: boolean
  airT: number
  pitch: number
  roll: number
  pitchV: number
  rollV: number
  /** a key already held at take-off (the throttle, a turn: ±1) does not tilt it until let go or reversed */
  latchFwd: number
  latchSide: number
  lastVy: number
  /** the ground's climb rate under the wheels (m/s, smoothed) */
  climb: number
  prevX: number
  prevY: number
  prevZ: number
  prevOk: boolean
  /** the speed set last frame on the ground (a crash is losing much of it at once), and up against something */
  setSpeed: number
  touching: boolean
  /** the springs: how far the body is pushed down (m) and how fast */
  susp: number
  suspV: number
  /** rolled over: to which side (±1, 0 upright), how far over (0…1), time on its side */
  flip: number
  flipK: number
  flipT: number
  /** riderless: still moving (left at speed), and resting on the ground */
  vel: THREE.Vector3
  settled: boolean
  fxT: number
  /** multiplayer: an explosion others should see (snapshot tag), counts down */
  boomT: number
  /** the last few things that hurt it (QA, the kill feed later) */
  hurtBy: Array<[string, number]>
}

export function newVehicleState(kind: VehicleKind): VehicleState {
  const max = VEHICLE_HP[kind]
  return {
    kind, max, hp: max, burning: false, wreck: false, wreckT: 0,
    air: false, airT: 0, pitch: 0, roll: 0, pitchV: 0, rollV: 0, latchFwd: 0, latchSide: 0, lastVy: 0,
    climb: 0, prevX: 0, prevY: 0, prevZ: 0, prevOk: false, setSpeed: 0, touching: false, susp: 0, suspV: 0,
    flip: 0, flipK: 0, flipT: 0, vel: new THREE.Vector3(), settled: false, fxT: 0, boomT: 0, hurtBy: [],
  }
}

/** What the vehicles need from the rest of the game (set in main.ts / src/tps/index.ts) */
export const vehicleHooks = {
  explosion: null as null | ((at: THREE.Vector3, radius: number) => void),
  shake: null as null | ((amount: number) => void),
  /** loose things fly from a blast (weapon physics) */
  splash: null as null | ((at: THREE.Vector3, radius: number, knock: number) => void),
  /** the local player takes damage */
  hurt: null as null | ((amount: number, from: string) => void),
  player: null as null | { position: THREE.Vector3; velocity: THREE.Vector3; isGrounded: boolean },
  /** a line in the chat */
  say: null as null | ((msg: string) => void),
}

/** Every vehicle in the world here (parked or driven), the one the local player drives, and other players' */
/**
 * A set of vehicles that registers each as a damageable while it is in the set. A ray hit
 * on one of his own hurts it; another player's is his to hurt (remoteShot on his end).
 * Blasts are left to vehicleHits.splash, which also takes other players' rockets.
 */
class VehicleSet extends Set<Horse> {
  private offs = new Map<Horse, () => void>()
  private remote: boolean
  constructor(remote: boolean) {
    super()
    this.remote = remote
  }
  add(h: Horse) {
    if (!this.has(h)) {
      const remote = this.remote
      this.offs.set(h, damageables.add({
        root: h.root,
        // rays find vehicles through vehicleHits.collect and the parked interactables
        hitMeshes: [],
        alive: () => !!h.root.parent,
        onHit: (e) => { if (!remote && !e.splash) damageVehicle(h, e.damage, 'a shot') },
      }))
    }
    return super.add(h)
  }
  delete(h: Horse) {
    this.offs.get(h)?.()
    this.offs.delete(h)
    return super.delete(h)
  }
  clear() {
    for (const off of this.offs.values()) off()
    this.offs.clear()
    super.clear()
  }
}

export const vehicleWorld = {
  local: new VehicleSet(false),
  driven: null as Horse | null,
  remote: new VehicleSet(true),
  /** multiplayer: the one he drove just blew up ('Jeep wreck' in his snapshot until `until`, performance.now() ms) */
  boom: { tag: '', until: 0 },
}

/** Multiplayer snapshot tag for the driven vehicle ('Jeep', 'Jeep smoke', 'Jeep fire') and, for a moment after it blew up, 'Jeep wreck' */
export function vehicleTag(h: Horse | null): string {
  const s = h?.veh
  if (!s || !h?.ride) return ''
  return `${h.ride.label}${s.wreck ? ' wreck' : s.burning ? ' fire' : s.hp < s.max * SMOKE_AT ? ' smoke' : ''}`
}

const _v = new THREE.Vector3()
const _w = new THREE.Vector3()
const _c = new THREE.Vector3()

/**
 * The ground under a point for a vehicle: the terrain or floor, or the top of a map box
 * (a ramp's steps, a bridge deck) no higher than `reach` over `y`
 */
export function groundAt(x: number, y: number, z: number, reach = 0.45) {
  let g = mapHooks.floorAt ? mapHooks.floorAt(x, y, z) : 0
  const m = mapHooks.active
  if (m) {
    for (const b of m.colliders) {
      const top = b.max.y
      if (top <= g || top > y + reach) continue
      if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z) continue
      g = top
    }
  }
  return g
}

/** A box too tall to drive onto stands at this point (riderless vehicles stop at walls) */
function blocked(x: number, y: number, z: number, r: number) {
  const m = mapHooks.active
  if (!m) return false
  for (const b of m.colliders) {
    if (b.max.y <= y + 0.45 || b.min.y >= y + 1.4) continue
    if (x < b.min.x - r || x > b.max.x + r || z < b.min.z - r || z > b.max.z + r) continue
    return true
  }
  return false
}

/** The ground's pitch and roll under a vehicle (rad, as the body's rotation x and z) */
export function groundTilt(h: Horse, len: number, wid: number, out: { pitch: number; roll: number }) {
  const r = h.root
  const yaw = r.rotation.y
  const fx = Math.sin(yaw), fz = Math.cos(yaw)
  const lx = Math.cos(yaw), lz = -Math.sin(yaw)
  const p = r.position
  const y = p.y + 0.6
  const front = groundAt(p.x + fx * len / 2, y, p.z + fz * len / 2)
  const back = groundAt(p.x - fx * len / 2, y, p.z - fz * len / 2)
  const left = groundAt(p.x + lx * wid / 2, y, p.z + lz * wid / 2)
  const right = groundAt(p.x - lx * wid / 2, y, p.z - lz * wid / 2)
  out.pitch = -Math.atan2(front - back, len)
  out.roll = Math.atan2(left - right, wid)
  return out
}

const _tilt = { pitch: 0, roll: 0 }
const smooth = (k: number) => k * k * (3 - 2 * k)

/**
 * Every frame it is drawn (driven, parked or another player's): springs, the attitude in
 * the air, lying on its side, or tilted with the ground under its wheels
 */
export function poseBody(h: Horse, len: number, wid: number, dt: number) {
  const s = h.veh
  const body = h.body
  if (s) {
    // springs, in steps of at most 1/60 s (stable at a low frame rate)
    for (let left = dt; left > 1e-6; left -= 1 / 60) {
      const h1 = Math.min(left, 1 / 60)
      s.suspV += (-s.susp * 90 - s.suspV * 8) * h1
      s.susp = THREE.MathUtils.clamp(s.susp + s.suspV * h1, -0.32, 0.25)
    }
    if (s.flip || s.flipK > 0) {
      s.flipK = THREE.MathUtils.clamp(s.flipK + (s.flip ? dt * 2.5 : -dt * 1.6), 0, 1)
      const e = smooth(s.flipK)
      const side = s.flip || (body.rotation.z >= 0 ? 1 : -1)
      body.rotation.x *= 1 - e
      body.rotation.z = side * 1.5 * e
      body.position.y = e * wid * 0.48
      return
    }
    body.position.y = s.susp
    if (s.air) {
      body.rotation.x = s.pitch
      body.rotation.z = s.roll
      return
    }
  }
  if (!mapHooks.floorAt && !mapHooks.active) {
    body.rotation.x *= 0.8
    body.rotation.z *= 0.8
    return
  }
  groundTilt(h, len, wid, _tilt)
  const k = Math.min(1, dt * 8)
  body.rotation.x += (_tilt.pitch - body.rotation.x) * k
  body.rotation.z += (_tilt.roll - body.rotation.z) * k
}

/** Hurt a vehicle (shots, blasts, crashes): it smokes, then burns; `tickVehicle` blows it up at 0 */
export function damageVehicle(h: Horse, amount: number, why = 'a hit') {
  const s = h.veh
  if (!s || s.wreck || !(amount > 0)) return
  const was = s.burning
  s.hp = Math.max(0, s.hp - amount)
  s.hurtBy.push([why, Math.round(amount)])
  if (s.hurtBy.length > 6) s.hurtBy.shift()
  if (s.hp < s.max * FIRE_AT) s.burning = true
  if (s.burning && !was && h === vehicleWorld.driven) vehicleHooks.say?.(`* The ${h.ride?.label.toLowerCase() ?? 'vehicle'} is on fire: get out (G)!`)
  if (h === vehicleWorld.driven) vehicleHooks.shake?.(Math.min(0.5, amount / 200))
}

interface Driver {
  position: THREE.Vector3
  velocity: THREE.Vector3
  isGrounded: boolean
}

/** The red edge of a large map: running into it is not a crash */
function atBounds(p: THREE.Vector3) {
  const b = mapHooks.active?.bounds
  if (!b) return false
  return p.x < b.min.x + 1.3 || p.x > b.max.x - 1.3 || p.z < b.min.z + 1.3 || p.z > b.max.z - 1.3
}

/**
 * Driven, before the steering (MountSystem.stepRide): the air (lighter gravity, W/S/A/D
 * pitch and roll), the landing (springs, shake, damage, rolling over) and crashes.
 * 'air': no steering this frame; 'rolled': it went over, the driver gets out.
 */
export function driveStep(h: Horse, d: Driver, ms: { heading: number; speed: number }, dt: number, input: THREE.Vector3, amount: number): 'ground' | 'air' | 'rolled' {
  const s = h.veh!
  const v = d.velocity
  // the keys in the vehicle's frame (they are camera-relative): forward, right
  const fx = Math.sin(ms.heading), fz = Math.cos(ms.heading)
  let fwd = (input.x * fx + input.z * fz) * amount
  let right = (input.z * fx - input.x * fz) * amount
  const dir = (x: number) => (x > 0.3 ? 1 : x < -0.3 ? -1 : 0)
  if (!d.isGrounded) {
    if (!s.air) {
      s.air = true
      s.airT = 0
      s.pitch = h.body.rotation.x
      s.roll = h.body.rotation.z
      // pitchV / rollV hold the keys' tilt away from the flight path (rad)
      s.pitchV = 0
      s.rollV = s.roll
      s.prevOk = false
    }
    s.airT += dt
    s.lastVy = v.y
    v.y += AIR_LIFT * dt
    // forward pitches the nose down, right rolls right. The nose follows the flight path
    // (up off the ramp, down as it falls); the keys tilt it from there
    if (dir(fwd) !== s.latchFwd) s.latchFwd = 0
    if (dir(right) !== s.latchSide) s.latchSide = 0
    if (s.latchFwd) fwd = 0
    if (s.latchSide) right = 0
    s.pitchV = THREE.MathUtils.clamp(s.pitchV + fwd * AIR_PITCH_RATE * dt, -AIR_TILT_MAX, AIR_TILT_MAX)
    s.rollV = THREE.MathUtils.clamp(s.rollV + right * AIR_ROLL_RATE * dt, -1.4, 1.4)
    const path = -Math.atan2(v.y, Math.max(Math.hypot(v.x, v.z), 4)) * 0.8
    const k = Math.min(1, dt * 5)
    s.pitch += (path + s.pitchV - s.pitch) * k
    s.roll += (s.rollV - s.roll) * k
    ms.speed = Math.hypot(v.x, v.z)
    s.setSpeed = ms.speed
    return 'air'
  }
  if (s.air) {
    s.air = false
    const impact = Math.max(0, -s.lastVy)
    const t = groundTilt(h, 2, 1.4, _tilt)
    const offRoll = Math.abs(s.roll - t.roll), offPitch = Math.abs(s.pitch - t.pitch)
    s.suspV -= Math.min(impact, 22) * 0.15
    if (impact > 3) vehicleHooks.shake?.(Math.min(1, impact / 16))
    if (impact > LAND_SAFE) damageVehicle(h, (impact - LAND_SAFE) * LAND_HURT, 'a hard landing')
    s.prevX = d.position.x
    s.prevY = d.position.y
    s.prevZ = d.position.z
    s.prevOk = true
    s.climb = 0
    if ((offRoll > ROLL_LIMIT || offPitch > PITCH_LIMIT) && s.airT > 0.25) {
      // it goes over to the side it leans to (a nose-first landing: the side the roll is on)
      s.flip = s.roll - t.roll >= 0 ? 1 : -1
      s.flipT = 0
      damageVehicle(h, 20, 'rolling over')
      ms.speed = 0
      return 'rolled'
    }
    h.body.rotation.x = s.pitch
    h.body.rotation.z = s.roll
  }
  // what is held on the ground is held at take-off
  s.latchFwd = dir(fwd)
  s.latchSide = dir(right)
  const actual = Math.hypot(v.x, v.z)
  const lost = s.setSpeed - actual
  // only the moment it hits counts (pushing on against the wall after is not another crash)
  const touching = lost > 2
  if (!s.touching && s.setSpeed > CRASH_MIN + 3 && lost > CRASH_MIN && !atBounds(d.position)) {
    damageVehicle(h, (lost - 4) * CRASH_HURT, 'a crash')
    vehicleHooks.shake?.(Math.min(1, lost / 18))
    s.suspV -= 0.6
    // it loses half of what the hit took (the rest it slides on with, as before)
    ms.speed = actual + lost * 0.5
  }
  s.touching = touching
  return 'ground'
}

/**
 * Driven, after the steering set the velocity on the ground: does the ground fall away
 * ahead faster than the vehicle would fall? Then it leaves it with the ground's climb
 * rate (a ramp's end, a crest, a rock).
 */
export function launchCheck(h: Horse, d: Driver, dt: number) {
  const s = h.veh!
  const p = d.position, v = d.velocity
  s.setSpeed = Math.hypot(v.x, v.z)
  if (!d.isGrounded) return
  // moved further than it can drive in a frame (a respawn, a map change): start the rate afresh
  const jumped = Math.hypot(p.x - s.prevX, p.z - s.prevZ) > Math.max(4, s.setSpeed * dt * 3) || Math.abs(p.y - s.prevY) > 3
  if (!s.prevOk || jumped) s.climb = 0
  else if (dt > 0) {
    // a ramp is steps of 0.12 m: smooth the rate over a few frames
    s.climb += (THREE.MathUtils.clamp((p.y - s.prevY) / dt, -30, 30) - s.climb) * Math.min(1, dt * 20)
  }
  s.prevX = p.x
  s.prevY = p.y
  s.prevZ = p.z
  s.prevOk = true
  if (s.setSpeed < 7) return
  const T = 0.12
  const ahead = groundAt(p.x + v.x * T, p.y + Math.max(0, s.climb) * T, p.z + v.z * T)
  const ballistic = p.y + s.climb * T - 0.5 * AIR_G * T * T
  if (ahead < ballistic - 0.12) {
    // at least a little up: the map's slope snap would otherwise hold it to the ground
    // (the loop takes a whole frame of a man's gravity next: give the air's share back now)
    v.y = Math.max(s.climb * 1.05, 1.2) + AIR_LIFT * dt
    d.isGrounded = false
  }
}

/**
 * Riderless: it rolls on with the speed it was left at, falls, stops at walls and the
 * map's edge; its springs and its side settle. Returns true when it moved.
 */
export function coast(h: Horse, dt: number): boolean {
  const s = h.veh!
  const p = h.root.position
  if (s.flip && s.flipK >= 1) {
    s.flipT += dt
    if (s.flipT >= RIGHT_AFTER) rightVehicle(h)
  }
  const v = s.vel
  const g0 = groundAt(p.x, p.y, p.z)
  if (s.settled && v.lengthSq() < 1e-4 && Math.abs(g0 - p.y) < 0.01) return false
  s.settled = false
  v.y -= 20 * dt
  _v.copy(p).addScaledVector(v, dt)
  const r = s.kind === 'jeep' ? 1.0 : 0.7
  if ((v.x || v.z) && blocked(_v.x, p.y, _v.z, r)) {
    const hit = Math.hypot(v.x, v.z)
    if (hit > CRASH_MIN + 3) damageVehicle(h, (hit - 4) * CRASH_HURT, 'a crash')
    v.x = v.z = 0
    _v.x = p.x
    _v.z = p.z
  }
  const b = mapHooks.active?.bounds
  if (b) {
    if (_v.x < b.min.x + r || _v.x > b.max.x - r) { _v.x = THREE.MathUtils.clamp(_v.x, b.min.x + r, b.max.x - r); v.x = 0 }
    if (_v.z < b.min.z + r || _v.z > b.max.z - r) { _v.z = THREE.MathUtils.clamp(_v.z, b.min.z + r, b.max.z - r); v.z = 0 }
  }
  const g = groundAt(_v.x, p.y, _v.z)
  if (_v.y <= g) {
    const impact = -v.y
    _v.y = g
    v.y = 0
    if (impact > 3) s.suspV -= Math.min(impact, 22) * 0.15
    if (impact > LAND_SAFE) damageVehicle(h, (impact - LAND_SAFE) * LAND_HURT, 'a hard landing')
    // tyres on the ground: it rolls to a stop (on its side: scrapes to a stop sooner)
    const sp = Math.hypot(v.x, v.z)
    const k = sp > 0 ? Math.max(0, sp - (s.flip ? 20 : 6) * dt) / sp : 0
    v.x *= k
    v.z *= k
    if (sp * k < 0.05 && Math.abs(s.susp) < 0.01) { v.set(0, 0, 0); s.settled = true }
  }
  p.copy(_v)
  return true
}

/** Back on its wheels (after a while on its side, or G) */
export function rightVehicle(h: Horse) {
  const s = h.veh
  if (!s || !s.flip) return
  s.flip = 0
  s.flipT = 0
  s.settled = false
}

/** Engine bay in world space (smoke and flames come out here) */
function enginePoint(h: Horse, out: THREE.Vector3) {
  out.set(h.ride?.straddle ? 0 : -0.42, h.ride?.straddle ? 0.95 : 1.25, h.ride?.straddle ? 0.55 : 1.2)
  h.body.updateWorldMatrix(true, false)
  return h.body.localToWorld(out)
}

/**
 * Every frame for each vehicle (driven, parked, other players'): burning down, smoke,
 * flames, a wreck smouldering. Returns true when it has just reached 0 (blow it up).
 */
export function tickVehicle(h: Horse, dt: number) {
  const s = h.veh
  if (!s) return false
  if (s.boomT > 0) s.boomT -= dt
  if (s.burning && !s.wreck) s.hp = Math.max(0, s.hp - s.max * BURN_RATE * dt)
  const smoking = s.wreck || s.hp < s.max * SMOKE_AT
  if (smoking && h.root.parent) {
    s.fxT -= dt
    if (s.fxT <= 0) {
      const fire = s.burning && !s.wreck
      // (each sprite is a draw call: few and big rather than many)
      s.fxT = s.wreck ? 0.5 : fire ? 0.09 : 0.3
      enginePoint(h, _c)
      // darker and thicker the worse it is
      _w.set((Math.random() - 0.5) * 0.6, 1.4 + Math.random() * 0.8, (Math.random() - 0.5) * 0.6)
      if (!fire || Math.random() < 0.35) puff(_c, _w, s.wreck ? 1.1 : fire ? 0.9 : 0.75, s.wreck ? 2.2 : 1.6)
      if (fire) flame(_c)
    }
  }
  return !s.wreck && s.hp <= 0
}

/** Burnt out: blackened, no glass; it will be replaced after WRECK_TIME */
export function markWreck(h: Horse) {
  const s = h.veh!
  s.wreck = true
  s.burning = false
  s.hp = 0
  s.wreckT = 0
  s.boomT = 1.5
  h.wrecked?.(true)
}

/** A new one: full hit points, upright, clean */
export function resetVehicle(h: Horse) {
  const s = h.veh!
  Object.assign(s, newVehicleState(s.kind))
  h.wrecked?.(false)
  h.body.rotation.set(0, 0, 0)
  h.body.position.y = 0
}

/** The blast of a vehicle going up: flash, fireball, smoke, shake, loose things fly */
export function blastFx(at: THREE.Vector3) {
  vehicleHooks.explosion?.(at, 5.5)
  vehicleHooks.splash?.(at, BLAST_RADIUS, 18)
  for (let i = 0; i < 8; i++) {
    _w.set(Math.random() - 0.5, Math.random() * 0.8 + 0.3, Math.random() - 0.5).normalize().multiplyScalar(4 + Math.random() * 5)
    puff(at, _w, 1.4, 2.4)
    flame(_c.copy(at).addScaledVector(_w, 0.12), 2.2)
  }
  const pl = vehicleHooks.player
  const dist = pl ? pl.position.distanceTo(at) : Infinity
  vehicleHooks.shake?.(Math.max(0, 1 - dist / (BLAST_RADIUS * 4)))
}

/** Other vehicles near a blast take damage (a chain of them can go up) */
export function blastVehicles(at: THREE.Vector3, except: Horse) {
  for (const o of vehicleWorld.local) {
    if (o === except || !o.veh || o.veh.wreck) continue
    const d = o.root.position.distanceTo(at)
    if (d < BLAST_RADIUS) damageVehicle(o, BLAST_VEHICLES * (1 - d / BLAST_RADIUS), 'a blast')
  }
}

// ---------- flames and smoke: the vehicles' own sprite pools (cleared when the map changes) ----------
interface Particle { s: THREE.Sprite; v: THREE.Vector3; t: number; life: number; size: number }
const flames: Particle[] = []
const smoke: Particle[] = []
const next = { flame: 0, smoke: 0 }
let fxMap: unknown = null
function radialTexture(stops: Array<[number, string]>) {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  for (const [k, col] of stops) grad.addColorStop(k, col)
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** The pools go into the scene once (src/tps/index.ts) */
export function initVehicleFx(scene: THREE.Scene) {
  if (flames.length) return
  const fire = radialTexture([[0, 'rgba(255,240,180,1)'], [0.35, 'rgba(255,150,40,0.85)'], [1, 'rgba(200,40,0,0)']])
  const soot = radialTexture([[0, 'rgba(70,66,64,0.85)'], [0.5, 'rgba(55,52,50,0.45)'], [1, 'rgba(40,38,36,0)']])
  const make = (list: Particle[], n: number, map: THREE.Texture, additive: boolean, order: number) => {
    for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, fog: !additive }))
      s.visible = false
      s.renderOrder = order
      scene.add(s)
      list.push({ s, v: new THREE.Vector3(), t: 0, life: 0.5, size: 0.6 })
    }
  }
  make(flames, 48, fire, true, 7)
  make(smoke, 64, soot, false, 6)
}

function emit(list: Particle[], key: 'flame' | 'smoke', at: THREE.Vector3, vel: THREE.Vector3, size: number, life: number) {
  const f = list[next[key]]
  if (!f) return
  next[key] = (next[key] + 1) % list.length
  f.s.position.copy(at).add(_v.set((Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4))
  f.v.copy(vel)
  f.t = 0
  f.life = life
  f.size = size * (0.8 + Math.random() * 0.4)
  f.s.material.rotation = Math.random() * Math.PI * 2
  f.s.visible = true
}

function flame(at: THREE.Vector3, size = 0.7) {
  emit(flames, 'flame', at, _w2.set((Math.random() - 0.5) * 0.4, 1.6 + Math.random(), (Math.random() - 0.5) * 0.4), size, 0.45 + Math.random() * 0.25)
}
function puff(at: THREE.Vector3, vel: THREE.Vector3, size: number, life: number) {
  emit(smoke, 'smoke', at, vel, size, life)
}
const _w2 = new THREE.Vector3()

/** Other players' vehicles that blew up: they stay as wrecks here for a while (multiplayer) */
const remoteWrecks: Horse[] = []
export function leaveWreck(h: Horse) {
  markWreck(h)
  // gone with the map it blew up on
  h.root.userData.map = mapHooks.active
  const at = h.root.position.clone()
  at.y += 0.9
  blastFx(at)
  remoteWrecks.push(h)
}

/** Flames rise and fade, other players' wrecks smoulder and go (once a frame, src/tps/index.ts) */
export function updateVehicleFx(dt: number) {
  for (let i = remoteWrecks.length - 1; i >= 0; i--) {
    const h = remoteWrecks[i]
    h.veh!.wreckT += dt
    tickVehicle(h, dt)
    if (h.veh!.wreckT >= WRECK_TIME || !h.root.parent || h.root.userData.map !== mapHooks.active) { h.root.removeFromParent(); remoteWrecks.splice(i, 1) }
  }
  // a map change takes what is still burning or smoking with it
  const map = mapHooks.active
  if (map !== fxMap) { fxMap = map; for (const f of [...flames, ...smoke]) f.s.visible = false }
  for (const f of flames) {
    if (!f.s.visible) continue
    f.t += dt
    if (f.t >= f.life) { f.s.visible = false; continue }
    const k = f.t / f.life
    f.s.position.addScaledVector(f.v, dt)
    f.s.scale.setScalar(f.size * (1 - k * 0.6))
    f.s.material.opacity = 1 - k
  }
  for (const f of smoke) {
    if (!f.s.visible) continue
    f.t += dt
    if (f.t >= f.life) { f.s.visible = false; continue }
    const k = f.t / f.life
    f.v.multiplyScalar(Math.exp(-dt * 1.5))
    f.v.y += 0.4 * dt
    f.s.position.addScaledVector(f.v, dt)
    f.s.scale.setScalar(f.size * (1 + k * 2))
    f.s.material.opacity = 0.75 * (1 - k)
  }
}

// ---------- the weapons' side ----------
const _centre = new THREE.Vector3()
function centre(h: Horse) {
  _centre.copy(h.root.position)
  _centre.y += h.ride?.straddle ? 0.6 : 0.9
  return _centre
}

export const vehicleHits = {
  /** What a shot can hit besides the parked ones (those are interactables already): the driven one, other players' */
  collect(list: THREE.Object3D[]) {
    const d = vehicleWorld.driven
    if (d && d.root.parent) list.push(d.root)
    for (const h of vehicleWorld.remote) if (h.root.parent) list.push(h.root)
  },
  /** A rocket or grenade went off at `at` (radius and centre damage as for a man) */
  splash(at: THREE.Vector3, radius: number, damage: number) {
    const reach = radius + 1.5
    for (const h of vehicleWorld.local) {
      if (!h.root.parent) continue
      const d = centre(h).distanceTo(at)
      if (d < reach) damageVehicle(h, damage * (1 - d / reach) * SPLASH_VS_VEHICLE, 'a blast')
    }
  },
  /** Multiplayer: another player's bullet ended at `end` ([x, y, z]): the vehicles here it lands on */
  remoteShot(end: readonly number[], damage: number) {
    _v.set(end[0], end[1], end[2])
    for (const h of vehicleWorld.local) {
      if (!h.root.parent) continue
      // the driven one is drawn a little behind on the shooter's screen
      const r = (h.ride?.straddle ? 1.4 : 2.2) + (h === vehicleWorld.driven ? 1 : 0)
      if (centre(h).distanceTo(_v) < r) { damageVehicle(h, damage, 'a shot'); return }
    }
  },
}
