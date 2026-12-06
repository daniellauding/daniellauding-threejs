import * as THREE from 'three'
import '../ui/lobby.css'
import type { Character } from '../character'
import type { InteractionManager } from '../interactable'
import type { Weapon, ShotHook } from '../weapon'
import type { Arsenal } from '../weapon/arsenal'
import { scene } from '../scene'
import { isChatActive } from '../ui/chat'
import { MpHud } from '../ui/mpHud'
import { AvatarFactory, RemotePlayers } from '../net/remote'
import { SPAWNS, type PlayerInfo, type Snapshot } from '../net/protocol'
import { WEAPONS, type WeaponId } from '../weapon/defs'
import { WORLD_RADIUS } from '../constants'

/**
 * Bots for testing, offline and easy: a colour variant of the character with a
 * name tag, drawn like a remote player (src/net/remote.ts). They wander, strafe
 * round you once they have seen you for about a second, and shoot slowly and
 * badly (railgun or machinegun). Your shots, rockets and grenades hurt them;
 * they die, respawn, and show in the kill feed, corner and scoreboard (hold ` or P).
 *
 * Multiplayer: not started there (the weapon's shot hook belongs to the network
 * session). Hook for later: `hostBots` – a host could run this same brain and
 * send the bots' snapshots and shots as its own players.
 */

export interface BotDeps {
  character: Character
  interactions: InteractionManager
  player: { position: THREE.Vector3; velocity: THREE.Vector3; facingYaw: number }
  weapon: Weapon
  arsenal: Arsenal
  loaded: Promise<unknown>
  say: (text: string) => void
}

const MAX_BOTS = 8
const SELF = 'me'
const COLOURS = ['daniel-red', 'daniel-blue', 'daniel-green']
const WALK = 4.2
const SEE = 34
const REACTION = 1.0
const KEEP = 11
const RESPAWN = 3
/** Easy: how often a shot lands (falls off with distance and your speed) */
const ACCURACY: Partial<Record<WeaponId, number>> = { rail: 0.3, mg: 0.2 }
const DAMAGE: Partial<Record<WeaponId, number>> = { rail: 35, mg: 5 }

interface Bot {
  info: PlayerInfo
  pos: THREE.Vector3
  vel: THREE.Vector3
  yaw: number
  pitch: number
  target: THREE.Vector3
  seenT: number
  fireT: number
  burst: number
  weapon: 'rail' | 'mg'
  strafe: number
  strafeT: number
  respawnAt: number
  knock: THREE.Vector3
}

const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _c = new THREE.Vector3()

let instance: Promise<Bots> | null = null
/** The one bot manager (created on first use) */
export function getBots(d: BotDeps) {
  return (instance ??= d.loaded.then(() => new Bots(d)))
}

/** Hook for a multiplayer host later: true when bots may run in this session */
export const hostBots = { allowed: () => true }

class Bots {
  private d: BotDeps
  private hud: MpHud | null = null
  private remotes: RemotePlayers | null = null
  private bots: Bot[] = []
  private me: PlayerInfo = { id: SELF, name: 'You', character: 'daniel', spectator: false, frags: 0, deaths: 0, ping: 0, hp: 100, alive: true }
  private hook: ShotHook
  private last = performance.now()
  private n = 0
  private prev = new THREE.Vector3()
  private running = false

  constructor(d: BotDeps) {
    this.d = d
    this.hook = {
      collect: (list) => this.remotes?.collectHitboxes(list),
      claims: (obj) => !!this.remotes?.byHitbox(obj),
      fired: (_m, _e, hit) => this.hitBy(hit, WEAPONS.rail.damage, 'rail'),
      bullet: (w, _m, _e, hit, damage) => this.hitBy(hit, damage, w),
      exploded: (w, at) => this.splash(w, at),
    }
    d.arsenal.health.on((e) => {
      if (e.t !== 'death' || !this.bots.length) return
      this.me.deaths++
      this.me.alive = false
      const killer = this.bots.find((b) => b.info.name === e.from)
      if (killer) killer.info.frags++
      this.hud?.killFeed(e.from === 'yourself' ? 'You' : e.from, 'You', true)
      this.refresh()
    })
    d.arsenal.health.on((e) => { if (e.t === 'respawn') this.me.alive = true })
    document.addEventListener('keydown', (e) => this.onKey(e, true))
    document.addEventListener('keyup', (e) => this.onKey(e, false))
  }

  get list() {
    return this.bots
  }

  command(cmd: string) {
    if (this.d.weapon.shotHook && this.d.weapon.shotHook !== this.hook) {
      this.d.say('* Bots are offline only for now')
      return
    }
    if (cmd === 'add') this.add()
    else if (cmd === 'remove') this.remove()
    else if (cmd === 'clear') { while (this.bots.length) this.remove() }
    else if (cmd === 'list') this.d.say(`* ${this.bots.length} bot${this.bots.length === 1 ? '' : 's'} (/bot add, /bot remove, /bots N, B)`)
    else {
      const want = Math.max(0, Math.min(MAX_BOTS, Number(cmd)))
      while (this.bots.length < want) this.add()
      while (this.bots.length > want) this.remove()
    }
  }

  private ensure() {
    if (this.remotes) return
    const { interactions, character, weapon } = this.d
    const rifleItem = interactions.items.find((it) => it.config.name === 'Rifle' && !it.config.carry)
    const attached = interactions.items.filter((it) => it.isActive && it.config.type === 'hold' && it.model).map((it) => it.model!)
    const factory = new AvatarFactory(character, attached, rifleItem?.model ?? null)
    this.hud = new MpHud()
    this.remotes = new RemotePlayers(factory, scene, weapon.effects, this.hud.tags)
  }

  private add() {
    if (this.bots.length >= MAX_BOTS) { this.d.say(`* At most ${MAX_BOTS} bots`); return }
    this.ensure()
    const id = `bot${++this.n}`
    const info: PlayerInfo = {
      id, name: `Bot ${this.n}`, character: COLOURS[(this.n - 1) % COLOURS.length], spectator: false,
      frags: 0, deaths: 0, ping: 0, hp: 100, alive: true,
    }
    const b: Bot = {
      info, pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0, pitch: 0, target: new THREE.Vector3(),
      seenT: 0, fireT: 0, burst: 0, weapon: this.n % 2 ? 'rail' : 'mg', strafe: 1, strafeT: 0, respawnAt: 0,
      knock: new THREE.Vector3(),
    }
    this.spawnAt(b)
    this.bots.push(b)
    this.remotes!.add(info)
    this.d.weapon.shotHook = this.hook
    this.d.say(`* ${info.name} joined (${b.weapon === 'rail' ? 'railgun' : 'machinegun'}, easy)`)
    this.refresh()
    if (!this.running) { this.running = true; this.last = performance.now(); requestAnimationFrame(this.frame) }
  }

  private remove() {
    const b = this.bots.pop()
    if (!b) return
    this.remotes?.remove(b.info.id)
    this.d.say(`* ${b.info.name} left`)
    if (!this.bots.length && this.d.weapon.shotHook === this.hook) this.d.weapon.shotHook = null
    this.refresh()
  }

  private spawnAt(b: Bot) {
    // the spawn point farthest from the player
    const p = this.d.player.position
    let best = SPAWNS[0]
    let bd = -1
    for (const s of SPAWNS) {
      const dd = Math.hypot(s[0] - p.x, s[2] - p.z) + Math.random() * 6
      if (dd > bd) { bd = dd; best = s }
    }
    b.pos.set(best[0], 0, best[2])
    b.vel.set(0, 0, 0)
    b.yaw = Math.atan2(-best[0], -best[2])
    b.seenT = 0
    b.fireT = 1 + Math.random()
    this.pickTarget(b)
  }

  private pickTarget(b: Bot) {
    const a = Math.random() * Math.PI * 2
    const r = 6 + Math.random() * 22
    b.target.set(Math.cos(a) * r, 0, Math.sin(a) * r)
  }

  // ---------- damage ----------
  private hitBy(hit: THREE.Object3D | null, damage: number, w: WeaponId) {
    const r = hit ? this.remotes?.byHitbox(hit) : undefined
    const b = r ? this.bots.find((x) => x.info.id === r.info.id) : undefined
    if (b) this.hurt(b, damage, w)
  }

  private splash(w: WeaponId, at: THREE.Vector3) {
    const s = WEAPONS[w].splash
    if (!s) return
    for (const b of this.bots) {
      if (!b.info.alive) continue
      _a.copy(b.pos).y += 0.9
      const dd = _a.distanceTo(at)
      if (dd > s.radius) continue
      const k = 1 - dd / s.radius
      _b.subVectors(_a, at).normalize()
      b.knock.addScaledVector(_b, s.knock * k)
      this.hurt(b, Math.round(s.damage * k), w)
    }
  }

  private hurt(b: Bot, damage: number, w: WeaponId) {
    if (!b.info.alive) return
    b.info.hp = Math.max(0, b.info.hp - damage)
    b.seenT = Math.max(b.seenT, REACTION * 0.6) // shot at: turns to you quicker
    if (b.info.hp > 0) return
    b.info.alive = false
    b.info.deaths++
    b.respawnAt = performance.now() + RESPAWN * 1000
    this.me.frags++
    this.hud?.killFeed('You', b.info.name, true)
    this.hud?.message(`You fragged ${b.info.name}`)
    void w
    this.refresh()
  }

  // ---------- per frame ----------
  private frame = () => {
    if (!this.bots.length) { this.running = false; return }
    requestAnimationFrame(this.frame)
    const now = performance.now()
    const dt = Math.min((now - this.last) / 1000, 0.1)
    this.last = now
    const { player } = this.d
    const list: Array<[string, Snapshot]> = []
    for (const b of this.bots) {
      this.think(b, dt, now)
      list.push([b.info.id, this.snapshot(b)])
    }
    const remotes = this.remotes!
    remotes.state(now, list, SELF)
    remotes.update(dt)
    // you cannot walk through them
    if (!this.d.arsenal.health.dead) remotes.collide(player.position, player.velocity, this.prev)
    this.prev.copy(player.position)
  }

  private think(b: Bot, dt: number, now: number) {
    const { player, arsenal } = this.d
    if (!b.info.alive) {
      b.vel.set(0, 0, 0)
      if (now >= b.respawnAt) {
        b.info.alive = true
        b.info.hp = 100
        this.spawnAt(b)
        this.remotes?.map.get(b.info.id)?.teleport([b.pos.x, 0, b.pos.z], b.yaw)
      }
      return
    }
    _a.subVectors(player.position, b.pos).setY(0)
    const dist = _a.length()
    const sees = dist < SEE && !arsenal.health.dead
    b.seenT = sees ? b.seenT + dt : Math.max(0, b.seenT - dt * 2)
    const fighting = b.seenT > 0.3

    // where to go: wander to points; fighting: strafe round you at a distance
    if (fighting) {
      b.strafeT -= dt
      if (b.strafeT <= 0) { b.strafe = Math.random() < 0.5 ? -1 : 1; b.strafeT = 1.2 + Math.random() * 1.8 }
      _a.divideScalar(Math.max(dist, 1e-3))
      _b.set(_a.z * b.strafe, 0, -_a.x * b.strafe).multiplyScalar(0.8)
      _b.addScaledVector(_a, THREE.MathUtils.clamp((dist - KEEP) / 4, -1, 1))
      if (_b.lengthSq() > 1) _b.normalize()
      b.vel.lerp(_c.copy(_b).multiplyScalar(WALK * 0.8), Math.min(1, dt * 4))
      b.yaw = Math.atan2(_a.x, _a.z)
      b.pitch = Math.atan2(0.2, Math.max(dist, 1))
    } else {
      _b.subVectors(b.target, b.pos).setY(0)
      if (_b.length() < 1.2) this.pickTarget(b)
      _b.normalize()
      b.vel.lerp(_c.copy(_b).multiplyScalar(WALK), Math.min(1, dt * 3))
      if (b.vel.lengthSq() > 0.2) b.yaw = Math.atan2(b.vel.x, b.vel.z)
      b.pitch = 0
    }
    b.pos.addScaledVector(b.vel, dt)
    // a blast pushes them about (and up a little)
    if (b.knock.lengthSq() > 0.01) {
      b.pos.addScaledVector(b.knock, dt)
      b.knock.multiplyScalar(Math.exp(-dt * 4))
    }
    const r = Math.hypot(b.pos.x, b.pos.z)
    if (r > WORLD_RADIUS - 2) b.pos.multiplyScalar((WORLD_RADIUS - 2) / r)

    // shooting: after a slow reaction, a shot every couple of seconds (bursts of 3 for the machinegun)
    if (!fighting || b.seenT < REACTION) return
    b.fireT -= dt
    if (b.fireT > 0) return
    this.shoot(b, dist)
    if (b.weapon === 'mg') {
      b.burst++
      if (b.burst < 3) { b.fireT = 0.14; return }
      b.burst = 0
      b.fireT = 1.6 + Math.random() * 0.8
    } else b.fireT = 2.4 + Math.random() * 1.2
  }

  private shoot(b: Bot, dist: number) {
    const { player, arsenal, weapon } = this.d
    const r = this.remotes?.map.get(b.info.id)
    if (!r) return
    const o = r.muzzle(_a)
    const speed = Math.hypot(player.velocity.x, player.velocity.z)
    const chance = (ACCURACY[b.weapon] ?? 0.2) * THREE.MathUtils.clamp(1.2 - dist / 40, 0.3, 1) * (speed > 6 ? 0.5 : 1)
    const hit = Math.random() < chance
    _b.copy(player.position).y += 1.1
    if (!hit) {
      // a miss: off to the side, past him
      _c.set(Math.random() - 0.5, Math.random() * 0.6 - 0.2, Math.random() - 0.5).normalize().multiplyScalar(1 + Math.random() * 1.6)
      _b.add(_c)
      _c.subVectors(_b, o).multiplyScalar(1.6)
      _b.copy(o).add(_c)
      if (_b.y < 0) _b.y = 0.02
    }
    if (b.weapon === 'rail') this.remotes!.shot(b.info.id, o.toArray(), _b.toArray())
    else arsenal.remoteBullet(o, _b)
    if (hit && !arsenal.health.dead) {
      arsenal.health.damage(DAMAGE[b.weapon] ?? 5, b.info.name)
      weapon.effects.impact(_b, _c.subVectors(o, _b).normalize(), null)
    }
  }

  private snapshot(b: Bot): Snapshot {
    const sp = Math.hypot(b.vel.x, b.vel.z)
    return {
      p: [b.pos.x, 0, b.pos.z],
      v: [b.vel.x, 0, b.vel.z],
      y: b.yaw,
      pt: b.pitch,
      a: sp > 0.6 ? 'walk' : 'idle',
      w: b.info.alive ? (b.seenT > REACTION ? 2 : 1) : 0,
      m: '',
    }
  }

  // ---------- HUD ----------
  private players() {
    return [this.me, ...this.bots.map((b) => b.info)]
  }

  private refresh() {
    if (!this.hud) return
    const corner = document.getElementById('mp-corner')
    if (corner) corner.style.display = this.bots.length ? '' : 'none'
    this.hud.setCorner(this.players(), SELF, true)
    if (this.hud.scoreOpen) this.hud.renderScore(this.players(), [], SELF)
  }

  private onKey(e: KeyboardEvent, down: boolean) {
    if (!this.hud || !this.bots.length || isChatActive()) return
    if (e.code !== 'Backquote' && e.code !== 'KeyP') return
    if (down && !e.repeat) this.hud.renderScore(this.players(), [], SELF)
    this.hud.showScore(down)
  }
}
