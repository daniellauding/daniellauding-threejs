/**
 * The arena's game rules, independent of PartyKit (party/server.ts is a thin
 * adapter) so they can run under a test, another host, or a dedicated server later.
 *
 * Authority: clients own their movement (sanity-clamped here); the server owns
 * hp, frags, deaths, respawns, the scoreboard and the top list.
 */
import {
  PROTOCOL_VERSION, MAX_HP, RAIL_DAMAGE, RESPAWN_MS, TIMEOUT_MS, TOP_LIST_SIZE,
  RAIL_RANGE, RAIL_COOLDOWN_MS, RAIL_MAG, RAIL_RELOAD_MS, NAME_MAX,
  PROTOCOL_FEATURES, MG_DAMAGE, MG_COOLDOWN_MS, MG_MAG, MG_RELOAD_MS, ROCKET_COOLDOWN_MS, GRENADE_COOLDOWN_MS,
  SPLASH, SELF_SPLASH, FEATURE_MAPS, FEATURE_VOTES, VOTE_MS, VOTE_COOLDOWN_MS,
  SN_DAMAGE, SN_HEAD_DAMAGE, SN_RANGE, SN_COOLDOWN_MS, SN_MAG, SN_RELOAD_MS, FALL_MAX, FALL_REPORT_GAP_MS,
  PI_DAMAGE, PI_RANGE, PI_COOLDOWN_MS, PI_MAG, PI_RELOAD_MS, KN_DAMAGE, KN_BACK_DAMAGE, KN_RANGE, KN_COOLDOWN_MS,
  FI_DAMAGE, FI_RANGE, FI_COOLDOWN_MS,
  parseClientMsg, cleanText,
  type ClientMsg, type ServerMsg, type Snapshot, type V3, type PlayerInfo, type TopEntry, type KillWeapon,
} from '../src/net/protocol.ts'
import { SERVER_MAPS, clampToMap, type ServerMap } from './maps.ts'

export interface ArenaIO {
  send(id: string, msg: ServerMsg): void
  broadcast(msg: ServerMsg, except?: string[]): void
  close(id: string): void
  loadTop(): Promise<TopEntry[]>
  saveTop(top: TopEntry[]): Promise<void>
}

/**
 * Map rotation (all optional; the default is the playground, no rotation, as before).
 * On Cloudflare these come from the Worker's vars (party/server.ts, configFromEnv).
 */
export interface ArenaConfig {
  /** map ids in turn (see party/maps.ts); one map: it never changes */
  rotation?: string[]
  /** a round lasts this long (ms, default 10 min) */
  roundMs?: number
  /** …or ends when a player (on team maps: a team) reaches this many frags (0: off) */
  roundFrags?: number
  /** the end-of-round scoreboard stays up this long before the next map (ms, default 10 s) */
  endMs?: number
  /** `/admin <secret>` makes a player an admin (unset: only the host has those powers) */
  adminSecret?: string
}

/** MAP_ROTATION="arena1,outpost", MAP_ROUND_S=600, MAP_ROUND_FRAGS=20, MAP_END_S=10 */
export function configFromEnv(env: Record<string, unknown>): ArenaConfig {
  const n = (k: string) => { const v = Number(env[k]); return env[k] !== undefined && env[k] !== '' && Number.isFinite(v) && v >= 0 ? v : undefined }
  const rot = typeof env.MAP_ROTATION === 'string' ? env.MAP_ROTATION.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : undefined
  const roundS = n('MAP_ROUND_S'), endS = n('MAP_END_S')
  return {
    rotation: rot,
    roundMs: roundS !== undefined ? roundS * 1000 : undefined,
    roundFrags: n('MAP_ROUND_FRAGS'),
    endMs: endS !== undefined ? endS * 1000 : undefined,
    adminSecret: typeof env.ARENA_ADMIN_SECRET === 'string' && env.ARENA_ADMIN_SECRET ? env.ARENA_ADMIN_SECRET : undefined,
  }
}

/** Fastest legit horizontal speed: sprint × skateboard (src/constants.ts, data/interactables.ts) */
const MAX_SPEED = 8 * 2.2 * 2.5
const MAX_PLAYERS = 24
/** Messages per second a client may send before we start dropping (snapshots are 15/s) */
const MSG_BUDGET = 60
const CHAT_GAP_MS = 600
/** How far the shot origin may be from where we last saw the shooter (lag + muzzle offset) */
const ORIGIN_SLACK = 4
/** How far from the shot line the target's body may be: its radius plus a little error */
const LINE_SLACK = 0.9
/**
 * The shooter saw the target ~100 ms (interpolation) + half a round trip ago:
 * a moving target may have gone this many seconds × its speed since then
 */
const LAG_S = 0.25

interface P {
  info: PlayerInfo
  snap: Snapshot | null
  snapAt: number
  lastSeen: number
  joined: boolean
  // rate limiting
  budget: number
  budgetAt: number
  lastChat: number
  // railgun plausibility
  lastShot: number
  ammo: number
  respawnAt: number
  deadPos: [number, number, number] | null
  /** when this connection started (identifies the session in the top list) */
  sessionAt: number
  // weapons 2
  lastMg: number
  mgAmmo: number
  lastProj: { rl: number; gr: number }
  /** rockets/grenades in flight: a boom must match one */
  pending: Array<{ w: 'rl' | 'gr'; o: number[]; at: number }>
  // sniper rifle and falls (features 4)
  lastSn: number
  snAmmo: number
  lastFall: number
  lastPi: number
  piAmmo: number
  lastKn: number
  lastFi: number
  /** the client's feature level (hello.f) */
  f: number
  /** after a map change: positions are not taken until the client is at its new spawn (it loads the map first) */
  hold: { until: number; at: number[] } | null
  /** when it joined (the host is the oldest player) */
  joinedAt: number
  /** gave the admin secret */
  admin: boolean
  lastVote: number
  lastAdminTry: number
}

interface Vote {
  id: number
  map: string
  by: string
  yes: Set<string>
  no: Set<string>
  ends: number
}

/** Compare secrets without stopping at the first different character */
function sameSecret(a: string, b: string) {
  let d = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return d === 0
}

const dist3 = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** Distance from point q to the segment o→e */
function distToSegment(q: number[], o: number[], e: number[]) {
  const dx = e[0] - o[0], dy = e[1] - o[1], dz = e[2] - o[2]
  const len2 = dx * dx + dy * dy + dz * dz || 1
  const t = Math.max(0, Math.min(1, ((q[0] - o[0]) * dx + (q[1] - o[1]) * dy + (q[2] - o[2]) * dz) / len2))
  return Math.hypot(o[0] + dx * t - q[0], o[1] + dy * t - q[1], o[2] + dz * t - q[2])
}

export class Arena {
  players = new Map<string, P>()
  top: TopEntry[] = []
  private io: ArenaIO
  private topLoaded = false
  private topDirty = false
  private lastScore = 0
  private lastTopSave = 0
  private spawnTurn = Math.floor(Math.random() * SERVER_MAPS.playground.spawns.length)
  /** The room's map (src/maps on the client): its spawns, bounds and mode (party/maps.ts) */
  map = 'playground'
  private cur: ServerMap = SERVER_MAPS.playground
  private rotation: string[]
  private baseRotation: string[]
  private roundMs: number
  private roundFrags: number
  private endMs: number
  private roundStart = 0
  private phase: 'play' | 'end' = 'play'
  private endAt = 0
  /** rotation running (a host/admin can turn it off and on) */
  private rotationOn: boolean
  private adminSecret: string | undefined
  /** the room's host: the oldest player (connection id) */
  host: string | null = null
  private vote: Vote | null = null
  private voteN = 0

  constructor(io: ArenaIO, config: ArenaConfig = {}) {
    this.io = io
    const rot = (config.rotation ?? []).filter((id) => SERVER_MAPS[id])
    this.rotation = rot.length ? rot : ['playground']
    this.roundMs = Math.max(5000, config.roundMs ?? 600000)
    this.roundFrags = config.roundFrags ?? 0
    this.endMs = Math.max(1000, config.endMs ?? 10000)
    this.baseRotation = this.rotation
    this.rotationOn = this.rotation.length > 1
    this.adminSecret = config.adminSecret
    this.setMap(this.rotation[0])
  }

  private setMap(id: string) {
    this.map = id
    this.cur = SERVER_MAPS[id] ?? SERVER_MAPS.playground
  }

  /** ms until the map rotates (undefined: it does not) */
  roundLeft(now: number): number | undefined {
    if (!this.rotating) return undefined
    if (this.phase === 'end') return 0
    return this.roundStart ? Math.max(0, this.roundMs - (now - this.roundStart)) : this.roundMs
  }

  get mode() {
    return this.cur.mode
  }

  async init() {
    if (this.topLoaded) return
    try { this.top = (await this.io.loadTop()) ?? [] } catch { this.top = [] }
    this.topLoaded = true
  }

  connect(id: string, now: number) {
    this.players.set(id, {
      info: { id, name: '', character: 'daniel', spectator: true, frags: 0, deaths: 0, ping: 0, hp: MAX_HP, alive: true },
      snap: null, snapAt: now, lastSeen: now, joined: false,
      budget: MSG_BUDGET, budgetAt: now, lastChat: 0,
      lastShot: 0, ammo: RAIL_MAG, respawnAt: 0, deadPos: null, sessionAt: now,
      lastMg: 0, mgAmmo: MG_MAG, lastProj: { rl: 0, gr: 0 }, pending: [], lastSn: 0, snAmmo: SN_MAG, lastFall: 0, lastPi: 0, piAmmo: PI_MAG, lastKn: 0, lastFi: 0, f: 0, hold: null,
      joinedAt: now, admin: false, lastVote: -Infinity, lastAdminTry: -Infinity,
    })
  }

  message(id: string, raw: string, now: number) {
    const p = this.players.get(id)
    if (!p) return
    p.lastSeen = now
    // token bucket: MSG_BUDGET per second, burst of the same size
    p.budget = Math.min(MSG_BUDGET, p.budget + ((now - p.budgetAt) / 1000) * MSG_BUDGET)
    p.budgetAt = now
    if (p.budget < 1) {
      if (p.budget < -MSG_BUDGET * 3) { this.io.send(id, { t: 'error', code: 'rate', msg: 'Too many messages' }); this.io.close(id) }
      p.budget -= 1
      return
    }
    p.budget -= 1
    const msg = parseClientMsg(raw)
    if (!msg) return
    if (msg.t !== 'hello' && !p.joined) return
    this.handle(p, msg, now)
  }

  private handle(p: P, msg: ClientMsg, now: number) {
    const id = p.info.id
    switch (msg.t) {
      case 'hello': {
        if (p.joined) return
        if (msg.v !== PROTOCOL_VERSION) {
          this.io.send(id, { t: 'error', code: 'version', msg: `Server speaks protocol ${PROTOCOL_VERSION}, reload the page` })
          this.io.close(id)
          return
        }
        if (this.joinedCount() >= MAX_PLAYERS) {
          this.io.send(id, { t: 'error', code: 'full', msg: 'The arena is full' })
          this.io.close(id)
          return
        }
        p.info.name = this.uniqueName(msg.name || 'Player', id)
        p.info.character = /^[a-z0-9-]{1,32}$/.test(msg.character) ? msg.character : 'daniel'
        p.info.spectator = msg.spectator
        p.f = msg.f ?? 0
        p.joined = true
        p.joinedAt = now
        // the first one into an empty room hosts it
        if (!this.host || !this.players.get(this.host)?.joined) this.setHost(id)
        if (this.cur.mode === 'teams' && !p.info.spectator) p.info.team = this.smallerTeam(p)
        const [spawn, yaw] = this.pickSpawn(p)
        if (!p.info.spectator) {
          p.snap = { p: [...spawn], v: [0, 0, 0], y: yaw, pt: 0, a: 'idle', w: 0, m: '' }
          p.snapAt = now
          // it loads the map before it walks: its first snapshots may still be from where it was
          if (this.map !== 'playground' && p.f >= FEATURE_MAPS) p.hold = { until: now + 8000, at: [...spawn] }
        }
        if (!this.roundStart && this.rotating) this.roundStart = now
        this.io.send(id, {
          t: 'welcome', v: PROTOCOL_VERSION, id, self: { ...p.info }, spawn, yaw,
          players: this.list().filter((x) => x.id !== id), top: this.top, f: PROTOCOL_FEATURES, map: this.map,
          ...(p.f >= FEATURE_MAPS ? { mode: this.cur.mode, left: this.roundLeft(now) } : {}),
        })
        this.io.broadcast({ t: 'join', player: p.info }, [id])
        this.io.broadcast({ t: 'sys', text: `${p.info.name} ${p.info.spectator ? 'is watching' : 'entered the arena'}` })
        if (p.f >= FEATURE_VOTES) {
          this.io.send(id, this.roomMsg(now))
          if (this.vote) this.io.send(id, this.voteMsg('start', now, p))
        }
        return
      }
      case 'mapreq': {
        const target = SERVER_MAPS[msg.map]
        if (!target) { this.io.send(id, { t: 'sys', text: `No map "${msg.map}". Maps: ${Object.keys(SERVER_MAPS).join(', ')}` }); return }
        if (msg.map === this.map) { this.io.send(id, { t: 'sys', text: `The room is on ${target.name} already` }); return }
        // the host or an admin, or the only player: at once; else a vote
        if (this.isAdmin(p)) { this.switchTo(msg.map, now, `${p.info.name} switched the map to ${target.name}`); return }
        if (this.humans() <= 1) { this.switchTo(msg.map, now, `${p.info.name} switched the map to ${target.name}`); return }
        this.startVote(p, msg.map, now)
        return
      }
      case 'vote': {
        const v = this.vote
        if (!v || p.info.spectator) return
        v.yes.delete(id); v.no.delete(id)
        ;(msg.yes ? v.yes : v.no).add(id)
        if (v.yes.size + v.no.size >= this.humans()) this.endVote(now)
        else this.sendVote('update', now)
        return
      }
      case 'admin': {
        if (!this.adminSecret) { this.io.send(id, { t: 'sys', text: 'This server has no admin secret (the host has the admin powers)' }); return }
        if (now - p.lastAdminTry < 3000) return
        p.lastAdminTry = now
        if (!sameSecret(msg.secret, this.adminSecret)) { this.io.send(id, { t: 'sys', text: 'Wrong admin secret' }); return }
        p.admin = true
        p.info.admin = true
        this.io.send(id, { t: 'sys', text: 'You are an admin: /map <id> switches at once, /kick <name>, /rotation on|off' })
        this.sendRoom(now)
        return
      }
      case 'kick': {
        if (!this.isAdmin(p)) { this.io.send(id, { t: 'sys', text: 'Only the host or an admin can kick' }); return }
        const t = [...this.players.values()].find((q) => q.joined && q.info.name.toLowerCase() === msg.name.toLowerCase())
        if (!t) { this.io.send(id, { t: 'sys', text: `Nobody called ${msg.name}` }); return }
        if (t === p) { this.io.send(id, { t: 'sys', text: 'You cannot kick yourself' }); return }
        this.io.send(t.info.id, { t: 'error', code: 'kicked', msg: `${p.info.name} kicked you from the arena` })
        this.io.broadcast({ t: 'sys', text: `${p.info.name} kicked ${t.info.name}` }, [t.info.id])
        this.close(t.info.id, 'kicked')
        this.io.close(t.info.id)
        return
      }
      case 'rotation': {
        if (!this.isAdmin(p)) { this.io.send(id, { t: 'sys', text: 'Only the host or an admin can change the rotation' }); return }
        if (msg.on && this.rotation.length < 2) {
          // no rotation configured: every map, from this one on
          const all = Object.keys(SERVER_MAPS).filter((m) => m !== 'playground')
          this.rotation = all.includes(this.map) ? all : [this.map, ...all]
        }
        this.rotationOn = msg.on && this.rotation.length > 1
        this.roundStart = this.rotationOn ? now : 0
        if (this.phase === 'end' && !this.rotationOn) this.phase = 'play'
        this.io.broadcast({ t: 'sys', text: `${p.info.name} turned map rotation ${this.rotationOn ? 'on' : 'off'}` })
        this.sendRoom(now)
        return
      }
      case 's': {
        if (p.info.spectator) return
        const s = msg.s
        if (p.hold) {
          // still on its way to the new map's spawn (loading it): keep the spawn
          if (now < p.hold.until && dist3(s.p, p.hold.at) > 3) return
          p.hold = null
        }
        if (!p.info.alive && p.deadPos) s.p = [...p.deadPos] // dead bodies stay put
        // clamp to the world (the playground's circle, or the map's box and its underground)
        clampToMap(this.cur, s.p)
        // clamp speed: no further than the fastest legit move since the last snapshot
        if (p.snap) {
          const dt = Math.max(0.05, (now - p.snapAt) / 1000)
          const maxStep = MAX_SPEED * dt + 1.5
          const dx = s.p[0] - p.snap.p[0], dz = s.p[2] - p.snap.p[2]
          const step = Math.hypot(dx, dz)
          if (step > maxStep) {
            s.p[0] = p.snap.p[0] + (dx / step) * maxStep
            s.p[2] = p.snap.p[2] + (dz / step) * maxStep
          }
        }
        const hv = Math.hypot(s.v[0], s.v[2])
        if (hv > MAX_SPEED) { s.v[0] *= MAX_SPEED / hv; s.v[2] *= MAX_SPEED / hv }
        p.snap = s
        p.snapAt = now
        return
      }
      case 'shot': {
        if (p.info.spectator || !p.info.alive || !p.snap) return
        // fire rate and magazine (a reload pause refills it)
        const gap = now - p.lastShot
        if (gap < RAIL_COOLDOWN_MS * 0.8) return
        if (gap >= RAIL_RELOAD_MS * 0.9) p.ammo = RAIL_MAG
        if (p.ammo <= 0) return
        p.ammo--
        p.lastShot = now
        // the beam must start near the shooter and be at most the rail's range
        if (dist3(msg.o, p.snap.p) > ORIGIN_SLACK) return
        const len = dist3(msg.o, msg.e)
        if (len > RAIL_RANGE + 2) {
          const k = RAIL_RANGE / len
          msg.e = [msg.o[0] + (msg.e[0] - msg.o[0]) * k, msg.o[1] + (msg.e[1] - msg.o[1]) * k, msg.o[2] + (msg.e[2] - msg.o[2]) * k]
        }
        this.io.broadcast({ t: 'shot', id, o: msg.o, e: msg.e }, [id])
        if (msg.hit) this.tryHit(p, msg.hit, msg.o, msg.e, now)
        return
      }
      case 'fire': {
        if (msg.w === 'sn') { this.sniper(p, id, msg, now); return }
        if (msg.w === 'pi') { this.pistol(p, id, msg, now); return }
        if (msg.w === 'kn') { this.knife(p, id, msg, now); return }
        if (msg.w === 'fi') { this.knife(p, id, msg, now, 'fi'); return }
        // machinegun bullet: same checks as the railgun, its own rate and magazine
        if (p.info.spectator || !p.info.alive || !p.snap) return
        const gap = now - p.lastMg
        if (gap < MG_COOLDOWN_MS * 0.7) return
        if (gap >= MG_RELOAD_MS * 0.9) p.mgAmmo = MG_MAG
        if (p.mgAmmo <= 0) return
        p.mgAmmo--
        p.lastMg = now
        if (dist3(msg.o, p.snap.p) > ORIGIN_SLACK) return
        const len = dist3(msg.o, msg.e)
        if (len > RAIL_RANGE + 2) {
          const k = RAIL_RANGE / len
          msg.e = [msg.o[0] + (msg.e[0] - msg.o[0]) * k, msg.o[1] + (msg.e[1] - msg.o[1]) * k, msg.o[2] + (msg.e[2] - msg.o[2]) * k]
        }
        this.io.broadcast({ t: 'fire', id, w: 'mg', o: msg.o, e: msg.e }, [id])
        if (msg.hit) this.tryHit(p, msg.hit, msg.o, msg.e, now, MG_DAMAGE, 'mg')
        return
      }
      case 'proj': {
        if (p.info.spectator || !p.info.alive || !p.snap) return
        if (now - p.lastProj[msg.w] < (msg.w === 'rl' ? ROCKET_COOLDOWN_MS : GRENADE_COOLDOWN_MS) * 0.8) return
        if (dist3(msg.o, p.snap.p) > ORIGIN_SLACK) return
        p.lastProj[msg.w] = now
        p.pending.push({ w: msg.w, o: msg.o, at: now })
        if (p.pending.length > 8) p.pending.shift()
        this.io.broadcast({ t: 'proj', id, w: msg.w, o: msg.o, v: msg.v }, [id])
        return
      }
      case 'boom': {
        // it must be one of the shooter's projectiles, recent, and within its reach
        const s = SPLASH[msg.w]
        const i = p.pending.findIndex((q) => q.w === msg.w && now - q.at < 6000 && dist3(q.o, msg.p) <= s.reach)
        if (i < 0) return
        p.pending.splice(i, 1)
        this.io.broadcast({ t: 'boom', id, w: msg.w, p: msg.p }, [id])
        for (const t of [...this.players.values()]) {
          if (!t.joined || t.info.spectator || !t.info.alive || !t.snap) continue
          const d = dist3([t.snap.p[0], t.snap.p[1] + 0.9, t.snap.p[2]], msg.p)
          if (d >= s.radius) continue
          const dmg = Math.round(s.damage * (1 - d / s.radius) * (t === p ? SELF_SPLASH : 1))
          if (dmg > 0) this.damage(t, dmg, p, msg.w, now)
        }
        return
      }
      case 'fall': {
        // a landing that hurt (features 4): the client measures it, we cap it and rate-limit it;
        // dying from it is a death without a frag (like your own splash)
        if (p.info.spectator || !p.info.alive || !p.snap || p.hold) return
        if (now - p.lastFall < FALL_REPORT_GAP_MS) return
        p.lastFall = now
        const hp = Math.min(FALL_MAX, Math.max(0, Math.round(msg.hp)))
        if (hp > 0) this.damage(p, hp, p, 'fall', now)
        return
      }
      case 'chat': {
        if (now - p.lastChat < CHAT_GAP_MS) return
        p.lastChat = now
        this.io.broadcast({ t: 'chat', id, name: p.info.name, text: msg.text })
        return
      }
      case 'ping': {
        if (msg.rtt !== undefined) p.info.ping = Math.round(msg.rtt)
        this.io.send(id, { t: 'pong', c: msg.c })
        return
      }
    }
  }

  /**
   * Sniper round (features 4): the railgun's checks with its own bolt rate, magazine and range.
   * A head hit counts when the line passes the head closer than the shins and within a tight slack.
   */
  private sniper(p: P, id: string, msg: { o: V3; e: V3; hit?: string; head?: boolean }, now: number) {
    if (p.info.spectator || !p.info.alive || !p.snap) return
    const gap = now - p.lastSn
    if (gap < SN_COOLDOWN_MS * 0.8) return
    if (gap >= SN_RELOAD_MS * 0.9) p.snAmmo = SN_MAG
    if (p.snAmmo <= 0) return
    p.snAmmo--
    p.lastSn = now
    if (dist3(msg.o, p.snap.p) > ORIGIN_SLACK) return
    const len = dist3(msg.o, msg.e)
    if (len > SN_RANGE + 2) {
      const k = SN_RANGE / len
      msg.e = [msg.o[0] + (msg.e[0] - msg.o[0]) * k, msg.o[1] + (msg.e[1] - msg.o[1]) * k, msg.o[2] + (msg.e[2] - msg.o[2]) * k]
    }
    this.io.broadcast({ t: 'fire', id, w: 'sn', o: msg.o, e: msg.e }, [id])
    if (!msg.hit) return
    const t = this.players.get(msg.hit)
    let dmg = SN_DAMAGE
    if (msg.head && t?.snap) {
      const f = t.snap.p
      const headH = t.snap.a === 'prone' ? 0.35 : t.snap.a.startsWith('crouch') ? 1.0 : 1.6
      const head = distToSegment([f[0], f[1] + headH, f[2]], msg.o, msg.e)
      const shin = distToSegment([f[0], f[1] + 0.4, f[2]], msg.o, msg.e)
      const slack = Math.min(0.45 + Math.hypot(t.snap.v[0], t.snap.v[2]) * LAG_S, 2)
      if (head <= slack && head <= shin) dmg = SN_HEAD_DAMAGE
    }
    this.tryHit(p, msg.hit, msg.o, msg.e, now, dmg, 'sn', SN_RANGE)
  }

  /** Pistol (features 4): the railgun's checks with its own rate, magazine, range and damage */
  private pistol(p: P, id: string, msg: { o: V3; e: V3; hit?: string }, now: number) {
    if (p.info.spectator || !p.info.alive || !p.snap) return
    const gap = now - p.lastPi
    if (gap < PI_COOLDOWN_MS * 0.7) return
    if (gap >= PI_RELOAD_MS * 0.9) p.piAmmo = PI_MAG
    if (p.piAmmo <= 0) return
    p.piAmmo--
    p.lastPi = now
    if (dist3(msg.o, p.snap.p) > ORIGIN_SLACK) return
    const len = dist3(msg.o, msg.e)
    if (len > PI_RANGE + 2) {
      const k = PI_RANGE / len
      msg.e = [msg.o[0] + (msg.e[0] - msg.o[0]) * k, msg.o[1] + (msg.e[1] - msg.o[1]) * k, msg.o[2] + (msg.e[2] - msg.o[2]) * k]
    }
    this.io.broadcast({ t: 'fire', id, w: 'pi', o: msg.o, e: msg.e }, [id])
    if (msg.hit) this.tryHit(p, msg.hit, msg.o, msg.e, now, PI_DAMAGE, 'pi', PI_RANGE)
  }

  /**
   * Knife and fists (features 4): the two must stand within reach (plus what lag can move
   * them); for the knife "from behind" holds when the victim faces away from the attacker
   * (its body yaw). Fists hit the same way, shorter and softer, never from behind.
   */
  private knife(p: P, id: string, msg: { o: V3; e: V3; hit?: string; back?: boolean }, now: number, w: 'kn' | 'fi' = 'kn') {
    if (p.info.spectator || !p.info.alive || !p.snap) return
    const fists = w === 'fi'
    if (fists ? now - p.lastFi < FI_COOLDOWN_MS * 0.8 : now - p.lastKn < KN_COOLDOWN_MS * 0.8) return
    if (fists) p.lastFi = now
    else p.lastKn = now
    this.io.broadcast({ t: 'fire', id, w, o: msg.o, e: msg.e }, [id])
    const t = msg.hit ? this.players.get(msg.hit) : undefined
    if (!t || t === p || !t.joined || t.info.spectator || !t.info.alive || !t.snap) return
    const a = p.snap.p, b = t.snap.p
    const dx = b[0] - a[0], dz = b[2] - a[2]
    const flat = Math.hypot(dx, dz)
    const slack = (Math.hypot(t.snap.v[0], t.snap.v[2]) + Math.hypot(p.snap.v[0], p.snap.v[2])) * LAG_S
    if (flat > (fists ? FI_RANGE : KN_RANGE) + 1.2 + Math.min(slack, 3) || Math.abs(b[1] - a[1]) > 2) return
    let dmg = fists ? FI_DAMAGE : KN_DAMAGE
    if (!fists && msg.back && flat > 0.01) {
      const facing = Math.sin(t.snap.y) * (dx / flat) + Math.cos(t.snap.y) * (dz / flat)
      if (facing > 0.2) dmg = KN_BACK_DAMAGE
    }
    this.damage(t, dmg, p, w, now)
  }

  private tryHit(shooter: P, targetId: string, o: number[], e: number[], now: number, damage = RAIL_DAMAGE, weapon: KillWeapon = 'rail', range = RAIL_RANGE) {
    const t = this.players.get(targetId)
    if (!t || t === shooter || !t.joined || t.info.spectator || !t.info.alive || !t.snap) return
    // some part of the target's body (shins, chest, head) must be near the shot line
    const feet = t.snap.p
    let miss = Infinity
    for (const h of [0.4, 1.1, 1.6]) miss = Math.min(miss, distToSegment([feet[0], feet[1] + h, feet[2]], o, e))
    const slack = Math.min(LINE_SLACK + Math.hypot(t.snap.v[0], t.snap.v[2]) * LAG_S, 4.5)
    if (miss > slack) return
    if (dist3(o, feet) > range + 2) return
    this.damage(t, damage, shooter, weapon, now)
  }

  /** hp down, and a frag at 0 (your own splash: a death, no frag) */
  private damage(t: P, amount: number, shooter: P, weapon: KillWeapon, now: number) {
    if (!t.snap) return
    // between rounds nobody gets hurt; on team maps nobody hurts their own team (their own splash does)
    if (this.phase === 'end') return
    if (t !== shooter && t.info.team && t.info.team === shooter.info.team) return
    t.info.hp = Math.max(0, t.info.hp - amount)
    this.io.broadcast({ t: 'hp', id: t.info.id, hp: t.info.hp, by: shooter.info.id })
    if (t.info.hp > 0) return
    t.info.alive = false
    t.info.deaths++
    t.deadPos = [...t.snap.p]
    t.respawnAt = now + RESPAWN_MS
    if (t !== shooter) shooter.info.frags++
    this.topDirty = true
    this.io.broadcast({ t: 'kill', killer: shooter.info.id, victim: t.info.id, weapon })
    this.lastScore = 0 // push the scoreboard on the next tick
    if (this.roundFrags > 0 && this.rotating && this.fragLeader() >= this.roundFrags) this.endRound(now)
  }

  close(id: string, reason: 'left' | 'timeout' | 'kicked' = 'left') {
    const p = this.players.get(id)
    if (!p) return
    this.players.delete(id)
    if (!p.joined) return
    // nobody left: the next one in starts a fresh round on this map
    // nobody left: the room goes back to its first map and its rotation setting (a vote or a host's
    // switch lasts while people play); the next one in starts a fresh round
    if (this.joinedCount() === 0) {
      this.roundStart = 0; this.phase = 'play'; this.vote = null
      this.rotation = this.baseRotation
      this.rotationOn = this.rotation.length > 1
      this.setMap(this.rotation[0])
    }
    // the host left: the oldest player hosts now
    if (this.host === id) {
      let next: P | null = null
      for (const q of this.players.values()) if (q.joined && (!next || q.joinedAt < next.joinedAt)) next = q
      this.host = null
      if (next) {
        this.setHost(next.info.id)
        this.io.broadcast({ t: 'sys', text: `${next.info.name} hosts the room now` })
      }
      this.sendRoom(Date.now())
    }
    if (this.vote) {
      this.vote.yes.delete(id); this.vote.no.delete(id)
      if (this.humans() > 0 && this.vote.yes.size + this.vote.no.size >= this.humans()) this.endVote(Date.now())
    }
    this.recordSession(p)
    this.io.broadcast({ t: 'leave', id, reason })
    this.io.broadcast({ t: 'sys', text: `${p.info.name} ${reason === 'timeout' ? 'timed out' : 'left'}` })
  }

  /** Called ~SNAPSHOT_HZ times a second */
  tick(now: number) {
    // timeouts
    for (const [id, p] of this.players) {
      if (now - p.lastSeen > TIMEOUT_MS) {
        this.close(id, 'timeout')
        this.io.close(id)
      }
    }
    // respawns
    for (const p of this.players.values()) {
      if (!p.info.alive && p.respawnAt && now >= p.respawnAt) {
        const [spawn, yaw] = this.pickSpawn(p)
        p.info.alive = true
        p.info.hp = MAX_HP
        p.respawnAt = 0
        p.deadPos = null
        p.ammo = RAIL_MAG
        p.mgAmmo = MG_MAG
        p.pending.length = 0
        if (p.snap) { p.snap.p = [...spawn]; p.snap.v = [0, 0, 0]; p.snap.y = yaw; p.snap.a = 'idle' }
        p.snapAt = now
        this.io.broadcast({ t: 'respawn', id: p.info.id, p: spawn, yaw })
      }
    }
    // map rotation: the round ends (scoreboard), then the next map
    if (this.vote && now >= this.vote.ends) this.endVote(now)
    if (this.rotating && this.joinedCount() > 0) {
      if (!this.roundStart) this.roundStart = now
      if (this.phase === 'play' && now - this.roundStart >= this.roundMs) this.endRound(now)
      else if (this.phase === 'end' && now >= this.endAt) this.nextMap(now)
    }
    // batched state
    const list: Array<[string, Snapshot]> = []
    for (const p of this.players.values()) if (p.joined && !p.info.spectator && p.snap) list.push([p.info.id, p.snap])
    if (list.length) this.io.broadcast({ t: 'state', time: now, list })
    // scoreboard once a second (or right after a frag)
    if (now - this.lastScore > 1000) {
      this.lastScore = now
      this.io.broadcast({
        t: 'score',
        players: this.list().map(({ id, frags, deaths, ping, team }) => (team ? { id, frags, deaths, ping, team } : { id, frags, deaths, ping })),
        top: this.top,
      })
    }
    // persist the top list at most every 30 s
    if (this.topDirty && now - this.lastTopSave > 30000) {
      this.lastTopSave = now
      this.topDirty = false
      for (const p of this.players.values()) if (p.joined) this.mergeTop(p)
      void this.io.saveTop(this.top).catch(() => {})
    }
  }

  joinedCount() {
    let n = 0
    for (const p of this.players.values()) if (p.joined) n++
    return n
  }

  private list(): PlayerInfo[] {
    const out: PlayerInfo[] = []
    for (const p of this.players.values()) if (p.joined) out.push({ ...p.info })
    return out
  }

  private pickSpawn(who?: P): [[number, number, number], number] {
    // the spawn point farthest from everyone alive (ties: take turns); on team maps
    // one of the player's team's spawns, farthest from the other team
    const team = this.cur.mode === 'teams' ? who?.info.team : undefined
    const all = this.cur.spawns
    const own = team ? all.filter((s) => s.team === team) : all
    const list = own.length ? own : all
    let best = this.spawnTurn = (this.spawnTurn + 1) % list.length
    let bestD = -1
    for (let k = 0; k < list.length; k++) {
      const i = (this.spawnTurn + k) % list.length
      let d = Infinity
      for (const p of this.players.values()) {
        if (!p.snap || !p.info.alive || p.info.spectator) continue
        if (team && p.info.team === team) continue
        d = Math.min(d, dist3(list[i].p, p.snap.p))
      }
      if (d > bestD + 0.5) { bestD = d; best = i }
    }
    // the playground's face the middle of the arena; a map's face where the map says
    const s = list[best]
    return [[s.p[0], s.p[1], s.p[2]], s.yaw]
  }

  // ---------- teams and map rotation ----------

  /** The team with fewer players (ties: fewer frags, then a) */
  private smallerTeam(except?: P): 'a' | 'b' {
    const n = { a: 0, b: 0 }, f = { a: 0, b: 0 }
    for (const q of this.players.values()) {
      if (q === except || !q.joined || q.info.spectator || !q.info.team) continue
      n[q.info.team]++
      f[q.info.team] += q.info.frags
    }
    if (n.a !== n.b) return n.a < n.b ? 'a' : 'b'
    return f.b < f.a ? 'b' : 'a'
  }

  private teamScore() {
    const s = { a: 0, b: 0 }
    for (const q of this.players.values()) if (q.joined && q.info.team) s[q.info.team] += q.info.frags
    return s
  }

  /** Most frags of a player (ffa) or a team */
  private fragLeader() {
    if (this.cur.mode === 'teams') { const s = this.teamScore(); return Math.max(s.a, s.b) }
    let m = 0
    for (const q of this.players.values()) if (q.joined) m = Math.max(m, q.info.frags)
    return m
  }

  private nextId() {
    const i = this.rotation.indexOf(this.map)
    return this.rotation[(i + 1) % this.rotation.length]
  }

  /** Send to clients that know maps (features ≥ 2); older ones get a line of text */
  private toMapClients(msg: ServerMsg, text: string) {
    for (const q of this.players.values()) {
      if (!q.joined) continue
      if (q.f >= FEATURE_MAPS) this.io.send(q.info.id, msg)
      else this.io.send(q.info.id, { t: 'sys', text })
    }
  }

  private get rotating() {
    return this.rotationOn && this.rotation.length > 1
  }

  // ---------- host, admins, votes (features ≥ 3) ----------

  private isAdmin(p: P) {
    return p.info.id === this.host || p.admin
  }

  /** Players (not spectators) in the room */
  private humans() {
    let n = 0
    for (const q of this.players.values()) if (q.joined && !q.info.spectator) n++
    return n
  }

  private setHost(id: string) {
    for (const q of this.players.values()) if (q.info.host) delete q.info.host
    this.host = id
    const p = this.players.get(id)
    if (p) p.info.host = true
  }

  private roomMsg(now: number): ServerMsg {
    const admins = [...this.players.values()].filter((q) => q.joined && q.admin).map((q) => q.info.id)
    return { t: 'room', host: this.host, admins, rotation: this.rotating, left: this.roundLeft(now) }
  }

  private sendRoom(now: number) {
    const msg = this.roomMsg(now)
    for (const q of this.players.values()) if (q.joined && q.f >= FEATURE_VOTES) this.io.send(q.info.id, msg)
  }

  private voteMsg(phase: 'start' | 'update' | 'end', now: number, to: P, pass?: boolean): ServerMsg {
    const v = this.vote!
    const mine = v.yes.has(to.info.id) ? true : v.no.has(to.info.id) ? false : undefined
    return {
      t: 'vote', phase, id: v.id, by: v.by, map: v.map, ms: Math.max(0, v.ends - now), yes: v.yes.size, no: v.no.size,
      voters: this.humans(), ...(mine !== undefined ? { mine } : {}), ...(pass !== undefined ? { pass } : {}),
    }
  }

  private sendVote(phase: 'start' | 'update' | 'end', now: number, pass?: boolean, text?: string) {
    for (const q of this.players.values()) {
      if (!q.joined) continue
      if (q.f >= FEATURE_VOTES) this.io.send(q.info.id, this.voteMsg(phase, now, q, pass))
      else if (text) this.io.send(q.info.id, { t: 'sys', text })
    }
  }

  private startVote(p: P, map: string, now: number) {
    const name = SERVER_MAPS[map].name
    if (this.vote) { this.io.send(p.info.id, { t: 'sys', text: `A vote for ${SERVER_MAPS[this.vote.map].name} is on already` }); return }
    if (p.info.spectator) { this.io.send(p.info.id, { t: 'sys', text: 'Spectators cannot start a vote' }); return }
    const wait = VOTE_COOLDOWN_MS - (now - p.lastVote)
    if (wait > 0) { this.io.send(p.info.id, { t: 'sys', text: `You can start another vote in ${Math.ceil(wait / 1000)} s` }); return }
    p.lastVote = now
    this.vote = { id: ++this.voteN, map, by: p.info.id, yes: new Set([p.info.id]), no: new Set(), ends: now + VOTE_MS }
    this.sendVote('start', now, undefined, `${p.info.name} wants ${name} (vote on a newer page)`)
  }

  private endVote(now: number) {
    const v = this.vote
    if (!v) return
    // simple majority of those who voted (the caller counts as yes; abstaining does not count)
    const pass = v.yes.size > v.no.size
    const name = SERVER_MAPS[v.map].name
    const text = `Vote ${pass ? 'passed' : 'failed'}: ${name} (${v.yes.size} yes, ${v.no.size} no)`
    this.sendVote('end', now, pass, text)
    this.vote = null
    if (pass) this.switchTo(v.map, now, null)
  }

  /** Straight to a map (vote, host, admin, or a lone player): as a rotation would, without the scoreboard */
  private switchTo(id: string, now: number, text: string | null) {
    if (this.vote) { this.sendVote('end', now, false); this.vote = null }
    if (text) this.io.broadcast({ t: 'sys', text })
    this.nextMap(now, id)
  }

  /** Admin/QA: end this round now (the scoreboard, then the next map) */
  skipRound(now: number) {
    if (this.rotating) this.endRound(now)
  }

  private endRound(now: number) {
    if (this.phase === 'end') return
    this.phase = 'end'
    this.endAt = now + this.endMs
    const next = this.nextId()
    const score = this.cur.mode === 'teams' ? this.teamScore() : undefined
    this.lastScore = 0
    this.toMapClients(
      { t: 'round', phase: 'end', ms: this.endMs, next, mode: this.cur.mode, ...(score ? { score } : {}) },
      `Round over. Next map: ${SERVER_MAPS[next]?.name ?? next}`,
    )
  }

  private nextMap(now: number, id = this.nextId()) {
    // record the round in the top list, then everyone starts the new map at 0
    const playing = [...this.players.values()].filter((q) => q.joined && !q.info.spectator)
    for (const q of playing) this.mergeTop(q)
    if (playing.length) this.topDirty = true
    this.setMap(id)
    this.phase = 'play'
    this.roundStart = now
    // teams: best first, handed out a b b a a b … so both sides get strong and weak players
    const order = [...playing].sort((x, y) => y.info.frags - x.info.frags || x.info.deaths - y.info.deaths)
    order.forEach((q, i) => {
      if (this.cur.mode === 'teams') q.info.team = (i % 4 === 0 || i % 4 === 3) ? 'a' : 'b'
      else delete q.info.team
    })
    for (const q of playing) {
      q.info.frags = 0
      q.info.deaths = 0
      q.sessionAt = now // a new entry in the top list for this round
    }
    const teams = this.cur.mode === 'teams' ? playing.map((q) => [q.info.id, q.info.team!] as [string, 'a' | 'b']) : undefined
    this.toMapClients({ t: 'map', map: id, mode: this.cur.mode, ...(teams ? { teams } : {}), left: this.roundLeft(now) }, `The arena moved to ${this.cur.name}`)
    this.sendRoom(now)
    // everyone to a spawn on the new map, one by one so they spread out
    for (const q of playing) q.snap = null
    for (const q of playing) {
      const [spawn, yaw] = this.pickSpawn(q)
      q.info.alive = true
      q.info.hp = MAX_HP
      q.respawnAt = 0
      q.deadPos = null
      q.ammo = RAIL_MAG
      q.mgAmmo = MG_MAG
      q.pending.length = 0
      q.snap = { p: [...spawn], v: [0, 0, 0], y: yaw, pt: 0, a: 'idle', w: 0, m: '' }
      q.snapAt = now
      if (q.f >= FEATURE_MAPS) q.hold = { until: now + 8000, at: [...spawn] }
      this.io.broadcast({ t: 'respawn', id: q.info.id, p: spawn, yaw })
    }
    this.lastScore = 0
  }

  private uniqueName(want: string, id: string) {
    const base = cleanText(want, NAME_MAX) || 'Player'
    const taken = new Set<string>()
    for (const p of this.players.values()) if (p.joined && p.info.id !== id) taken.add(p.info.name.toLowerCase())
    if (!taken.has(base.toLowerCase())) return base
    for (let n = 2; n < 100; n++) {
      const cand = `${base.slice(0, NAME_MAX - 3)}#${n}`
      if (!taken.has(cand.toLowerCase())) return cand
    }
    return `${base.slice(0, NAME_MAX - 5)}#${id.slice(0, 4)}`
  }

  private mergeTop(p: P) {
    if (p.info.spectator || p.info.frags <= 0) return
    // one entry per name, their best session (this session's own entry is always updated)
    const entry: TopEntry = { name: p.info.name, frags: p.info.frags, deaths: p.info.deaths, at: Date.now(), k: p.sessionAt }
    const i = this.top.findIndex((x) => x.name.toLowerCase() === entry.name.toLowerCase())
    const better = (a: TopEntry, b: TopEntry) => a.frags > b.frags || (a.frags === b.frags && a.deaths < b.deaths)
    if (i < 0) this.top.push(entry)
    else if (this.top[i].k === entry.k || better(entry, this.top[i])) this.top[i] = entry
    this.top.sort((a, b) => b.frags - a.frags || a.deaths - b.deaths || a.at - b.at)
    this.top.length = Math.min(this.top.length, TOP_LIST_SIZE)
  }

  private recordSession(p: P) {
    if (p.info.spectator || p.info.frags <= 0) return
    this.mergeTop(p)
    this.lastTopSave = Date.now()
    this.topDirty = false
    void this.io.saveTop(this.top).catch(() => {})
  }
}
