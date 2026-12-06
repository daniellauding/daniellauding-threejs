/**
 * Multiplayer wire protocol (shared by the browser client and party/server.ts).
 *
 * Layering:  transport (src/net/transport.ts: a WebSocket that reconnects)
 *         →  protocol  (this file: message shapes, version, limits, parsing)
 *         →  game sync (src/net/game.ts: snapshots, remote players, hits, chat)
 *
 * Everything is JSON text frames. Bump PROTOCOL_VERSION on any breaking change;
 * the server answers an older/newer client with { t: 'error', code: 'version' }.
 * Keep this file free of three.js and DOM so the server can import it.
 */

export const PROTOCOL_VERSION = 1
/**
 * Additive features on top of v1 (old clients and servers simply ignore the new
 * messages, so no version bump): 1 = weapons 2 (machinegun bullets, rockets and
 * grenades with server-side splash). The client sends `f` in hello, the server
 * answers with its own in welcome; the new messages are only sent when both have it.
 */
export const PROTOCOL_FEATURES = 1

// ---- rates and rules (the server is the authority on the rules) ----
/** Client snapshot send rate and server state broadcast rate (Hz) */
export const SNAPSHOT_HZ = 15
/** Remote players are drawn this far in the past, interpolating between snapshots (ms) */
export const INTERP_DELAY_MS = 100
export const MAX_HP = 100
export const RAIL_DAMAGE = 100
export const RESPAWN_MS = 2000
export const TIMEOUT_MS = 10000
export const NAME_MAX = 16
export const CHAT_MAX = 140
export const TOP_LIST_SIZE = 10
/** World bounds (matches WORLD_RADIUS in src/constants.ts) */
export const WORLD_RADIUS = 95
/** Railgun rules as the server checks them (client: src/weapon/index.ts) */
export const RAIL_RANGE = 120
export const RAIL_COOLDOWN_MS = 450
export const RAIL_MAG = 10
export const RAIL_RELOAD_MS = 1200
/** Weapons 2 (client: src/weapon/defs.ts) */
export const MG_DAMAGE = 8
export const MG_COOLDOWN_MS = 90
export const MG_MAG = 40
export const MG_RELOAD_MS = 1400
export const ROCKET_COOLDOWN_MS = 800
export const GRENADE_COOLDOWN_MS = 700
/** splash radius (m), damage at the centre, how far a projectile may get from where it left (m) */
export const SPLASH: Record<'rl' | 'gr', { radius: number; damage: number; reach: number }> = {
  rl: { radius: 4, damage: 90, reach: 30 * 4 + 6 },
  gr: { radius: 3.6, damage: 80, reach: 45 },
}
/** Your own splash hurts you this much */
export const SELF_SPLASH = 0.35
export type KillWeapon = 'rail' | 'mg' | 'rl' | 'gr'

/** Player spawn points (ground level, away from the props in the middle) */
export const SPAWNS: ReadonlyArray<readonly [number, number, number]> = [
  [14, 0, 10], [-15, 0, 9], [12, 0, -16], [-12, 0, -18],
  [22, 0, -2], [-22, 0, 0], [2, 0, 22], [0, 0, -26],
]

type V3 = [number, number, number]

/** A player's state as it goes on the wire (compact keys) */
export interface Snapshot {
  /** feet position */
  p: V3
  /** velocity */
  v: V3
  /** body yaw (rad) */
  y: number
  /** aim pitch (rad, + up) */
  pt: number
  /** animation state: idle/walk/run/jump/crouchIdle/crouchWalk/prone or emote:/cmd */
  a: string
  /** weapon: 0 none, 1 holding, 2 raised (aiming or just fired) */
  w: number
  /** mount: name of the ridden/seated item ('Skateboard', 'Chair') or '' */
  m: string
}

export interface PlayerInfo {
  id: string
  name: string
  character: string
  spectator: boolean
  frags: number
  deaths: number
  ping: number
  hp: number
  alive: boolean
}

export interface TopEntry {
  name: string
  frags: number
  deaths: number
  /** epoch ms */
  at: number
  /** session key (server-internal: one entry per session) */
  k?: number
}

// ---- client → server ----
export type ClientMsg =
  | { t: 'hello'; v: number; name: string; character: string; spectator: boolean; f?: number }
  | { t: 's'; s: Snapshot }
  /** a railgun shot: origin (muzzle), end point, and the player the client says it hit */
  | { t: 'shot'; o: V3; e: V3; hit?: string }
  | { t: 'chat'; text: string }
  | { t: 'ping'; c: number; rtt?: number }
  /** weapons 2: a machinegun bullet (like shot, smaller damage) */
  | { t: 'fire'; w: 'mg'; o: V3; e: V3; hit?: string }
  /** weapons 2: a rocket/grenade left the muzzle (relayed so others see it fly) */
  | { t: 'proj'; w: 'rl' | 'gr'; o: V3; v: V3 }
  /** weapons 2: one of my rockets/grenades went off here (the server works out the splash) */
  | { t: 'boom'; w: 'rl' | 'gr'; p: V3 }

// ---- server → client ----
export type ServerMsg =
  /** map: the room's map id (src/maps; absent from older servers = 'playground'). Lets the server rotate maps later */
  | { t: 'welcome'; v: number; id: string; self: PlayerInfo; spawn: V3; yaw: number; players: PlayerInfo[]; top: TopEntry[]; f?: number; map?: string }
  | { t: 'join'; player: PlayerInfo }
  | { t: 'leave'; id: string; reason: 'left' | 'timeout' | 'kicked' }
  /** batched snapshots, server time in ms */
  | { t: 'state'; time: number; list: Array<[string, Snapshot]> }
  | { t: 'shot'; id: string; o: V3; e: V3 }
  | { t: 'hp'; id: string; hp: number; by: string }
  | { t: 'kill'; killer: string; victim: string; weapon: KillWeapon }
  | { t: 'fire'; id: string; w: 'mg'; o: V3; e: V3 }
  | { t: 'proj'; id: string; w: 'rl' | 'gr'; o: V3; v: V3 }
  | { t: 'boom'; id: string; w: 'rl' | 'gr'; p: V3 }
  | { t: 'respawn'; id: string; p: V3; yaw: number }
  | { t: 'score'; players: Array<Pick<PlayerInfo, 'id' | 'frags' | 'deaths' | 'ping'>>; top: TopEntry[] }
  | { t: 'chat'; id: string; name: string; text: string }
  | { t: 'sys'; text: string }
  | { t: 'pong'; c: number }
  | { t: 'error'; code: 'version' | 'full' | 'rate' | 'bad'; msg: string }

// ---- parsing / sanitising (used on both ends; never trust the other side) ----
const num = (x: unknown, lo: number, hi: number, d = 0) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d

export function v3(x: unknown, lim = 1e4): V3 {
  const a = Array.isArray(x) ? x : []
  return [num(a[0], -lim, lim), num(a[1], -lim, lim), num(a[2], -lim, lim)]
}

/** Strip control characters, collapse whitespace, cap length */
export function cleanText(x: unknown, max: number): string {
  if (typeof x !== 'string') return ''
  // control, zero-width/bidi format characters and line separators
  return x.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max)
}

const ANIM_RE = /^(idle|walk|run|jump|crouchIdle|crouchWalk|prone|emote:\/[a-z]{1,16})$/
const MOUNT_RE = /^[A-Za-z ]{0,24}$/

export function cleanSnapshot(x: unknown): Snapshot | null {
  if (!x || typeof x !== 'object') return null
  const s = x as Record<string, unknown>
  const a = typeof s.a === 'string' && ANIM_RE.test(s.a) ? s.a : 'idle'
  const m = typeof s.m === 'string' && MOUNT_RE.test(s.m) ? s.m : ''
  return {
    p: v3(s.p, 1000),
    v: v3(s.v, 100),
    y: num(s.y, -1e3, 1e3),
    pt: num(s.pt, -1.6, 1.6),
    a,
    w: Math.round(num(s.w, 0, 2)),
    m,
  }
}

export function parseClientMsg(raw: string): ClientMsg | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null
  let o: Record<string, unknown>
  try { o = JSON.parse(raw) } catch { return null }
  if (!o || typeof o !== 'object') return null
  switch (o.t) {
    case 'hello':
      return {
        t: 'hello', v: num(o.v, 0, 1e6), name: cleanText(o.name, NAME_MAX),
        character: cleanText(o.character, 32), spectator: o.spectator === true,
        f: o.f === undefined ? undefined : Math.round(num(o.f, 0, 1e3)),
      }
    case 's': {
      const s = cleanSnapshot(o.s)
      return s ? { t: 's', s } : null
    }
    case 'shot':
      return {
        t: 'shot', o: v3(o.o, 1000), e: v3(o.e, 1000),
        hit: typeof o.hit === 'string' ? o.hit.slice(0, 64) : undefined,
      }
    case 'chat': {
      const text = cleanText(o.text, CHAT_MAX)
      return text ? { t: 'chat', text } : null
    }
    case 'ping':
      return { t: 'ping', c: num(o.c, 0, 1e15), rtt: o.rtt === undefined ? undefined : num(o.rtt, 0, 1e5) }
    case 'fire':
      if (o.w !== 'mg') return null
      return {
        t: 'fire', w: 'mg', o: v3(o.o, 1000), e: v3(o.e, 1000),
        hit: typeof o.hit === 'string' ? o.hit.slice(0, 64) : undefined,
      }
    case 'proj':
      if (o.w !== 'rl' && o.w !== 'gr') return null
      return { t: 'proj', w: o.w, o: v3(o.o, 1000), v: v3(o.v, 60) }
    case 'boom':
      if (o.w !== 'rl' && o.w !== 'gr') return null
      return { t: 'boom', w: o.w, p: v3(o.p, 1000) }
  }
  return null
}

export function parseServerMsg(raw: string): ServerMsg | null {
  try {
    const o = JSON.parse(raw)
    return o && typeof o === 'object' && typeof o.t === 'string' ? (o as ServerMsg) : null
  } catch {
    return null
  }
}
