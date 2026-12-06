import * as THREE from 'three'
import type { Interactable } from './interactable'
import { collidables } from './scene'
import { WORLD_RADIUS } from './constants'

const PLAYER_RADIUS = 0.4
const _d = new THREE.Vector3()
const _axis = new THREE.Vector3()
const _q = new THREE.Quaternion()

/**
 * A loose prop on the floor: falls, bounces, slides or rolls, gets kicked when
 * the player walks into it and stops against the big static objects.
 */
export class PropBody {
  readonly vel = new THREE.Vector3()
  readonly item: Interactable
  /** Half its height (centre above the floor) and its footprint radius */
  half = 0.25
  radius = 0.25
  readonly rolls: boolean

  constructor(item: Interactable, rolls: boolean) {
    this.item = item
    this.rolls = rolls
    this.measure()
  }

  /** Read the size from the model (call after load and after it is dropped) */
  measure() {
    const m = this.item.model
    if (!m) return
    const box = new THREE.Box3().setFromObject(m)
    const size = box.getSize(new THREE.Vector3())
    this.half = size.y / 2
    this.radius = Math.max(size.x, size.z) / 2
  }

  get obj() {
    return this.item.model!
  }
}

export const props: PropBody[] = []

export function registerProp(item: Interactable, rolls: boolean) {
  const p = new PropBody(item, rolls)
  props.push(p)
  return p
}

export function propFor(item: Interactable) {
  return props.find((p) => p.item === item)
}

/**
 * Per frame. `playerVel` is the player's horizontal velocity: walking into a prop
 * pushes it out of the way and passes on (a bit more than) that speed – a kick.
 */
export function updateProps(dt: number, playerPos: THREE.Vector3, playerVel: THREE.Vector3) {
  for (const p of props) {
    if (p.item.isActive || !p.item.model) continue
    const o = p.obj
    const v = p.vel
    // gravity, floor, bounce
    v.y -= 20 * dt
    o.position.addScaledVector(v, dt)
    if (o.position.y < p.half) {
      o.position.y = p.half
      v.y = v.y < -2 ? -v.y * 0.35 : 0
      // friction on the floor: a ball rolls on, a cone or ring slides to a stop
      const f = Math.exp(-dt * (p.rolls ? 0.7 : 4))
      v.x *= f
      v.z *= f
      if (Math.hypot(v.x, v.z) < 0.03) {
        v.x = 0
        v.z = 0
      }
    }

    // the player kicks it
    _d.set(o.position.x - playerPos.x, 0, o.position.z - playerPos.z)
    const dist = _d.length()
    const min = PLAYER_RADIUS + p.radius
    if (dist < min && dist > 1e-4 && playerPos.y < o.position.y + p.half) {
      _d.divideScalar(dist)
      o.position.x += _d.x * (min - dist)
      o.position.z += _d.z * (min - dist)
      const along = Math.max(0, playerVel.x * _d.x + playerVel.z * _d.z)
      const kick = Math.max(0.6, along * 1.15)
      if (v.x * _d.x + v.z * _d.z < kick) {
        v.x = _d.x * kick
        v.z = _d.z * kick
        if (p.rolls) v.y = Math.max(v.y, along * 0.15)
      }
    }

    // big static objects: bounce off their footprint
    for (const c of collidables) {
      const it = c.obj.userData.skipWhenActive as Interactable | undefined
      if (it && it.isActive) continue
      if (o.position.y - p.half > c.box.max.y) continue
      _d.set(o.position.x - c.center.x, 0, o.position.z - c.center.z)
      const d = _d.length()
      const m = c.radius + p.radius
      if (d < m && d > 1e-4) {
        _d.divideScalar(d)
        o.position.x += _d.x * (m - d)
        o.position.z += _d.z * (m - d)
        const vn = v.x * _d.x + v.z * _d.z
        if (vn < 0) {
          v.x -= 1.5 * vn * _d.x
          v.z -= 1.5 * vn * _d.z
        }
      }
    }

    // stay on the ground plane
    const r = Math.hypot(o.position.x, o.position.z)
    if (r > WORLD_RADIUS) {
      o.position.x *= WORLD_RADIUS / r
      o.position.z *= WORLD_RADIUS / r
      v.x = -v.x * 0.5
      v.z = -v.z * 0.5
    }

    // a ball turns as it rolls
    const sp = Math.hypot(v.x, v.z)
    if (p.rolls && sp > 0.01 && o.position.y <= p.half + 0.01) {
      _axis.set(v.z, 0, -v.x).normalize()
      o.quaternion.premultiply(_q.setFromAxisAngle(_axis, (sp * dt) / p.half))
    }
  }
}
