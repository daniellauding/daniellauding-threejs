import * as THREE from 'three'
import { refreshCollidableFor } from '../scene'
import { props, type PropBody } from '../props'
import type { Interactable } from '../interactable'
import { WORLD_RADIUS } from '../constants'

/**
 * What a shot does to a thing, by what it is:
 *  - breakable: the shooting range's crates, bottles and boards (src/weapon/targets.ts)
 *  - knock: loose things – the spinning shapes, chair, skateboard, and the ball,
 *    cone and ring props – get an impulse along the shot, fly, tumble, bounce on
 *    the floor with damping and settle; far from home and left alone for ~10 s
 *    they glide back
 *  - static: the floor, bench, posts (scorch marks only)
 * Tiny custom physics (no engine): velocity, spin, gravity, floor bounce.
 */

export type MaterialKind = 'breakable' | 'knock' | 'static'

const GRAVITY = 20
const RETURN_AFTER = 10
const RETURN_TIME = 1.1
/** Further than this from where it stood counts as knocked away */
const AWAY = 2.5

const _q = new THREE.Quaternion()
const _q2 = new THREE.Quaternion()
const _axis = new THREE.Vector3()
const _d = new THREE.Vector3()
const _e = new THREE.Euler()

export class KnockBody {
  readonly obj: THREE.Object3D
  readonly vel = new THREE.Vector3()
  readonly spin = new THREE.Vector3()
  /** centre height at rest (its y when placed) */
  readonly restY: number
  readonly mass: number
  readonly home = new THREE.Vector3()
  readonly homeQ = new THREE.Quaternion()
  readonly item: Interactable | null
  /** moved by a shot and not yet home again */
  displaced = false
  awake = false
  idleT = 0
  /** 0..1 while gliding home */
  returnT = -1
  private from = new THREE.Vector3()
  private fromQ = new THREE.Quaternion()

  constructor(obj: THREE.Object3D, mass: number, item: Interactable | null) {
    this.obj = obj
    this.mass = mass
    this.item = item
    this.restY = obj.position.y
    this.home.copy(obj.position)
    this.homeQ.copy(obj.quaternion)
  }

  impulse(dir: THREE.Vector3, speed: number, lift = 0.35) {
    if (this.item?.isActive) return
    if (!this.displaced) {
      // home is where it was left (a skateboard ridden somewhere else stays there)
      this.home.copy(this.obj.position)
      this.home.y = this.restY
      this.homeQ.copy(this.obj.quaternion)
      this.displaced = true
    }
    const k = speed / this.mass
    this.vel.addScaledVector(dir, k)
    this.vel.y += Math.max(0, k * lift)
    _axis.set(dir.z, 0, -dir.x)
    if (_axis.lengthSq() < 1e-6) _axis.set(1, 0, 0)
    _axis.normalize()
    this.spin.addScaledVector(_axis, k * 1.6).add(_d.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(k * 0.8))
    this.awake = true
    this.idleT = 0
    this.returnT = -1
  }

  step(dt: number) {
    const o = this.obj
    if (this.item?.isActive) { this.awake = false; this.displaced = false; this.returnT = -1; return }
    if (this.returnT >= 0) {
      this.returnT = Math.min(1, this.returnT + dt / RETURN_TIME)
      const k = this.returnT * this.returnT * (3 - 2 * this.returnT)
      o.position.lerpVectors(this.from, this.home, k)
      o.position.y += Math.sin(k * Math.PI) * 0.6
      o.quaternion.slerpQuaternions(this.fromQ, this.homeQ, k)
      refreshCollidableFor(o)
      if (this.returnT >= 1) { this.returnT = -1; this.displaced = false; this.awake = false }
      return
    }
    if (this.awake) {
      const v = this.vel
      v.y -= GRAVITY * dt
      o.position.addScaledVector(v, dt)
      const sp = this.spin.length()
      if (sp > 1e-3) o.quaternion.premultiply(_q.setFromAxisAngle(_axis.copy(this.spin).divideScalar(sp), sp * dt))
      if (o.position.y <= this.restY) {
        o.position.y = this.restY
        v.y = v.y < -1.5 ? -v.y * 0.42 : 0
        const f = Math.exp(-dt * 3.2)
        v.x *= f
        v.z *= f
        this.spin.multiplyScalar(Math.exp(-dt * 5))
        // settle upright (keep the heading)
        _e.setFromQuaternion(o.quaternion, 'YXZ')
        _q2.setFromEuler(_e.set(0, _e.y, 0, 'YXZ'))
        o.quaternion.slerp(_q2, Math.min(1, dt * 5))
      }
      const r = Math.hypot(o.position.x, o.position.z)
      if (r > WORLD_RADIUS) {
        o.position.x *= WORLD_RADIUS / r
        o.position.z *= WORLD_RADIUS / r
        v.x = -v.x * 0.5
        v.z = -v.z * 0.5
      }
      refreshCollidableFor(o)
      if (o.position.y <= this.restY + 1e-3 && v.lengthSq() < 0.01 && this.spin.lengthSq() < 0.05) {
        this.awake = false
        this.vel.set(0, 0, 0)
        this.spin.set(0, 0, 0)
      }
    }
    if (!this.displaced || this.awake) return
    // knocked away and left lying: back home after a while
    if (_d.subVectors(o.position, this.home).setY(0).length() < AWAY) { this.displaced = false; return }
    this.idleT += dt
    if (this.idleT >= RETURN_AFTER) {
      this.from.copy(o.position)
      this.fromQ.copy(o.quaternion)
      this.returnT = 0
    }
  }
}

/** Something that reacts to a hit by itself (a riderless horse flinches) */
export type Reactor = (obj: THREE.Object3D, dir: THREE.Vector3, strength: number) => boolean

export class Physics {
  readonly bodies: KnockBody[] = []
  private reactors: Reactor[] = []
  private splashListeners: Array<(at: THREE.Vector3, radius: number, knock: number) => void> = []
  private propSpin = new Map<PropBody, THREE.Vector3>()
  /** (not in userData: three's clone() copies userData as JSON) */
  private byObj = new WeakMap<THREE.Object3D, KnockBody>()

  add(obj: THREE.Object3D, mass: number, item: Interactable | null = null) {
    const b = new KnockBody(obj, mass, item)
    this.byObj.set(obj, b)
    this.bodies.push(b)
    return b
  }

  addReactor(r: Reactor, onSplash?: (at: THREE.Vector3, radius: number, knock: number) => void) {
    this.reactors.push(r)
    if (onSplash) this.splashListeners.push(onSplash)
  }

  bodyOf(obj: THREE.Object3D | null): KnockBody | null {
    for (let o = obj; o; o = o.parent) {
      const b = this.byObj.get(o)
      if (b) return b
    }
    return null
  }

  propOf(obj: THREE.Object3D | null): PropBody | null {
    for (const p of props) {
      if (!p.item.model || p.item.isActive) continue
      for (let o = obj; o; o = o.parent) if (o === p.item.model) return p
    }
    return null
  }

  /** What kind of thing this is (targets are checked by the caller first) */
  kindOf(obj: THREE.Object3D): MaterialKind {
    return this.bodyOf(obj) || this.propOf(obj) ? 'knock' : 'static'
  }

  /**
   * A hit along `dir` (unit) with `strength` (m/s for a 1 kg thing). Returns
   * 'knock' when something moved, 'react' when it reacted by itself, null otherwise.
   */
  hit(obj: THREE.Object3D, dir: THREE.Vector3, strength: number): 'knock' | 'react' | null {
    for (const r of this.reactors) if (r(obj, dir, strength)) return 'react'
    const b = this.bodyOf(obj)
    if (b) { b.impulse(dir, strength); return 'knock' }
    const p = this.propOf(obj)
    if (p) { this.kickProp(p, dir, strength); return 'knock' }
    return null
  }

  /** Splash: everything loose within `radius` is pushed away from `at` */
  splash(at: THREE.Vector3, radius: number, knock: number) {
    for (const b of this.bodies) {
      _d.subVectors(b.obj.position, at)
      const dist = _d.length()
      if (dist > radius) continue
      _d.y = Math.max(_d.y, 0) + 0.4
      b.impulse(_d.normalize(), knock * (1 - dist / radius), 0.6)
    }
    for (const p of props) {
      if (!p.item.model || p.item.isActive) continue
      _d.subVectors(p.item.model.position, at)
      const dist = _d.length()
      if (dist > radius) continue
      _d.y = Math.max(_d.y, 0) + 0.4
      this.kickProp(p, _d.normalize(), knock * (1 - dist / radius))
    }
    for (const l of this.splashListeners) l(at, radius, knock)
  }

  private kickProp(p: PropBody, dir: THREE.Vector3, strength: number) {
    p.vel.addScaledVector(dir, strength).add(_d.set(0, strength * 0.3, 0))
    let s = this.propSpin.get(p)
    if (!s) this.propSpin.set(p, (s = new THREE.Vector3()))
    s.set(dir.z, 0, -dir.x).normalize().multiplyScalar(strength * 2.2)
  }

  update(dt: number) {
    for (const b of this.bodies) b.step(dt)
    // props tumble in the air (src/props.ts moves them), land upright again
    for (const [p, s] of this.propSpin) {
      const o = p.item.model
      if (!o || p.item.isActive) { this.propSpin.delete(p); continue }
      const air = o.position.y > p.half + 0.02
      const sp = s.length()
      if (air && sp > 1e-3) o.quaternion.premultiply(_q.setFromAxisAngle(_axis.copy(s).divideScalar(sp), sp * dt))
      else if (!p.rolls) {
        _e.setFromQuaternion(o.quaternion, 'YXZ')
        _q2.setFromEuler(_e.set(0, _e.y, 0, 'YXZ'))
        o.quaternion.slerp(_q2, Math.min(1, dt * 8))
        s.multiplyScalar(Math.exp(-dt * 6))
        if (sp < 0.05) this.propSpin.delete(p)
      } else this.propSpin.delete(p)
    }
  }
}
