import * as THREE from 'three'
import { Interactable, type InteractionManager } from '../interactable'
import { registerCollidable, refreshCollidableFor, unregisterCollidables } from '../scene'
import { buildHorse, animateHorse, type Horse } from './horse'
import type { MountSystem } from './mount'
import { buildVehicle, type VehicleKind } from './vehicle'
import {
  vehicleWorld, vehicleHooks, tickVehicle, coast, rightVehicle, markWreck, resetVehicle, blastFx, blastVehicles,
  WRECK_TIME, BLAST_RADIUS, BLAST_HURT, BLAST_DRIVER,
} from './vehicleSim'

/**
 * Horses standing out in the arena (besides the one X summons). Walk up: the
 * usual prompt ("Press G to ride" / "Tap to ride"); G or a tap gets on, into the
 * same mounted state as the summoned horse (speed, camera, dismount rules,
 * momentum). Got off, the horse stays where it was left; after ~30 s on its own
 * it walks back to its spot. Shot while riderless it flinches (no knockback).
 */

const WANDER_BACK = 30
/** A vehicle left away from its spot goes back there after this long (a respawn, as in BF) */
const VEHICLE_BACK = 60
const WALK = 2.2
const TURN = 2.5
const FLINCH = 0.55

export interface Placed {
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

  private scene: THREE.Scene

  constructor(scene: THREE.Scene, interactions: InteractionManager, mount: MountSystem) {
    this.scene = scene
    this.mount = mount
    this.interactions = interactions
    for (const [x, z, yaw] of SPOTS) this.place(x, 0, z, yaw)
  }

  /**
   * A horse standing at a spot (the playground's two, or a map's); it walks back here.
   * `kind` jeep / quad: a vehicle instead (src/tps/vehicle.ts), driven the same way
   */
  place(x: number, y: number, z: number, yaw: number, kind: 'horse' | VehicleKind = 'horse'): Placed {
    const horse = kind === 'horse' ? buildHorse() : buildVehicle(kind)
    horse.root.name = kind === 'horse' ? 'placed-horse' : `placed-${kind}`
    const item = new Interactable({
      name: horse.ride?.label ?? 'Horse', type: 'mount', buildModel: () => horse.root,
      promptText: horse.ride ? 'Press G to drive' : 'Press G to ride', radius: horse.ride ? 3.2 : 2.7,
    })
    void item.load(this.scene, new THREE.Vector3(x, y, z))
    horse.root.rotation.y = yaw
    this.interactions.add(item)
    horse.root.userData.skipWhenActive = item
    registerCollidable(horse.root)
    if (horse.veh) vehicleWorld.local.add(horse)
    const p: Placed = { horse, item, home: new THREE.Vector3(x, y, z), homeYaw: yaw, idleT: 0, phase: Math.random() * 6, flinchT: 0, returning: false, speed: 0 }
    this.horses.push(p)
    return p
  }

  /** Take placed horses away again (a map unloading); gets him off first if he is on one */
  unplace(list: Placed[]) {
    if (this.riding && list.includes(this.riding) && this.mount.mounted) this.mount.dismount('')
    const gone = new Set(list)
    const roots = new Set<THREE.Object3D>(list.map((p) => p.horse.root))
    for (const p of list) { p.horse.root.removeFromParent(); vehicleWorld.local.delete(p.horse) }
    unregisterCollidables(roots)
    const items = this.interactions.items
    for (let i = items.length - 1; i >= 0; i--) if (list.some((p) => p.item === items[i])) items.splice(i, 1)
    for (let i = this.horses.length - 1; i >= 0; i--) if (gone.has(this.horses[i])) this.horses.splice(i, 1)
  }

  /** The placed horse he is on, if any */
  get ridden() {
    return this.riding
  }

  /** G / tap near a placed horse */
  ride(item: Interactable) {
    const p = this.horses.find((h) => h.item === item)
    if (!p || this.mount.mounted || this.mount.casting) return false
    const veh = p.horse.veh
    if (veh?.wreck) return false
    // on its side: G puts it back on its wheels first
    if (veh?.flip) { rightVehicle(p.horse); return true }
    item.isActive = true
    if (veh) vehicleWorld.driven = p.horse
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
    if (vehicleWorld.driven === p.horse) vehicleWorld.driven = null
    if (p.horse.veh) { p.horse.veh.settled = false; p.horse.veh.air = false }
    refreshCollidableFor(p.horse.root)
  }

  /**
   * A vehicle nobody drives: it rolls on and settles on the ground; left away from its
   * spot it is back there after a while, a wreck after WRECK_TIME (a new one)
   */
  private parked(p: Placed, dt: number) {
    const root = p.horse.root
    const veh = p.horse.veh!
    if (veh.wreck) {
      veh.wreckT += dt
      if (veh.wreckT >= WRECK_TIME) {
        resetVehicle(p.horse)
        root.position.copy(p.home)
        root.rotation.y = p.homeYaw
        p.idleT = 0
        p.item.config.promptText = 'Press G to drive'
        refreshCollidableFor(root)
      }
    } else if (root.position.distanceTo(p.home) > 2) {
      p.idleT += dt
      if (p.idleT >= VEHICLE_BACK) {
        root.position.copy(p.home)
        root.rotation.y = p.homeYaw
        veh.vel.set(0, 0, 0)
        rightVehicle(p.horse)
        p.idleT = 0
        refreshCollidableFor(root)
      }
    } else p.idleT = 0
    const turning = veh.flipK > 0 && veh.flipK < 1
    const moved = coast(p.horse, dt)
    p.horse.ride!.animate(p.horse, Math.hypot(veh.vel.x, veh.vel.z), dt)
    if (moved || turning || veh.flipK !== p.horse.body.userData.flipK) {
      p.horse.body.userData.flipK = veh.flipK
      refreshCollidableFor(root)
    }
    // on its side its bounds are wider (the player is held further off): the prompt reaches further
    p.item.config.radius = veh.flipK > 0 ? 4.2 : 3.2
  }

  /**
   * Hit points at 0: the blast (the driver is thrown out and hurt, whoever stands near
   * is hurt, vehicles near take damage), then a burnt-out wreck where it stood
   */
  private explode(p: Placed) {
    const h = p.horse
    const at = h.root.position.clone()
    at.y += 0.9
    const label = h.ride!.label.toLowerCase()
    markWreck(h)
    p.item.config.promptText = `Burnt-out ${label}`
    blastFx(at)
    const pl = vehicleHooks.player
    if (p === this.riding && this.mount.mounted) {
      vehicleWorld.boom = { tag: `${h.ride!.label} wreck`, until: performance.now() + 1500 }
      this.mount.dismount(`* The ${label} blew up`)
      if (pl) { pl.velocity.y = Math.max(pl.velocity.y, 7); pl.isGrounded = false }
      vehicleHooks.hurt?.(BLAST_DRIVER, `the ${label} blowing up`)
    } else if (pl) {
      const d = pl.position.distanceTo(at)
      if (d < BLAST_RADIUS) {
        const k = 1 - d / BLAST_RADIUS
        pl.velocity.x += (pl.position.x - at.x) / Math.max(d, 0.5) * 9 * k
        pl.velocity.z += (pl.position.z - at.z) / Math.max(d, 0.5) * 9 * k
        pl.velocity.y = Math.max(pl.velocity.y, 6 * k)
        pl.isGrounded = false
        vehicleHooks.hurt?.(Math.round(BLAST_HURT * k), `a ${label} blowing up`)
      }
    }
    blastVehicles(at, h)
  }

  /** A riderless horse that was hit flinches (true: it was one of ours) */
  flinch(obj: THREE.Object3D) {
    for (const p of this.horses) {
      if (p === this.riding || p.horse.ride) continue
      for (let o: THREE.Object3D | null = obj; o; o = o.parent) {
        if (o === p.horse.root) { p.flinchT = FLINCH; return true }
      }
    }
    return false
  }

  /** A blast nearby startles them too */
  startle(at: THREE.Vector3, radius: number) {
    for (const p of this.horses) {
      if (p === this.riding || p.horse.ride) continue
      if (p.horse.root.position.distanceTo(at) < radius + 1.5) p.flinchT = FLINCH
    }
  }

  update(dt: number) {
    this.t += dt
    this.interactions.blockMount = this.mount.mounted || this.mount.casting
    // vehicles: burning down, smoke and flames, blowing up (the driven one too)
    for (const p of this.horses) if (p.horse.veh && tickVehicle(p.horse, dt)) this.explode(p)
    for (const p of this.horses) {
      if (p === this.riding) continue
      const root = p.horse.root
      if (p.horse.ride) { this.parked(p, dt); continue }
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
