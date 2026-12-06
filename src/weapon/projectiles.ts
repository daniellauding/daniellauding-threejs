import * as THREE from 'three'
import { collidables } from '../scene'
import { mapHooks } from '../maps/hooks'
import type { Interactable } from '../interactable'
import { buildRocket, buildGrenade } from './models'
import type { WeaponFx } from './fx'
import { ROCKET_LIFE, GRENADE_FUSE, GRENADE_GRAVITY } from './defs'

/**
 * Rockets (straight, fast, smoke trail, go off on contact) and grenades (arc,
 * bounce off the floor and boxes, go off after the fuse or on touching a player).
 * A "ghost" is someone else's (multiplayer): it flies for the look only, the
 * explosion comes from its owner.
 */

export type ProjKind = 'rl' | 'gr'

export interface Proj {
  kind: ProjKind
  obj: THREE.Group
  pos: THREE.Vector3
  vel: THREE.Vector3
  t: number
  alive: boolean
  ghost: boolean
  owner: string
  puffT: number
}

interface Deps {
  /** what a rocket can hit this frame (targets, players, shapes, items, floor) */
  hitList: () => THREE.Object3D[]
  /** other players' hit capsules (a grenade touching one goes off) */
  bodies: () => THREE.Object3D[]
  explode: (p: Proj, at: THREE.Vector3) => void
}

const R_GRENADE = 0.08
const _dir = new THREE.Vector3()
const _p = new THREE.Vector3()
const _c = new THREE.Vector3()
const _n = new THREE.Vector3()
const _v = new THREE.Vector3()
const _look = new THREE.Vector3()

export class Projectiles {
  readonly list: Proj[] = []
  private pool: Record<ProjKind, THREE.Group[]> = { rl: [], gr: [] }
  private scene: THREE.Scene
  private fx: WeaponFx
  private deps: Deps
  private ray = new THREE.Raycaster()

  constructor(scene: THREE.Scene, fx: WeaponFx, deps: Deps) {
    this.scene = scene
    this.fx = fx
    this.deps = deps
  }

  launch(kind: ProjKind, from: THREE.Vector3, vel: THREE.Vector3, ghost = false, owner = '') {
    const obj = this.pool[kind].pop() ?? (kind === 'rl' ? buildRocket() : buildGrenade())
    obj.traverse((o) => { o.castShadow = true })
    obj.position.copy(from)
    obj.visible = true
    if (!obj.parent) this.scene.add(obj)
    const p: Proj = { kind, obj, pos: obj.position, vel: vel.clone(), t: 0, alive: true, ghost, owner, puffT: 0 }
    if (kind === 'rl') obj.lookAt(_look.copy(from).add(vel))
    this.list.push(p)
    return p
  }

  /** Someone else's projectile went off: drop the oldest ghost of theirs of that kind */
  removeGhost(owner: string, kind: ProjKind, near: THREE.Vector3) {
    let best: Proj | null = null
    let bd = Infinity
    for (const p of this.list) {
      if (!p.ghost || p.owner !== owner || p.kind !== kind || !p.alive) continue
      const d = p.pos.distanceTo(near)
      if (d < bd) { bd = d; best = p }
    }
    if (best) this.retire(best)
  }

  private retire(p: Proj) {
    p.alive = false
    p.obj.visible = false
    this.pool[p.kind].push(p.obj)
  }

  update(dt: number) {
    if (!this.list.length) return
    for (const p of this.list) {
      if (!p.alive) continue
      p.t += dt
      if (p.kind === 'rl') this.stepRocket(p, dt)
      else this.stepGrenade(p, dt)
    }
    // compact
    let j = 0
    for (let i = 0; i < this.list.length; i++) if (this.list[i].alive) this.list[j++] = this.list[i]
    this.list.length = j
  }

  private boom(p: Proj, at: THREE.Vector3) {
    this.retire(p)
    if (!p.ghost) this.deps.explode(p, at)
  }

  private stepRocket(p: Proj, dt: number) {
    const step = p.vel.length() * dt
    _dir.copy(p.vel).normalize()
    this.ray.set(p.pos, _dir)
    this.ray.far = step + 0.15
    const hit = this.ray.intersectObjects(this.deps.hitList(), true)[0]
    if (hit) {
      _p.copy(hit.point).addScaledVector(_dir, -0.12)
      this.boom(p, _p)
      return
    }
    p.pos.addScaledVector(p.vel, dt)
    // smoke trail from the tail
    p.puffT -= dt
    if (p.puffT <= 0) {
      p.puffT = 0.025
      _p.copy(p.pos).addScaledVector(_dir, -0.22)
      this.fx.puff(_p, _v.set((Math.random() - 0.5) * 0.4, 0.2, (Math.random() - 0.5) * 0.4), 0.22, 0.7)
    }
    if (p.t >= ROCKET_LIFE || p.pos.y < (mapHooks.floorAt?.(p.pos.x, p.pos.y, p.pos.z) ?? 0) - 1) this.boom(p, p.pos)
  }

  private stepGrenade(p: Proj, dt: number) {
    const v = p.vel
    v.y -= GRENADE_GRAVITY * dt
    p.pos.addScaledVector(v, dt)
    p.obj.rotation.x += dt * v.length() * 2
    p.obj.rotation.z += dt * 3
    // floor (a map's underground has its own, lower)
    const floor = mapHooks.floorAt?.(p.pos.x, p.pos.y, p.pos.z) ?? 0
    if (p.pos.y < floor + R_GRENADE) {
      p.pos.y = floor + R_GRENADE
      if (v.y < 0) v.y = v.y < -1.2 ? -v.y * 0.45 : 0
      v.x *= Math.exp(-dt * 6)
      v.z *= Math.exp(-dt * 6)
    }
    // boxes (crates, cube, bench, posts…): sphere against the box, bounce off it
    for (const c of collidables) {
      const it = c.obj.userData.skipWhenActive as Interactable | { isActive: boolean } | undefined
      if (it && it.isActive) continue
      c.box.clampPoint(p.pos, _c)
      const d = _c.distanceTo(p.pos)
      if (d >= R_GRENADE) continue
      if (d > 1e-5) _n.subVectors(p.pos, _c).divideScalar(d)
      else _n.set(0, 1, 0)
      p.pos.addScaledVector(_n, R_GRENADE - d)
      const vn = v.dot(_n)
      if (vn < 0) v.addScaledVector(_n, -1.5 * vn).multiplyScalar(0.8)
    }
    // touching another player sets it off
    for (const b of this.deps.bodies()) {
      b.getWorldPosition(_c)
      if (Math.hypot(_c.x - p.pos.x, _c.z - p.pos.z) < 0.5 && p.pos.y > _c.y - 0.95 && p.pos.y < _c.y + 0.95) {
        this.boom(p, p.pos)
        return
      }
    }
    if (p.t >= GRENADE_FUSE) this.boom(p, p.pos)
  }
}
