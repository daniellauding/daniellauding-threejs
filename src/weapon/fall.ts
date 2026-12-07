import type * as THREE from 'three'
import { FALL_SAFE, FALL_HARD, FALL_DEADLY, FALL_MIN, FALL_MAX } from '../net/protocol'

/**
 * Fall damage: how far he really fell, from the highest point of the fall to where he
 * lands, not how high he jumped. A normal jump (1.6 m apex), stairs, ramps, slides,
 * mantling and climbing down a ladder never hurt; from FALL_SAFE (4 m) on it does,
 * linearly FALL_MIN → FALL_MAX hp up to FALL_HARD (12 m), and from FALL_DEADLY (14 m)
 * it always kills. The same rule hurts bots (src/bots).
 *
 * The drop is the smaller of two measures so neither can fake one:
 *  - the landing speed as a height (v² / 2g, from the last frame in the air plus the
 *    rest of the way down, exact for the loop's step at any frame rate): ladders,
 *    mantling and slow descents land slowly
 *  - the highest point since he last stood on something: a teleport or respawn mid-air
 *    is not a fall from where he was before
 * Exempt: landing in water (the river, the underpass), riding (a horse or a vehicle takes
 * the landing), and the moment after getting on or off one.
 */

/** Damage for a drop of `h` metres (0 below FALL_SAFE) */
export function fallDamage(h: number): number {
  if (!(h > FALL_SAFE)) return 0
  if (h >= FALL_DEADLY) return 999
  const k = Math.min(1, (h - FALL_SAFE) / (FALL_HARD - FALL_SAFE))
  return Math.round(FALL_MIN + (FALL_MAX - FALL_MIN) * k)
}

export interface FallBody {
  position: THREE.Vector3
  velocity: THREE.Vector3
  isGrounded: boolean
  gravity: number
}

/** Teleports, respawns, map loads: a jump this far in one frame is not a fall */
const TELEPORT = 6
/** After getting off a mount or out of water, a little grace */
const GRACE = 0.4

export class FallTracker {
  /** The last landing's drop (m) and damage, for QA */
  last = { h: 0, damage: 0, water: false }
  private peak = 0
  private vy = 0
  /** the last frame in the air: height and step */
  private airY = 0
  private airDt = 0
  private grounded = true
  private grace = 0
  private x = 0
  private y = 0
  private z = 0
  private started = false

  /**
   * Per frame, after movement. Returns the drop (m) of a landing that happened this
   * frame and is not exempt, else 0.
   */
  update(dt: number, p: FallBody, exempt: boolean, inWater: (pos: THREE.Vector3) => boolean): number {
    const pos = p.position
    const moved = this.started ? Math.hypot(pos.x - this.x, pos.y - this.y, pos.z - this.z) : 0
    this.started = true
    this.x = pos.x; this.y = pos.y; this.z = pos.z
    if (exempt || moved > TELEPORT) {
      if (exempt) this.grace = GRACE
      this.peak = pos.y
      this.vy = 0
      this.grounded = p.isGrounded
      return 0
    }
    this.grace = Math.max(0, this.grace - dt)
    let drop = 0
    if (!p.isGrounded) {
      this.peak = Math.max(this.peak, pos.y)
      this.vy = p.velocity.y
      this.airY = pos.y
      this.airDt = dt
    } else {
      if (!this.grounded) {
        const g = Math.abs(p.gravity) || 20
        // v²/2g is what he fell to reach that speed; the step's own drop (semi-implicit Euler
        // falls |v|·dt/2 further than that) and the last bit to the floor are added
        const bySpeed = this.vy < 0 ? (this.vy * this.vy) / (2 * g) - (this.vy * this.airDt) / 2 + Math.max(0, this.airY - pos.y) : 0
        const byHeight = this.peak - pos.y
        const h = Math.max(0, Math.min(bySpeed, byHeight))
        const water = inWater(pos)
        this.last = { h, damage: water || this.grace > 0 ? 0 : fallDamage(h), water }
        if (!water && this.grace <= 0) drop = h
      }
      this.peak = pos.y
      this.vy = 0
    }
    this.grounded = p.isGrounded
    return drop
  }

  /** Forget the fall in progress (respawn, map change) */
  reset(pos: THREE.Vector3) {
    this.peak = pos.y
    this.vy = 0
    this.x = pos.x; this.y = pos.y; this.z = pos.z
  }
}

/** Is a world point in a loaded map's water (its boxes, incl. a terrain river)? */
export function inMapWater(water: ReadonlyArray<{ box: THREE.Box3; top: number }> | undefined, pos: THREE.Vector3) {
  if (!water) return false
  for (const w of water) {
    if (pos.x < w.box.min.x || pos.x > w.box.max.x || pos.z < w.box.min.z || pos.z > w.box.max.z) continue
    if (pos.y <= w.top + 0.3 && pos.y >= w.box.min.y - 0.5) return true
  }
  return false
}
