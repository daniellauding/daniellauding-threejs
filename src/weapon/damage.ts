import type * as THREE from 'three'
import type { WeaponId } from './defs'

/**
 * One way for every weapon to hurt things that are not players, bots or the shooting
 * range: register a damageable (a vehicle, a door, a barrel…) and every hitscan round,
 * knife stab and explosion that reaches it calls its onHit. Separately, onHit() listeners
 * hear about every hit any local weapon makes (players, bots, targets, damageables and the
 * world), for effects, stats or sync.
 *
 *   import { damageables, onHit } from './weapon/damage'
 *   const off = damageables.add({
 *     root: jeep.group,                       // hits on it or anything under it count
 *     hitMeshes: [jeep.body],                 // optional: what rays test (default: root)
 *     alive: () => jeep.hp > 0,               // optional: false = not hit any more
 *     onHit: (e) => { jeep.hp -= e.damage },  // e: damage, weapon, point, dir, head, splash
 *   })
 *   off()                                     // unregister
 *
 * Rays: damageables are in Weapon.collectHitList (every hitscan weapon and the knife test
 * them). Splash: an explosion within its radius of root's world position hits it, damage
 * falling off with distance. Only the local player's weapons call these (multiplayer sync
 * of what a damageable does is up to its owner).
 */

export interface HitEvent {
  /** what the shot touched (the ray's mesh), or the damageable's root for splash */
  object: THREE.Object3D
  /** the registered damageable it belongs to (null: a player, bot, target or the world) */
  target: Damageable | null
  damage: number
  weapon: WeaponId
  point: THREE.Vector3
  /** direction of the shot (splash: from the blast outwards) */
  dir: THREE.Vector3
  /** a head hit (sniper, pistol, knife from behind count it) */
  head: boolean
  splash: boolean
  /** what it was: 'player' (another player or a bot), 'target', 'damageable', 'world' */
  kind: 'player' | 'target' | 'damageable' | 'world'
}

export interface Damageable {
  root: THREE.Object3D
  hitMeshes?: THREE.Object3D[]
  alive?: () => boolean
  onHit(e: HitEvent): void
}

const list: Damageable[] = []
const listeners = new Set<(e: HitEvent) => void>()

export const damageables = {
  get list(): readonly Damageable[] { return list },
  /** Register; returns a function that unregisters it */
  add(d: Damageable) {
    list.push(d)
    return () => { const i = list.indexOf(d); if (i >= 0) list.splice(i, 1) }
  },
  /** The damageable a hit object belongs to (itself or a parent is a root), or null */
  of(obj: THREE.Object3D | null): Damageable | null {
    if (!list.length) return null
    for (let o = obj; o; o = o.parent) for (const d of list) if (d.root === o && (d.alive?.() ?? true)) return d
    return null
  },
  /** Add their meshes to a hit list (Weapon.collectHitList) */
  collect(out: THREE.Object3D[]) {
    for (const d of list) {
      if (!(d.alive?.() ?? true)) continue
      if (d.hitMeshes) for (const m of d.hitMeshes) out.push(m)
      else out.push(d.root)
    }
  },
}

/** Hear about every hit the local weapons make; returns a function that stops listening */
export function onHit(fn: (e: HitEvent) => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** Weapons call this for each hit: the damageable's own onHit first, then the listeners */
export function emitHit(e: HitEvent) {
  e.target?.onHit(e)
  for (const l of listeners) l(e)
}
