import * as THREE from 'three'
import '../ui/lobby.css'
import type { Character } from '../character'
import type { InteractionManager } from '../interactable'
import type { Weapon, ShotHook } from '../weapon'
import type { Arsenal } from '../weapon/arsenal'
import { scene, collidables } from '../scene'
import { isChatActive } from '../ui/chat'
import { MpHud } from '../ui/mpHud'
import { AvatarFactory, RemotePlayers } from '../net/remote'
import { SPAWNS, type PlayerInfo, type Snapshot } from '../net/protocol'
import { WEAPONS, type WeaponId } from '../weapon/defs'
import { WORLD_RADIUS } from '../constants'
import { mapHooks } from '../maps/hooks'
import type { BuiltMap } from '../maps/build'
import { mapMode } from '../maps/shared.ts'
import { lookFor } from '../net/characters'
import type { Pickup } from '../weapon/pickups'
import { navFor, type MapNav } from './nav'
import { fallDamage, inMapWater } from '../weapon/fall'

/**
 * Bots for testing, offline and easy: a colour variant of the character with a
 * name tag, drawn like a remote player (src/net/remote.ts). They wander, strafe
 * round you once they have seen you for about a second, and shoot slowly and
 * badly (railgun or machinegun). Your shots, rockets and grenades hurt them;
 * they die, respawn, and show in the kill feed, corner and scoreboard (hold ` or P).
 *
 * On a map (src/maps) they play the map: they spawn on its spawns, walk its
 * navigation graph (src/bots/nav.ts: floors, stairs, ramps, ladders, jump pads,
 * the underground), only see you with nothing solid between, pick up health,
 * the machinegun and the sniper rifle (a sniper bot sees twice as far, shoots
 * slower and hits harder), and fight each other too. Falls hurt them as they
 * hurt you (src/weapon/fall.ts). On team maps they take sides
 * (the first bot is on the other team, the next on yours, …), wear the team's
 * colour, and nobody hurts their own team.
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
const ACCURACY: Partial<Record<WeaponId, number>> = { rail: 0.3, mg: 0.2, sn: 0.35, pi: 0.25 }
const DAMAGE: Partial<Record<WeaponId, number>> = { rail: 35, mg: 5, sn: 55, pi: 12 }
/** Rounds a bot gets with a sniper rifle; when they are gone it draws its pistol */
const BOT_SN_ROUNDS = 10
/** How far off a shot still has its full odds (m): the sniper keeps them three times as far */
const AIM_FALLOFF: Partial<Record<WeaponId, number>> = { sn: 120 }
type BotWeapon = 'rail' | 'mg' | 'sn' | 'pi'

/**
 * How good the bots are (Esc menu, ?bots=easy|normal|hard, /bots hard; saved here). Easy is
 * the bots as they always were. Normal and Hard react sooner, track you with a turning
 * speed instead of knowing where you are, hit more often (never every time), shoot faster,
 * close in, only fire with a clear line, back off to cover when hurt, take out the pistol up
 * close with a sniper rifle and stab in reach.
 *   reaction: seconds from seeing you to the first shot (a human: ~0.25)
 *   aim: × the weapon's hit odds (capped at MAX_HIT); track: how fast the aim turns (rad/s)
 *   fire: × the time between shots; see: × how far they see; keep: the distance they hold
 */
export type BotLevel = 'easy' | 'normal' | 'hard'
export const BOT_LEVELS: BotLevel[] = ['easy', 'normal', 'hard']
interface BotProfile { reaction: number; aim: number; track: number; fire: number; see: number; keep: number; smart: boolean }
const PROFILES: Record<BotLevel, BotProfile> = {
  easy: { reaction: REACTION, aim: 1, track: Infinity, fire: 1, see: 1, keep: KEEP, smart: false },
  normal: { reaction: 0.5, aim: 1.7, track: 4, fire: 0.75, see: 1.2, keep: 9, smart: true },
  hard: { reaction: 0.25, aim: 2.6, track: 7, fire: 0.55, see: 1.4, keep: 7, smart: true },
}
/** Nobody hits every shot: the most a single shot's odds can be */
const MAX_HIT = 0.75
/** Aim this far off (rad) and the shot's odds fall to a third: tracking matters */
const AIM_ERR = 0.12
/** Knife reach and damage for a smart bot up close */
const BOT_STAB = { reach: 2.2, damage: 50, every: 0.8 }
/** Hurt below this, a smart bot backs off out of your line */
const COVER_HP = 40
const LEVEL_KEY = 'gubbe-bots'

function initialLevel(): BotLevel {
  const q = new URLSearchParams(location.search).get('bots')
  if (q && (BOT_LEVELS as string[]).includes(q)) return q as BotLevel
  try {
    const s = localStorage.getItem(LEVEL_KEY)
    if (s && (BOT_LEVELS as string[]).includes(s)) return s as BotLevel
  } catch { /* storage blocked */ }
  return 'easy'
}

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
  weapon: BotWeapon
  strafe: number
  strafeT: number
  respawnAt: number
  knock: THREE.Vector3
  // ---- on a map (src/bots/nav.ts) ----
  fall: { v: number }
  grounded: boolean
  /** highest point since it last stood on something (fall damage) */
  peakY: number
  /** sniper rounds left (0: the pistol) */
  snAmmo: number
  path: number[] | null
  pathI: number
  /** a ladder climb or a jump-pad flight in progress */
  trav: null | { kind: 'ladder' | 'pad'; a: THREE.Vector3; b: THREE.Vector3; t: number; T: number; pad?: number }
  stuckT: number
  stuckAt: THREE.Vector3
  stuckN: number
  losT: number
  foe: Foe | null
  lastSeen: THREE.Vector3 | null
  /** where it aims (yaw), turning towards the foe at the level's tracking speed */
  aimYaw: number
  /** how far the aim still is off the foe (rad) */
  aimErr: number
  /** the playground's line-of-sight check, a few times a second */
  clear: boolean
}

/** Someone a bot can fight on a map: you, or another bot */
interface Foe { bot: Bot | null; pos: THREE.Vector3 }

const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _c = new THREE.Vector3()
const _ray = new THREE.Ray()
const _hit = new THREE.Vector3()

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
  /** how good they are (Esc menu, ?bots=, /bots hard) */
  level: BotLevel = initialLevel()
  private get P() { return PROFILES[this.level] }
  // ---- on a map ----
  private mapRef: BuiltMap | null = null
  private nav: MapNav | null = null
  private mode: 'ffa' | 'teams' = 'ffa'
  private meFoe: Foe = { bot: null, pos: new THREE.Vector3() }
  /** QA: peaceful bots only walk (navigation checks); stats */
  readonly debug = { peaceful: false }
  readonly stats = { unsticks: 0, repaths: 0, pickups: 0, pads: 0, ladders: 0, botFrags: 0, hitsOnYou: 0 }

  constructor(d: BotDeps) {
    this.d = d
    this.hook = {
      collect: (list) => this.remotes?.collectHitboxes(list),
      claims: (obj) => !!this.remotes?.byHitbox(obj),
      yawOf: (obj) => this.remotes?.byHitbox(obj)?.yaw,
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
      this.hud?.killFeed(e.from === 'yourself' || e.from === 'fall' ? 'You' : e.from, 'You', true, e.from === 'fall' ? 'FALL' : undefined)
      this.refresh()
    })
    d.arsenal.health.on((e) => { if (e.t === 'respawn') this.me.alive = true })
    document.addEventListener('keydown', (e) => this.onKey(e, true))
    document.addEventListener('keyup', (e) => this.onKey(e, false))
  }

  get list() {
    return this.bots
  }

  /** Bots run offline only (online the server has no bots) */
  get available() {
    return !(this.d.weapon.shotHook && this.d.weapon.shotHook !== this.hook)
  }

  /** QA: the navigation graph of the map they are on (null on the playground) */
  get navGraph() {
    return this.nav
  }

  /**
   * QA: run the bots' brains for `seconds` of game time in fixed steps, without
   * drawing (a slow machine draws a frame a second; the walking is what is tested).
   * Returns each bot's track, sampled every `sample` s: [x, y, z, on a ladder/pad]
   */
  simulate(seconds: number, dt = 1 / 30, sample = 0.5) {
    this.syncMap()
    const tracks: Array<Array<[number, number, number, boolean]>> = this.bots.map(() => [])
    const t0 = performance.now()
    let next = 0
    for (let t = 0; t <= seconds; t += dt) {
      const now = t0 + t * 1000
      for (const b of this.bots) {
        if (this.nav) this.thinkMap(b, dt, now)
        else this.think(b, dt, now)
      }
      if (t >= next) {
        next += sample
        this.bots.forEach((b, i) => tracks[i].push([b.pos.x, b.pos.y, b.pos.z, !!b.trav]))
      }
    }
    for (const b of this.bots) this.remotes?.map.get(b.info.id)?.teleport([b.pos.x, this.nav ? b.pos.y : 0, b.pos.z], b.yaw)
    return tracks
  }

  command(cmd: string) {
    if (this.d.weapon.shotHook && this.d.weapon.shotHook !== this.hook) {
      this.d.say('* Bots are offline only for now')
      return
    }
    if ((BOT_LEVELS as string[]).includes(cmd)) { this.setLevel(cmd as BotLevel); return }
    if (cmd === 'add') this.add()
    else if (cmd === 'remove') this.remove()
    else if (cmd === 'clear') { while (this.bots.length) this.remove() }
    else if (cmd === 'list') this.d.say(`* ${this.bots.length} bot${this.bots.length === 1 ? '' : 's'} (/bot add, /bot remove, /bots N, /bots easy|normal|hard, B)`)
    else {
      const want = Math.max(0, Math.min(MAX_BOTS, Number(cmd)))
      while (this.bots.length < want) this.add()
      while (this.bots.length > want) this.remove()
    }
  }

  nextLevel(): BotLevel {
    return BOT_LEVELS[(BOT_LEVELS.indexOf(this.level) + 1) % BOT_LEVELS.length]
  }

  setLevel(l: BotLevel) {
    this.level = l
    try { localStorage.setItem(LEVEL_KEY, l) } catch { /* storage blocked */ }
    this.d.say(`* Bots: ${l[0].toUpperCase()}${l.slice(1)}`)
  }

  /** Turn the aim towards `yaw` at the level's tracking speed; how far off it still is (rad) */
  private track(b: Bot, yaw: number, dt: number) {
    let d = yaw - b.aimYaw
    d = Math.atan2(Math.sin(d), Math.cos(d))
    const step = this.P.track * dt
    b.aimYaw = Math.abs(d) <= step ? yaw : b.aimYaw + Math.sign(d) * step
    b.yaw = b.aimYaw
    return Math.abs(d) <= step ? 0 : Math.abs(d) - step
  }

  /** The playground's line of sight: nothing solid (the props' boxes) between the two points */
  private clearLine(from: THREE.Vector3, to: THREE.Vector3) {
    _ray.origin.copy(from)
    _ray.direction.subVectors(to, from)
    const len = _ray.direction.length()
    _ray.direction.divideScalar(Math.max(len, 1e-6))
    for (const c of collidables) {
      if (!_ray.intersectBox(c.box, _hit)) continue
      if (_hit.distanceTo(from) < len - 0.6) return false
    }
    return true
  }

  /** Odds of a shot landing: the weapon's, the level's, the distance, the target's speed, the aim error */
  private odds(b: Bot, w: BotWeapon, dist: number, speed: number) {
    const base = (ACCURACY[w] ?? 0.2) * THREE.MathUtils.clamp(1.2 - dist / (AIM_FALLOFF[w] ?? 40), 0.3, 1) * (speed > 6 ? 0.5 : 1)
    if (this.level === 'easy') return base
    return Math.min(MAX_HIT, base * this.P.aim) * (b.aimErr > AIM_ERR ? 0.33 : 1)
  }

  /** The weapon for this distance: a smart sniper takes out the pistol up close */
  private gunFor(b: Bot, dist: number): BotWeapon {
    return this.P.smart && b.weapon === 'sn' && dist < 10 ? 'pi' : b.weapon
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
      fall: { v: 0 }, grounded: true, peakY: 0, snAmmo: 0, path: null, pathI: 0, trav: null, stuckT: 0, stuckAt: new THREE.Vector3(), stuckN: 0,
      losT: 0, foe: null, lastSeen: null, aimYaw: 0, aimErr: 0, clear: true,
    }
    this.syncMap()
    if (this.mode === 'teams') info.team = this.bots.filter((x) => x.info.team === 'b').length <= this.bots.filter((x) => x.info.team === 'a').length ? 'b' : 'a'
    this.spawnAt(b)
    this.bots.push(b)
    this.remotes!.add(info, lookFor(info.character, info.team))
    this.d.weapon.shotHook = this.hook
    this.d.say(`* ${info.name} joined (${b.weapon === 'rail' ? 'railgun' : 'machinegun'}, ${this.level})`)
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
    if (this.nav) { this.spawnOnMap(b); return }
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
    if (b && !this.friendly(b)) this.hurt(b, damage, w)
  }

  /** On a team map: on your team (you cannot hurt them, they do not shoot you) */
  private friendly(b: Bot) {
    return this.mode === 'teams' && b.info.team === 'a'
  }

  private splash(w: WeaponId, at: THREE.Vector3) {
    const s = WEAPONS[w].splash
    if (!s) return
    for (const b of this.bots) {
      if (!b.info.alive || this.friendly(b)) continue
      _a.copy(b.pos).y += 0.9
      const dd = _a.distanceTo(at)
      if (dd > s.radius) continue
      const k = 1 - dd / s.radius
      _b.subVectors(_a, at).normalize()
      b.knock.addScaledVector(_b, s.knock * k)
      this.hurt(b, Math.round(s.damage * k), w)
    }
  }

  private hurt(b: Bot, damage: number, w: WeaponId, by?: Bot) {
    if (!b.info.alive) return
    b.info.hp = Math.max(0, b.info.hp - damage)
    b.seenT = Math.max(b.seenT, REACTION * 0.6) // shot at: turns to you quicker
    if (b.info.hp > 0) return
    b.info.alive = false
    b.info.deaths++
    b.respawnAt = performance.now() + RESPAWN * 1000
    if (by === b) {
      // its own fall: a death without a frag
      this.hud?.killFeed(b.info.name, b.info.name, false, 'FALL')
      this.refresh()
      return
    }
    if (by) {
      // a bot fragged another bot (on maps)
      by.info.frags++
      this.stats.botFrags++
      this.hud?.killFeed(by.info.name, b.info.name, false, WEAPONS[w]?.short ?? 'RAIL')
      this.refresh()
      return
    }
    this.me.frags++
    this.hud?.killFeed('You', b.info.name, true, WEAPONS[w]?.short ?? 'RAIL')
    this.hud?.message(`You fragged ${b.info.name}`)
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
    this.syncMap()
    const list: Array<[string, Snapshot]> = []
    for (const b of this.bots) {
      if (this.nav) this.thinkMap(b, dt, now)
      else this.think(b, dt, now)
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
    const P = this.P
    let sees = dist < SEE * P.see && !arsenal.health.dead
    // smart bots only count you when nothing solid is in between (checked a few times a second)
    if (sees && P.smart) {
      b.losT -= dt
      if (b.losT <= 0) {
        b.losT = 0.2 + Math.random() * 0.05
        b.clear = this.clearLine(_c.copy(b.pos).setY(1.5), _hit.copy(player.position).setY(player.position.y + 1.2))
      }
      sees = b.clear
    }
    b.seenT = sees ? b.seenT + dt : Math.max(0, b.seenT - dt * 2)
    const fighting = b.seenT > 0.3

    // where to go: wander to points; fighting: strafe round you at a distance
    if (fighting) {
      b.strafeT -= dt
      if (b.strafeT <= 0) { b.strafe = Math.random() < 0.5 ? -1 : 1; b.strafeT = 1.2 + Math.random() * 1.8 }
      _a.divideScalar(Math.max(dist, 1e-3))
      _b.set(_a.z * b.strafe, 0, -_a.x * b.strafe).multiplyScalar(0.8)
      // hold the level's distance; hurt, a smart bot backs off instead
      const back = P.smart && b.info.hp < COVER_HP
      _b.addScaledVector(_a, back ? -1 : THREE.MathUtils.clamp((dist - P.keep) / 4, -1, 1))
      if (_b.lengthSq() > 1) _b.normalize()
      b.vel.lerp(_c.copy(_b).multiplyScalar(WALK * 0.8), Math.min(1, dt * 4))
      if (P.track === Infinity) { b.yaw = b.aimYaw = Math.atan2(_a.x, _a.z); b.aimErr = 0 } else b.aimErr = this.track(b, Math.atan2(_a.x, _a.z), dt)
      b.pitch = Math.atan2(0.2, Math.max(dist, 1))
    } else {
      _b.subVectors(b.target, b.pos).setY(0)
      if (_b.length() < 1.2) this.pickTarget(b)
      _b.normalize()
      b.vel.lerp(_c.copy(_b).multiplyScalar(WALK), Math.min(1, dt * 3))
      if (b.vel.lengthSq() > 0.2) b.yaw = b.aimYaw = Math.atan2(b.vel.x, b.vel.z)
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
    if (!fighting || b.seenT < P.reaction) return
    b.fireT -= dt
    if (b.fireT > 0) return
    if (this.stab(b, dist, null)) return
    this.shoot(b, dist)
    this.nextShot(b, dist)
  }

  private shoot(b: Bot, dist: number) {
    const { player, arsenal, weapon } = this.d
    const r = this.remotes?.map.get(b.info.id)
    if (!r) return
    const o = r.muzzle(_a)
    const speed = Math.hypot(player.velocity.x, player.velocity.z)
    const w = this.gunFor(b, dist)
    const chance = this.odds(b, w, dist, speed)
    const hit = Math.random() < chance
    _b.copy(player.position).y += 1.1
    if (!hit) {
      // a miss: off to the side, past him
      _c.set(Math.random() - 0.5, Math.random() * 0.6 - 0.2, Math.random() - 0.5).normalize().multiplyScalar(1 + Math.random() * 1.6)
      _b.add(_c)
      _c.subVectors(_b, o).multiplyScalar(1.6)
      _b.copy(o).add(_c)
      const floor = mapHooks.floorAt?.(_b.x, _b.y, _b.z) ?? 0
      if (_b.y < floor) _b.y = floor + 0.02
    }
    if (w === 'rail') this.remotes!.shot(b.info.id, o.toArray(), _b.toArray())
    else if (w === 'sn') arsenal.remoteSniper(o, _b)
    else arsenal.remoteBullet(o, _b)
    if (w === b.weapon) this.spend(b)
    if (hit && !arsenal.health.dead) {
      this.stats.hitsOnYou++
      arsenal.health.damage(DAMAGE[w] ?? 5, b.info.name)
      weapon.effects.impact(_b, _c.subVectors(o, _b).normalize(), null)
    }
  }

  /** Time to the next shot (bursts of 3 for the machinegun), × the level's pace */
  private nextShot(b: Bot, dist: number) {
    const w = this.gunFor(b, dist)
    if (w === 'mg') {
      b.burst++
      if (b.burst < 3) { b.fireT = 0.14; return }
      b.burst = 0
      b.fireT = (1.6 + Math.random() * 0.8) * this.P.fire
    } else b.fireT = (w === 'sn' ? 3.4 + Math.random() * 1.4 : w === 'pi' ? 0.9 + Math.random() * 0.6 : 2.4 + Math.random() * 1.2) * this.P.fire
  }

  /** A smart bot in knife reach stabs instead of shooting (you, or another bot); true when it did */
  private stab(b: Bot, dist: number, t: Bot | null) {
    if (!this.P.smart || dist > BOT_STAB.reach) return false
    b.fireT = BOT_STAB.every
    if (t) this.hurt(t, BOT_STAB.damage, 'kn', b)
    else if (!this.d.arsenal.health.dead) { this.stats.hitsOnYou++; this.d.arsenal.health.damage(BOT_STAB.damage, b.info.name) }
    return true
  }

  private snapshot(b: Bot): Snapshot {
    const sp = Math.hypot(b.vel.x, b.vel.z)
    const onMap = !!this.nav
    return {
      p: [b.pos.x, onMap ? b.pos.y : 0, b.pos.z],
      v: [b.vel.x, 0, b.vel.z],
      y: b.yaw,
      pt: b.pitch,
      a: onMap && !b.grounded && !b.trav ? 'jump' : sp > 0.6 ? 'walk' : 'idle',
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
    this.hud.setCorner(this.players(), SELF, true, { mode: this.mode })
    if (this.hud.scoreOpen) this.hud.renderScore(this.players(), [], SELF, { mode: this.mode })
  }

  /**
   * Tab held, offline: the scoreboard with him and the bots (also with no bots yet).
   * Online the multiplayer layer owns it.
   */
  showScore(on: boolean) {
    if (this.d.weapon.shotHook && this.d.weapon.shotHook !== this.hook) return
    if (on) {
      this.ensure()
      this.refresh()
      this.hud!.renderScore(this.players(), [], SELF, { mode: this.mode })
    }
    this.hud?.showScore(on)
  }

  private onKey(e: KeyboardEvent, down: boolean) {
    if (!this.hud || !this.bots.length || isChatActive()) return
    if (e.code !== 'Backquote' && e.code !== 'KeyP') return
    if (down && !e.repeat) this.hud.renderScore(this.players(), [], SELF, { mode: this.mode })
    this.hud.showScore(down)
  }

  // =====================================================================
  // On a map (src/maps): spawns, navigation graph, teams, pickups
  // =====================================================================

  /** Follow the loaded map: a new map means a new graph, teams and spawns for everyone */
  private syncMap() {
    const active = mapHooks.active
    if (active === this.mapRef) return
    this.mapRef = active
    this.nav = active ? navFor(active) : null
    this.mode = active ? mapMode(active.def) : 'ffa'
    this.me.team = this.mode === 'teams' ? 'a' : undefined
    mapHooks.localTeam = this.mode === 'teams' ? 'a' : null
    this.bots.forEach((b, i) => {
      b.info.team = this.mode === 'teams' ? (i % 2 === 0 ? 'b' : 'a') : undefined
      this.remotes?.restyle(b.info, lookFor(b.info.character, b.info.team))
      b.info.alive = true
      b.info.hp = 100
      this.spawnAt(b)
      this.remotes?.map.get(b.info.id)?.teleport([b.pos.x, this.nav ? b.pos.y : 0, b.pos.z], b.yaw)
    })
    this.refresh()
  }

  private spawnOnMap(b: Bot) {
    const m = this.mapRef!
    const own = this.mode === 'teams' ? m.spawns.filter((s) => s.team === b.info.team) : m.spawns
    const list = own.length ? own : m.spawns
    // the spawn farthest from you (a little random)
    const p = this.d.player.position
    let best = list[0]
    let bd = -1
    for (const s of list) {
      const dd = Math.hypot(s.p.x - p.x, s.p.z - p.z) + Math.random() * 6
      if (dd > bd) { bd = dd; best = s }
    }
    b.pos.copy(best.p)
    b.peakY = b.pos.y
    b.vel.set(0, 0, 0)
    b.yaw = Math.PI - best.yaw
    b.seenT = 0
    b.fireT = 1 + Math.random()
    b.fall.v = 0
    b.grounded = true
    b.path = null
    b.trav = null
    b.foe = null
    b.lastSeen = null
    b.stuckT = 0
    b.stuckN = 0
    b.stuckAt.copy(b.pos)
  }

  /** Everyone a bot may fight here */
  private foes(b: Bot) {
    const out: Foe[] = []
    if (!this.debug.peaceful) {
      if (!this.d.arsenal.health.dead && !(this.mode === 'teams' && b.info.team === 'a')) {
        this.meFoe.pos.copy(this.d.player.position)
        out.push(this.meFoe)
      }
      for (const o of this.bots) {
        if (o === b || !o.info.alive) continue
        if (this.mode === 'teams' && o.info.team === b.info.team) continue
        out.push({ bot: o, pos: o.pos })
      }
    }
    return out
  }

  private thinkMap(b: Bot, dt: number, now: number) {
    const nav = this.nav!
    if (!b.info.alive) {
      b.vel.set(0, 0, 0)
      if (now >= b.respawnAt) {
        b.info.alive = true
        b.info.hp = 100
        this.spawnAt(b)
        this.remotes?.map.get(b.info.id)?.teleport([b.pos.x, b.pos.y, b.pos.z], b.yaw)
      }
      return
    }
    // a ladder or a jump pad: on rails until it is over
    if (b.trav) { this.travel(b, dt); this.takePickups(b); return }

    // who it sees (a few times a second): the nearest foe with nothing solid in between
    b.losT -= dt
    if (b.losT <= 0) {
      b.losT = 0.2 + Math.random() * 0.05
      let best: Foe | null = null
      let bd = (b.weapon === 'sn' ? SEE * 2 : SEE) * this.P.see
      _a.copy(b.pos).y += 1.5
      for (const f of this.foes(b)) {
        const d = f.pos.distanceTo(b.pos)
        if (d >= bd) continue
        _c.copy(f.pos).y += 1.2
        if (!nav.los(_a, _c)) continue
        best = f
        bd = d
      }
      if (best) b.lastSeen = (b.lastSeen ?? new THREE.Vector3()).copy(best.pos)
      else if (b.foe?.bot && !b.foe.bot.info.alive) b.lastSeen = null
      b.foe = best
    }
    const foe = b.foe && (b.foe.bot ? b.foe.bot.info.alive : !this.d.arsenal.health.dead) ? b.foe : null
    if (foe === this.meFoe) this.meFoe.pos.copy(this.d.player.position)
    b.seenT = foe ? b.seenT + dt : Math.max(0, b.seenT - dt * 2)
    const fighting = !!foe && b.seenT > 0.3

    let vx = 0, vz = 0
    if (fighting) {
      // strafe round them at a distance (walls still stop it)
      _a.subVectors(foe!.pos, b.pos).setY(0)
      const dist = Math.max(_a.length(), 1e-3)
      b.strafeT -= dt
      if (b.strafeT <= 0) { b.strafe = Math.random() < 0.5 ? -1 : 1; b.strafeT = 1.2 + Math.random() * 1.8 }
      _a.divideScalar(dist)
      _b.set(_a.z * b.strafe, 0, -_a.x * b.strafe).multiplyScalar(0.8)
      const P = this.P
      const back = P.smart && b.info.hp < COVER_HP
      _b.addScaledVector(_a, back ? -1 : THREE.MathUtils.clamp((dist - P.keep) / 4, -1, 1))
      if (_b.lengthSq() > 1) _b.normalize()
      b.vel.lerp(_c.copy(_b).multiplyScalar(WALK * 0.8), Math.min(1, dt * 4))
      vx = b.vel.x; vz = b.vel.z
      if (P.track === Infinity) { b.yaw = b.aimYaw = Math.atan2(_a.x, _a.z); b.aimErr = 0 } else b.aimErr = this.track(b, Math.atan2(_a.x, _a.z), dt)
      b.pitch = Math.atan2(foe!.pos.y - b.pos.y + 0.2, dist)
      b.path = null
    } else {
      if (!b.path || b.pathI >= b.path.length) this.chooseGoal(b)
      const path = b.path
      if (path && b.pathI < path.length) {
        const prev = path[b.pathI - 1]
        const next = nav.nodes[path[b.pathI]]
        const e = prev !== undefined ? nav.edge(prev, path[b.pathI]) : null
        const pn = prev !== undefined ? nav.nodes[prev] : null
        // at the foot of a ladder / on a pad: go on rails
        if (e && pn && (e.kind === 'ladder' || e.kind === 'pad') && Math.hypot(b.pos.x - pn.x, b.pos.z - pn.z) < 0.7 && Math.abs(b.pos.y - pn.y) < 0.6) {
          this.startTravel(b, e, pn, next)
          b.pathI++
          return
        }
        _b.set(next.x - b.pos.x, 0, next.z - b.pos.z)
        const d = _b.length()
        if (d < 0.35 && Math.abs(next.y - b.pos.y) < 0.8) b.pathI++
        else {
          _b.divideScalar(Math.max(d, 1e-3))
          b.vel.lerp(_c.copy(_b).multiplyScalar(WALK), Math.min(1, dt * 6))
          vx = b.vel.x; vz = b.vel.z
        }
      } else b.vel.multiplyScalar(Math.exp(-dt * 6))
      if (b.vel.lengthSq() > 0.2) b.yaw = b.aimYaw = Math.atan2(b.vel.x, b.vel.z)
      b.pitch = 0
    }
    // a blast pushes them about
    if (b.knock.lengthSq() > 0.01) {
      vx += b.knock.x; vz += b.knock.z
      b.knock.multiplyScalar(Math.exp(-dt * 4))
    }
    b.grounded = nav.move(b.pos, vx, vz, b.fall, dt)
    this.fallCheck(b)
    this.takePickups(b)

    // stuck: no headway for a second → a new path; three times → back onto the graph
    if (!fighting && b.path) {
      b.stuckT += dt
      if (b.stuckT >= 1) {
        b.stuckT = 0
        if (b.pos.distanceTo(b.stuckAt) < 0.3) {
          b.stuckN++
          this.stats.repaths++
          b.path = null
          if (b.stuckN >= 3) {
            const k = nav.nearest(b.pos)
            if (k >= 0) { const n = nav.nodes[k]; b.pos.set(n.x, n.y, n.z); b.peakY = n.y }
            b.fall.v = 0
            b.stuckN = 0
            this.stats.unsticks++
            this.remotes?.map.get(b.info.id)?.teleport([b.pos.x, b.pos.y, b.pos.z], b.yaw)
          }
        } else b.stuckN = 0
        b.stuckAt.copy(b.pos)
      }
    } else { b.stuckT = 0; b.stuckAt.copy(b.pos) }

    // shooting: after a slow reaction, a shot every couple of seconds (bursts of 3 for the machinegun)
    if (!fighting || b.seenT < this.P.reaction) return
    b.fireT -= dt
    if (b.fireT > 0) return
    const dist = foe!.pos.distanceTo(b.pos)
    if (this.stab(b, dist, foe === this.meFoe ? null : foe!.bot)) return
    if (foe === this.meFoe) this.shoot(b, dist)
    else this.shootBot(b, foe!.bot!, dist)
    this.nextShot(b, dist)
  }

  /** Where to go: health when hurt, the machinegun now and then, else anywhere it can get back from */
  private chooseGoal(b: Bot) {
    const nav = this.nav!
    const from = nav.nearest(b.pos)
    if (from < 0) { b.path = null; return }
    const avail = this.d.arsenal.pickups.list.filter((p) => !p.off && p.away <= 0 && p.root.visible)
    const want = avail.filter((p) => (p.kind === 'health' && b.info.hp < 100) || (p.kind === 'weapon' && ((p.weapon === 'mg' && b.weapon === 'rail') || (p.weapon === 'sn' && (b.weapon === 'rail' || b.weapon === 'pi')))))
    const goals: number[] = []
    if (want.length && (b.info.hp < 60 || Math.random() < 0.35)) {
      want.sort((p, q) => p.pos.distanceToSquared(b.pos) - q.pos.distanceToSquared(b.pos))
      for (const p of want.slice(0, 2)) { const k = nav.nearestTo(p.pos.x, p.pos.y, p.pos.z, 1.2, 0.6, true); if (k >= 0) goals.push(k) }
    }
    for (let i = 0; i < 4; i++) goals.push(nav.randomGood())
    for (const g of goals) {
      if (g < 0 || g === from) continue
      const n = nav.nodes[g]
      if (Math.hypot(n.x - b.pos.x, n.z - b.pos.z) < 4 && goals.indexOf(g) >= goals.length - 4) continue
      const path = nav.path(from, g)
      if (path && path.length > 1) { b.path = path; b.pathI = 1; return }
    }
    b.path = null
  }

  private startTravel(b: Bot, e: { kind: string; pad?: number; t?: number }, from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }) {
    const a = new THREE.Vector3(from.x, from.y, from.z)
    const z = new THREE.Vector3(to.x, to.y, to.z)
    if (e.kind === 'pad' && e.pad !== undefined) {
      const pad = this.nav!.map.pads[e.pad]
      b.trav = { kind: 'pad', a: pad.pos.clone(), b: z, t: 0, T: e.t ?? 1, pad: e.pad }
      this.stats.pads++
    } else {
      b.trav = { kind: 'ladder', a, b: z, t: 0, T: Math.abs(z.y - a.y) / 2.6 + 0.5 }
      this.stats.ladders++
    }
    b.vel.set(0, 0, 0)
    b.fall.v = 0
  }

  private travel(b: Bot, dt: number) {
    const tr = b.trav!
    tr.t += dt
    const k = Math.min(1, tr.t / tr.T)
    if (tr.kind === 'pad') {
      const pad = this.nav!.map.pads[tr.pad!]
      const t = Math.min(tr.t, tr.T)
      b.pos.set(pad.pos.x + pad.vel.x * t, pad.pos.y + pad.vel.y * t - 10 * t * t, pad.pos.z + pad.vel.z * t)
      b.vel.set(pad.vel.x, 0, pad.vel.z)
      b.yaw = Math.atan2(pad.vel.x, pad.vel.z)
      b.grounded = false
    } else {
      // up: climb at the foot, then step over onto the top; down: the other way round
      const up = tr.b.y > tr.a.y
      const split = (Math.abs(tr.b.y - tr.a.y) / 2.6) / tr.T
      const lo = up ? tr.a : tr.b, hi = up ? tr.b : tr.a
      const kk = up ? k : 1 - k
      if (kk < split) b.pos.set(lo.x, lo.y + (hi.y - lo.y) * (kk / split), lo.z)
      else b.pos.set(lo.x + (hi.x - lo.x) * ((kk - split) / (1 - split)), hi.y, lo.z + (hi.z - lo.z) * ((kk - split) / (1 - split)))
      b.vel.set(0, 0, 0)
      b.grounded = true
    }
    if (tr.t >= tr.T) {
      b.pos.copy(tr.b)
      b.peakY = b.pos.y
      b.trav = null
      b.grounded = true
      b.stuckAt.copy(b.pos)
    }
  }

  /** A sniper bot spends a round; out of them it draws its pistol */
  private spend(b: Bot) {
    if (b.weapon !== 'sn') return
    b.snAmmo--
    if (b.snAmmo <= 0) b.weapon = 'pi'
  }

  /** A hard landing hurts a bot by the same rule as you (not in water; ladders and pads are travel) */
  private fallCheck(b: Bot) {
    if (!b.grounded) { b.peakY = Math.max(b.peakY, b.pos.y); return }
    const drop = b.peakY - b.pos.y
    b.peakY = b.pos.y
    if (drop <= 0 || b.trav) return
    const dmg = fallDamage(drop)
    if (dmg > 0 && !inMapWater(this.mapRef?.water, b.pos)) this.hurt(b, dmg, 'rail', b)
  }

  /** Walking over a pickup takes it when it helps (health when hurt, the machinegun, the sniper) */
  private takePickups(b: Bot) {
    for (const p of this.d.arsenal.pickups.list as Pickup[]) {
      if (p.off || p.away > 0 || !p.root.visible) continue
      if (Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z) > 1.1 || Math.abs(b.pos.y - p.pos.y) > 1.2) continue
      if (p.kind === 'health' && b.info.hp < 100) b.info.hp = Math.min(100, b.info.hp + p.amount)
      else if (p.kind === 'weapon' && p.weapon === 'mg' && b.weapon !== 'mg') b.weapon = 'mg'
      else if (p.kind === 'weapon' && p.weapon === 'sn' && (b.weapon === 'rail' || b.weapon === 'pi')) { b.weapon = 'sn'; b.snAmmo = BOT_SN_ROUNDS }
      else continue
      p.away = p.respawn
      p.root.visible = false
      this.stats.pickups++
    }
  }

  /** A bot shoots another bot (easy: same odds as at you) */
  private shootBot(b: Bot, t: Bot, dist: number) {
    const r = this.remotes?.map.get(b.info.id)
    if (!r) return
    const o = r.muzzle(_a)
    const speed = Math.hypot(t.vel.x, t.vel.z)
    const w = this.gunFor(b, dist)
    const chance = this.odds(b, w, dist, speed)
    const hit = Math.random() < chance
    _b.copy(t.pos).y += 1.1
    if (!hit) {
      _c.set(Math.random() - 0.5, Math.random() * 0.6 - 0.2, Math.random() - 0.5).normalize().multiplyScalar(1 + Math.random() * 1.6)
      _b.add(_c)
    }
    if (w === 'rail') this.remotes!.shot(b.info.id, o.toArray(), _b.toArray())
    else if (w === 'sn') this.d.arsenal.remoteSniper(o, _b)
    else this.d.arsenal.remoteBullet(o, _b)
    if (w === b.weapon) this.spend(b)
    if (hit) this.hurt(t, DAMAGE[w] ?? 5, w, b)
  }
}
