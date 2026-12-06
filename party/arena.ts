/**
 * The arena's game rules, independent of PartyKit (party/server.ts is a thin
 * adapter) so they can run under a test, another host, or a dedicated server later.
 *
 * Authority: clients own their movement (sanity-clamped here); the server owns
 * hp, frags, deaths, respawns, the scoreboard and the top list.
 */
import {
  PROTOCOL_VERSION, MAX_HP, RAIL_DAMAGE, RESPAWN_MS, TIMEOUT_MS, TOP_LIST_SIZE, WORLD_RADIUS,
  RAIL_RANGE, RAIL_COOLDOWN_MS, RAIL_MAG, RAIL_RELOAD_MS, SPAWNS, NAME_MAX,
  PROTOCOL_FEATURES, MG_DAMAGE, MG_COOLDOWN_MS, MG_MAG, MG_RELOAD_MS, ROCKET_COOLDOWN_MS, GRENADE_COOLDOWN_MS,
  SPLASH, SELF_SPLASH,
  parseClientMsg, cleanText,
  type ClientMsg, type ServerMsg, type Snapshot, type PlayerInfo, type TopEntry, type KillWeapon,
} from '../src/net/protocol.ts'

export interface ArenaIO {
  send(id: string, msg: ServerMsg): void
  broadcast(msg: ServerMsg, except?: string[]): void
  close(id: string): void
  loadTop(): Promise<TopEntry[]>
  saveTop(top: TopEntry[]): Promise<void>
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
  private spawnTurn = Math.floor(Math.random() * SPAWNS.length)
  /** The room's map (src/maps on the client). Only carried for now: spawns and rules are the playground's */
  map = 'playground'

  constructor(io: ArenaIO) {
    this.io = io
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
      lastMg: 0, mgAmmo: MG_MAG, lastProj: { rl: 0, gr: 0 }, pending: [],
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
        p.joined = true
        const [spawn, yaw] = this.pickSpawn()
        if (!p.info.spectator) {
          p.snap = { p: [...spawn], v: [0, 0, 0], y: yaw, pt: 0, a: 'idle', w: 0, m: '' }
          p.snapAt = now
        }
        this.io.send(id, {
          t: 'welcome', v: PROTOCOL_VERSION, id, self: { ...p.info }, spawn, yaw,
          players: this.list().filter((x) => x.id !== id), top: this.top, f: PROTOCOL_FEATURES, map: this.map,
        })
        this.io.broadcast({ t: 'join', player: p.info }, [id])
        this.io.broadcast({ t: 'sys', text: `${p.info.name} ${p.info.spectator ? 'is watching' : 'entered the arena'}` })
        return
      }
      case 's': {
        if (p.info.spectator) return
        const s = msg.s
        if (!p.info.alive && p.deadPos) s.p = [...p.deadPos] // dead bodies stay put
        // clamp to the world
        const r = Math.hypot(s.p[0], s.p[2])
        if (r > WORLD_RADIUS + 1) { s.p[0] *= (WORLD_RADIUS + 1) / r; s.p[2] *= (WORLD_RADIUS + 1) / r }
        s.p[1] = Math.max(-1, Math.min(40, s.p[1]))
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

  private tryHit(shooter: P, targetId: string, o: number[], e: number[], now: number, damage = RAIL_DAMAGE, weapon: KillWeapon = 'rail') {
    const t = this.players.get(targetId)
    if (!t || t === shooter || !t.joined || t.info.spectator || !t.info.alive || !t.snap) return
    // some part of the target's body (shins, chest, head) must be near the shot line
    const feet = t.snap.p
    let miss = Infinity
    for (const h of [0.4, 1.1, 1.6]) miss = Math.min(miss, distToSegment([feet[0], feet[1] + h, feet[2]], o, e))
    const slack = Math.min(LINE_SLACK + Math.hypot(t.snap.v[0], t.snap.v[2]) * LAG_S, 4.5)
    if (miss > slack) return
    if (dist3(o, feet) > RAIL_RANGE + 2) return
    this.damage(t, damage, shooter, weapon, now)
  }

  /** hp down, and a frag at 0 (your own splash: a death, no frag) */
  private damage(t: P, amount: number, shooter: P, weapon: KillWeapon, now: number) {
    if (!t.snap) return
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
  }

  close(id: string, reason: 'left' | 'timeout' | 'kicked' = 'left') {
    const p = this.players.get(id)
    if (!p) return
    this.players.delete(id)
    if (!p.joined) return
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
        const [spawn, yaw] = this.pickSpawn()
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
    // batched state
    const list: Array<[string, Snapshot]> = []
    for (const p of this.players.values()) if (p.joined && !p.info.spectator && p.snap) list.push([p.info.id, p.snap])
    if (list.length) this.io.broadcast({ t: 'state', time: now, list })
    // scoreboard once a second (or right after a frag)
    if (now - this.lastScore > 1000) {
      this.lastScore = now
      this.io.broadcast({
        t: 'score',
        players: this.list().map(({ id, frags, deaths, ping }) => ({ id, frags, deaths, ping })),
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

  private pickSpawn(): [[number, number, number], number] {
    // the spawn point farthest from everyone alive (ties: take turns)
    let best = this.spawnTurn = (this.spawnTurn + 1) % SPAWNS.length
    let bestD = -1
    for (let k = 0; k < SPAWNS.length; k++) {
      const i = (this.spawnTurn + k) % SPAWNS.length
      let d = Infinity
      for (const p of this.players.values()) if (p.snap && p.info.alive && !p.info.spectator) d = Math.min(d, dist3(SPAWNS[i], p.snap.p))
      if (d > bestD + 0.5) { bestD = d; best = i }
    }
    const s = SPAWNS[best]
    // face the middle of the arena
    return [[s[0], s[1], s[2]], Math.atan2(-s[0], -s[2])]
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
