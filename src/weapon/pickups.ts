import * as THREE from 'three'
import type { WeaponId } from './defs'
import { buildWeaponModel, buildHealthPickup, buildAmmoPickup, buildPickupBase, mergeByMaterial } from './models'

/**
 * Quake-style pickups: they hover and turn over a glowing ring, you take one by
 * walking through it, and it comes back after a while. Weapons give the weapon
 * and some ammo, ammo boxes give rounds for one weapon, medkits give health.
 * Placed out on the ring round the playground (away from the props, the
 * shooting range and the multiplayer spawn points).
 */

export type PickupKind = 'health' | 'ammo' | 'weapon'

export interface Pickup {
  kind: PickupKind
  weapon?: WeaponId
  amount: number
  pos: THREE.Vector3
  root: THREE.Group
  model: THREE.Object3D
  respawn: number
  /** seconds until it is back (0: there) */
  away: number
  /** parked while a map is loaded (the playground's own pickups): not updated, not taken */
  off?: boolean
}

const TOUCH = 1.15
const SPIN = 1.6

interface Spot { kind: PickupKind; weapon?: WeaponId; amount: number; at: [number, number]; respawn: number }
/** A pickup placed by a map (src/maps), in world space */
export interface PlacedSpot { kind: PickupKind; weapon?: WeaponId; amount: number; pos: THREE.Vector3; respawn: number }

const SPOTS: Spot[] = [
  { kind: 'weapon', weapon: 'mg', amount: 40, at: [-18, 20], respawn: 10 },
  { kind: 'weapon', weapon: 'rl', amount: 6, at: [21, -23], respawn: 15 },
  { kind: 'weapon', weapon: 'gr', amount: 4, at: [25, 13], respawn: 12 },
  { kind: 'health', amount: 25, at: [-26, -8], respawn: 20 },
  { kind: 'health', amount: 25, at: [15, 26], respawn: 20 },
  { kind: 'health', amount: 25, at: [-7, 27], respawn: 20 },
  { kind: 'ammo', weapon: 'mg', amount: 50, at: [-24, 13], respawn: 15 },
  { kind: 'ammo', weapon: 'rl', amount: 5, at: [27, -7], respawn: 20 },
  { kind: 'ammo', weapon: 'gr', amount: 3, at: [-20, -25], respawn: 20 },
]

const COLORS: Record<PickupKind, number> = { health: 0xff6b6b, ammo: 0xffd84a, weapon: 0x6bc4ff }

export class Pickups {
  readonly list: Pickup[] = []
  private t = 0

  private scene: THREE.Scene

  constructor(scene: THREE.Scene) {
    this.scene = scene
    for (const s of SPOTS) this.list.push(this.build(s.kind, s.weapon, s.amount, new THREE.Vector3(s.at[0], 0, s.at[1]), s.respawn))
  }

  private build(kind: PickupKind, weapon: WeaponId | undefined, amount: number, at: THREE.Vector3, respawn: number): Pickup {
    const root = new THREE.Group()
    root.name = `pickup-${kind}${weapon ? '-' + weapon : ''}`
    root.position.copy(at)
    root.add(buildPickupBase(COLORS[kind]))
    let model: THREE.Object3D
    if (kind === 'health') model = buildHealthPickup()
    else if (kind === 'ammo') model = weapon === 'sn' ? mergeByMaterial(buildAmmoPickup(weapon), true) : buildAmmoPickup(weapon!)
    else {
      // the sniper rifle has many small parts: one draw call for it on the maps that place several
      const m = mergeByMaterial(buildWeaponModel(weapon!)!, weapon === 'sn')
      // centre it over the ring, a little bigger than in the hand
      const box = new THREE.Box3().setFromObject(m)
      const c = box.getCenter(new THREE.Vector3())
      m.position.sub(c)
      const holder = new THREE.Group()
      holder.add(m)
      holder.scale.setScalar(weapon === 'gr' ? 2.4 : 1.1)
      model = holder
    }
    model.position.y = 0.7
    // sniper pickups (up to five in sight on Sommardal) cast no shadow: two draw calls each, not three
    model.traverse((o) => { o.castShadow = weapon !== 'sn' })
    root.add(model)
    this.scene.add(root)
    return { kind, weapon, amount, pos: root.position, root, model, respawn, away: 0 }
  }

  /** A map's pickups (src/maps); returns them so the map can take them away again */
  place(spots: PlacedSpot[]): Pickup[] {
    const added = spots.map((s) => this.build(s.kind, s.weapon, s.amount, s.pos, s.respawn))
    this.list.push(...added)
    return added
  }

  remove(gone: Pickup[]) {
    const set = new Set(gone)
    for (const p of gone) p.root.removeFromParent()
    let j = 0
    for (let i = 0; i < this.list.length; i++) if (!set.has(this.list[i])) this.list[j++] = this.list[i]
    this.list.length = j
  }

  /**
   * Per frame: spin, bob, respawn; `take` decides if the player can use one he is
   * touching (false: full already, it stays).
   */
  update(dt: number, feet: THREE.Vector3, canTouch: boolean, take: (p: Pickup) => boolean) {
    this.t += dt
    for (const p of this.list) {
      if (p.off) continue
      if (p.away > 0) {
        p.away -= dt
        if (p.away <= 0) { p.away = 0; p.root.visible = true; p.model.scale.setScalar(0.01) }
        continue
      }
      // pop back in
      if (p.model.scale.x < 1) p.model.scale.setScalar(Math.min(1, p.model.scale.x + dt * 4))
      p.model.rotation.y += dt * SPIN
      p.model.position.y = 0.7 + Math.sin(this.t * 2 + p.pos.x) * 0.08
      if (!canTouch) continue
      if (Math.hypot(feet.x - p.pos.x, feet.z - p.pos.z) > TOUCH || feet.y - p.pos.y > 1.6 || p.pos.y - feet.y > 0.5) continue
      if (!take(p)) continue
      p.away = p.respawn
      p.root.visible = false
    }
  }
}
