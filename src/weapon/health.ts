import * as THREE from 'three'

/**
 * Health and armour (Quake: 100 hp, armour 0 for now). Offline it is local: own
 * rocket/grenade splash and bots hurt, at 0 he goes down and is back on his feet
 * at the start after 2 s. In multiplayer the server owns hp (src/net/game.ts calls
 * fromServer) and its own death/respawn; local damage is then only a flash.
 */

export const MAX_HEALTH = 100
export const MAX_ARMOR = 100
const RESPAWN = 2

export type HealthEvent =
  | { t: 'damage'; amount: number; from: string }
  | { t: 'heal'; amount: number }
  | { t: 'death'; from: string }
  | { t: 'respawn' }

interface HealthDeps {
  player: { position: THREE.Vector3; velocity: THREE.Vector3; facingYaw: number; isProne: boolean }
  /** where he gets back up offline */
  spawn: () => { p: THREE.Vector3; yaw: number }
}

export class Health {
  hp = MAX_HEALTH
  armor = 0
  dead = false
  /** multiplayer: the server owns hp, death and respawn */
  server = false
  private deathT = 0
  private deathPos = new THREE.Vector3()
  private listeners: Array<(e: HealthEvent) => void> = []
  private deps: HealthDeps

  constructor(deps: HealthDeps) {
    this.deps = deps
  }

  on(fn: (e: HealthEvent) => void) {
    this.listeners.push(fn)
  }

  private emit(e: HealthEvent) {
    for (const l of this.listeners) l(e)
  }

  /** Offline damage (armour takes two thirds while it lasts, as in Quake) */
  damage(amount: number, from = 'yourself') {
    if (this.dead || amount <= 0) return
    if (this.server) { this.emit({ t: 'damage', amount, from }); return }
    const save = Math.min(this.armor, Math.ceil(amount * (2 / 3)))
    this.armor -= save
    const take = Math.round(amount - save)
    this.hp = Math.max(0, this.hp - take)
    this.emit({ t: 'damage', amount: take, from })
    if (this.hp <= 0) this.die(from)
  }

  heal(amount: number) {
    if (this.dead || this.hp >= MAX_HEALTH) return false
    this.hp = Math.min(MAX_HEALTH, this.hp + amount)
    this.emit({ t: 'heal', amount })
    return true
  }

  addArmor(amount: number) {
    if (this.armor >= MAX_ARMOR) return false
    this.armor = Math.min(MAX_ARMOR, this.armor + amount)
    return true
  }

  /** Multiplayer: the server's number for us */
  fromServer(hp: number, by = '') {
    const was = this.hp
    this.hp = Math.max(0, Math.min(MAX_HEALTH, Math.round(hp)))
    if (this.hp < was) this.emit({ t: 'damage', amount: was - this.hp, from: by })
    else if (this.hp > was) this.emit({ t: 'heal', amount: this.hp - was })
  }

  /** Multiplayer respawn: full health again */
  reset() {
    this.hp = MAX_HEALTH
    this.armor = 0
    this.dead = false
  }

  /**
   * Offline "Respawn" (Esc menu): back on his feet at a spawn now, full health, not
   * counted as a death. Online the server owns this (returns null).
   */
  respawnNow() {
    if (this.server) return null
    const { player } = this.deps
    const s = this.deps.spawn()
    this.dead = false
    this.hp = MAX_HEALTH
    this.armor = 0
    player.isProne = false
    player.position.copy(s.p)
    player.velocity.set(0, 0, 0)
    player.facingYaw = s.yaw
    this.emit({ t: 'respawn' })
    return s
  }

  private die(from: string) {
    this.dead = true
    this.deathT = 0
    this.deathPos.copy(this.deps.player.position)
    this.deps.player.isProne = true
    this.emit({ t: 'death', from })
  }

  update(dt: number) {
    if (!this.dead || this.server) return
    const { player } = this.deps
    player.position.copy(this.deathPos)
    player.velocity.set(0, 0, 0)
    player.isProne = true
    this.deathT += dt
    if (this.deathT < RESPAWN) return
    const s = this.deps.spawn()
    this.dead = false
    this.hp = MAX_HEALTH
    this.armor = 0
    player.isProne = false
    player.position.copy(s.p)
    player.facingYaw = s.yaw
    this.emit({ t: 'respawn' })
  }
}
