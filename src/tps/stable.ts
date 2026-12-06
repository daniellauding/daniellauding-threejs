import * as THREE from 'three'
import { Interactable, type InteractionManager } from '../interactable'
import { registerCollidable, refreshCollidableFor } from '../scene'
import { buildHorse, animateHorse, type Horse } from './horse'
import type { MountSystem } from './mount'

/**
 * Horses standing out in the arena (besides the one X summons). Walk up: the
 * usual prompt ("Press G to ride" / "Tap to ride"); G or a tap gets on, into the
 * same mounted state as the summoned horse (speed, camera, dismount rules,
 * momentum). Got off, the horse stays where it was left; after ~30 s on its own
 * it walks back to its spot. Shot while riderless it flinches (no knockback).
 */

const WANDER_BACK = 30
const WALK = 2.2
const TURN = 2.5
const FLINCH = 0.55

interface Placed {
  horse: Horse
  item: Interactable
  home: THREE.Vector3
  homeYaw: number
  idleT: number
  phase: number
  flinchT: number
  /** walking back home */
  returning: boolean
  speed: number
}

const SPOTS: Array<[number, number, number]> = [
  // x, z, yaw: out of the way of the props, the range and the spawn points
  [-11, 15, 2.4],
  [19, -9, -1.2],
]

const _d = new THREE.Vector3()

export class Stable {
  readonly horses: Placed[] = []
  private mount: MountSystem
  private interactions: InteractionManager
  private riding: Placed | null = null
  private t = 0

  constructor(scene: THREE.Scene, interactions: InteractionManager, mount: MountSystem) {
    this.mount = mount
    this.interactions = interactions
    for (const [x, z, yaw] of SPOTS) {
      const horse = buildHorse()
      horse.root.name = 'placed-horse'
      const item = new Interactable({
        name: 'Horse', type: 'mount', buildModel: () => horse.root,
        promptText: 'Press G to ride', radius: 2.7,
      })
      void item.load(scene, new THREE.Vector3(x, 0, z))
      horse.root.rotation.y = yaw
      interactions.add(item)
      horse.root.userData.skipWhenActive = item
      registerCollidable(horse.root)
      this.horses.push({ horse, item, home: new THREE.Vector3(x, 0, z), homeYaw: yaw, idleT: 0, phase: Math.random() * 6, flinchT: 0, returning: false, speed: 0 })
    }
  }

  /** The placed horse he is on, if any */
  get ridden() {
    return this.riding
  }

  /** G / tap near a placed horse */
  ride(item: Interactable) {
    const p = this.horses.find((h) => h.item === item)
    if (!p || this.mount.mounted || this.mount.casting) return false
    item.isActive = true
    this.riding = p
    p.returning = false
    p.flinchT = 0
    this.mount.mountPlaced(p.horse, () => this.leave(p))
    return true
  }

  /** He got off (any way): it stands where he left it */
  private leave(p: Placed) {
    p.item.isActive = false
    p.idleT = 0
    p.speed = 0
    p.horse.root.scale.setScalar(1)
    if (this.riding === p) this.riding = null
    refreshCollidableFor(p.horse.root)
  }

  /** A riderless horse that was hit flinches (true: it was one of ours) */
  flinch(obj: THREE.Object3D) {
    for (const p of this.horses) {
      if (p === this.riding) continue
      for (let o: THREE.Object3D | null = obj; o; o = o.parent) {
        if (o === p.horse.root) { p.flinchT = FLINCH; return true }
      }
    }
    return false
  }

  /** A blast nearby startles them too */
  startle(at: THREE.Vector3, radius: number) {
    for (const p of this.horses) {
      if (p === this.riding) continue
      if (p.horse.root.position.distanceTo(at) < radius + 1.5) p.flinchT = FLINCH
    }
  }

  update(dt: number) {
    this.t += dt
    this.interactions.blockMount = this.mount.mounted || this.mount.casting
    for (const p of this.horses) {
      if (p === this.riding) continue
      const root = p.horse.root
      // left away from home: after a while it walks back
      _d.subVectors(p.home, root.position).setY(0)
      const away = _d.length()
      if (!p.returning) {
        if (away > 1) {
          p.idleT += dt
          if (p.idleT >= WANDER_BACK) p.returning = true
        }
      }
      let want = 0
      if (p.returning) {
        if (away < 0.15) {
          p.returning = false
          p.idleT = 0
        } else {
          let dy = Math.atan2(_d.x, _d.z) - root.rotation.y
          while (dy > Math.PI) dy -= Math.PI * 2
          while (dy < -Math.PI) dy += Math.PI * 2
          root.rotation.y += THREE.MathUtils.clamp(dy, -TURN * dt, TURN * dt)
          want = Math.abs(dy) < 0.6 ? Math.min(WALK, away * 1.5) : 0.4
        }
      } else if (away < 0.15) {
        // at home: turn back to how it stood
        let dy = p.homeYaw - root.rotation.y
        while (dy > Math.PI) dy -= Math.PI * 2
        while (dy < -Math.PI) dy += Math.PI * 2
        root.rotation.y += THREE.MathUtils.clamp(dy, -TURN * 0.3 * dt, TURN * 0.3 * dt)
      }
      p.speed += (want - p.speed) * Math.min(1, dt * 3)
      if (p.speed > 0.01) {
        root.position.x += Math.sin(root.rotation.y) * p.speed * dt
        root.position.z += Math.cos(root.rotation.y) * p.speed * dt
        refreshCollidableFor(root)
      }
      p.phase += dt * (3 + p.speed * 0.55)
      animateHorse(p.horse, p.phase, p.speed, this.t + p.home.x)
      // idle: now and then the head dips (grazing)
      if (p.speed < 0.05) {
        const graze = Math.max(0, Math.sin(this.t * 0.35 + p.home.z) - 0.6) * 2.2
        p.horse.neck.rotation.x += graze * 0.5
      }
      // flinch: head up, a shudder, a half step to the side
      if (p.flinchT > 0) {
        p.flinchT = Math.max(0, p.flinchT - dt)
        const k = p.flinchT / FLINCH
        p.horse.neck.rotation.x -= 0.5 * Math.sin(k * Math.PI)
        p.horse.body.rotation.z = Math.sin(this.t * 60) * 0.04 * k
        p.horse.body.position.x = Math.sin(this.t * 45) * 0.03 * k
        p.horse.legs[0].rotation.x = -0.4 * Math.sin(k * Math.PI)
      } else {
        p.horse.body.rotation.z = 0
        p.horse.body.position.x = 0
      }
    }
  }
}
