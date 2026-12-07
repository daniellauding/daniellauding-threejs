import * as THREE from 'three'
import type { MapDef, Piece, Dir, XZ, Rect, Team, PickupSpot } from '../maps/format'
import { MAP_MAX_SIZE, MAP_LARGE_MAX_SIZE, mapMaxWidth } from '../maps/format'
import { Kit, buildPiece, DIR_DEG } from '../maps/kit'
import { PALETTE } from '../maps/palette'
import { mirrorPiece as mirrorPieceZ } from '../maps/data/mirror'
import { UNDERGROUND_DEPTH } from '../maps/shared.ts'

/**
 * The editor's view of a map: every thing you can select is a Ref into one of
 * the MapDef's lists. Geometry helpers (footprints from the real kit, rotate,
 * move, mirror) work on plain map data, so undo is just a JSON snapshot.
 */

export type Kind = 'piece' | 'spawn' | 'pickup' | 'horse' | 'water' | 'kill' | 'zone'
export const KINDS: Kind[] = ['piece', 'spawn', 'pickup', 'horse', 'water', 'kill', 'zone']
export interface Ref { kind: Kind; i: number }

type Spawn = MapDef['spawns'][number]
type Horse = NonNullable<MapDef['horses']>[number]
type Water = NonNullable<MapDef['water']>[number]
type KillVol = NonNullable<MapDef['kill']>[number]
type Zone = NonNullable<MapDef['zones']>[number]
export type Item = Piece | Spawn | PickupSpot | Horse | Water | KillVol | Zone

const KEY: Record<Kind, keyof MapDef> = {
  piece: 'pieces', spawn: 'spawns', pickup: 'pickups', horse: 'horses', water: 'water', kill: 'kill', zone: 'zones',
}

/** The list a kind lives in (created when asked to) */
export function list(def: MapDef, kind: Kind, create = false): Item[] {
  const k = KEY[kind]
  const rec = def as unknown as Record<string, Item[] | undefined>
  if (!rec[k] && create) rec[k] = []
  return rec[k] ?? []
}

export function get(def: MapDef, r: Ref): Item | undefined {
  return list(def, r.kind)[r.i]
}

export const sameRef = (a: Ref, b: Ref) => a.kind === b.kind && a.i === b.i
export const isRectKind = (k: Kind) => k === 'water' || k === 'kill' || k === 'zone'

export function allRefs(def: MapDef): Ref[] {
  return KINDS.flatMap((kind) => list(def, kind).map((_, i) => ({ kind, i })))
}

// ---------------------------------------------------------------- geometry

const round = (v: number) => Math.round(v * 1000) / 1000
export const norm360 = (d: number) => round(((d % 360) + 360) % 360)

export function rectOf(it: Item): Rect {
  return (it as Water).rect
}

export function center(def: MapDef, r: Ref): XZ {
  const it = get(def, r)
  if (!it) return [0, 0]
  if (isRectKind(r.kind)) {
    const q = rectOf(it)
    return [(q[0] + q[2]) / 2, (q[1] + q[3]) / 2]
  }
  return (it as Piece).at
}

export function setCenter(def: MapDef, r: Ref, p: XZ) {
  const it = get(def, r)
  if (!it) return
  const c = center(def, r)
  const dx = round(p[0] - c[0]), dz = round(p[1] - c[1])
  if (isRectKind(r.kind)) {
    const q = rectOf(it)
    ;(it as Water).rect = [round(q[0] + dx), round(q[1] + dz), round(q[2] + dx), round(q[3] + dz)]
  } else (it as Piece).at = [round(p[0]), round(p[1])]
}

/** Turn of a piece, degrees clockwise (rot wins over dir, as in the kit) */
export function pieceAngle(p: Piece): number {
  const dir = 'dir' in p && p.dir ? DIR_DEG[p.dir] : undefined
  return p.rot ?? dir ?? 0
}

/** Height of the piece's base: y, or the level hook if a later format adds one */
export const baseY = (it: Item) => (it as Piece).y ?? 0

// Footprints come from the real kit: build the piece once at the origin, unturned, and measure it
const boundsCache = new Map<string, THREE.Box3>()
export function localBounds(p: Piece): THREE.Box3 {
  const q = { ...p, at: [0, 0], y: 0, rot: 0 } as Piece & Record<string, unknown>
  delete q.dir
  delete q.id
  delete q.color
  if (p.type === 'jump-pad') q.to = [0, 2, -4]
  const key = JSON.stringify(q)
  let b = boundsCache.get(key)
  if (b) return b
  b = new THREE.Box3()
  try {
    const kit = new Kit(new THREE.Matrix4(), PALETTE)
    buildPiece(kit, q as Piece, (x, y, z) => new THREE.Vector3(x, y, z))
    const v = new THREE.Vector3()
    for (const geos of kit.geos.values()) for (const g of geos) {
      const pos = g.getAttribute('position')
      for (let i = 0; i < pos.count; i++) b.expandByPoint(v.fromBufferAttribute(pos, i))
      g.dispose()
    }
    for (const c of kit.colliders) b.union(c)
  } catch {
    /* an unknown piece type (a newer format): a 1 m box */
  }
  if (b.isEmpty()) b.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5))
  if (boundsCache.size > 2000) boundsCache.clear()
  boundsCache.set(key, b)
  return b
}

/** An oriented box seen from above (centre, size along the piece's local axes, turn) plus heights */
export interface Shape { cx: number; cz: number; w: number; d: number; ox: number; oz: number; ang: number; y0: number; y1: number; round?: boolean }

export function shapeOf(def: MapDef, r: Ref): Shape | null {
  const it = get(def, r)
  if (!it) return null
  if (isRectKind(r.kind)) {
    const q = rectOf(it)
    const y0 = r.kind === 'water' ? ((it as Water).bottom ?? -2) : r.kind === 'kill' ? (it as KillVol).y0 : 0
    const y1 = r.kind === 'water' ? (it as Water).top : r.kind === 'kill' ? (it as KillVol).y1 : 0
    return { cx: (q[0] + q[2]) / 2, cz: (q[1] + q[3]) / 2, w: Math.abs(q[2] - q[0]), d: Math.abs(q[3] - q[1]), ox: 0, oz: 0, ang: 0, y0, y1 }
  }
  if (r.kind === 'piece') {
    const p = it as Piece
    const b = localBounds(p)
    const y = baseY(p)
    return {
      cx: p.at[0], cz: p.at[1], w: b.max.x - b.min.x, d: b.max.z - b.min.z,
      ox: (b.max.x + b.min.x) / 2, oz: (b.max.z + b.min.z) / 2, ang: pieceAngle(p), y0: y + b.min.y, y1: y + b.max.y,
      round: p.type === 'jump-pad' || p.type === 'barrel' || p.type === 'tree' || p.type === 'bush' || p.type === 'rock',
    }
  }
  const at = (it as Spawn).at
  const y = baseY(it)
  const size = r.kind === 'horse' ? 1.4 : 0.9
  return { cx: at[0], cz: at[1], w: size, d: size, ox: 0, oz: 0, ang: 0, y0: y, y1: y + 1.8, round: true }
}

/** Local (piece) → map xz for a shape */
export function shapeToMap(s: Shape, lx: number, lz: number): XZ {
  const a = (s.ang * Math.PI) / 180
  const x = lx + s.ox, z = lz + s.oz
  return [s.cx + x * Math.cos(a) - z * Math.sin(a), s.cz + x * Math.sin(a) + z * Math.cos(a)]
}

export function shapeContains(s: Shape, px: number, pz: number, pad = 0): boolean {
  const a = (-s.ang * Math.PI) / 180
  const dx = px - s.cx, dz = pz - s.cz
  const lx = dx * Math.cos(a) - dz * Math.sin(a) - s.ox
  const lz = dx * Math.sin(a) + dz * Math.cos(a) - s.oz
  if (s.round) return (lx * lx) / Math.max(0.01, (s.w / 2 + pad) ** 2) + (lz * lz) / Math.max(0.01, (s.d / 2 + pad) ** 2) <= 1
  return Math.abs(lx) <= s.w / 2 + pad && Math.abs(lz) <= s.d / 2 + pad
}

/** Map-space AABB of a shape's footprint */
export function shapeAabb(s: Shape): [number, number, number, number] {
  const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => shapeToMap(s, (i * s.w) / 2, (j * s.d) / 2))
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]
}

// ---------------------------------------------------------------- transforms

const DIRS: Dir[] = ['n', 'e', 's', 'w']
const turnDir = (d: Dir, deg: number): Dir => DIRS[(DIRS.indexOf(d) + Math.round(deg / 90) + 4 * 8) % 4]

/** Rotate one item about its own centre (deg clockwise) */
export function rotateItem(def: MapDef, r: Ref, deg: number) {
  const it = get(def, r)
  if (!it) return
  if (r.kind === 'piece') {
    const p = it as Piece & { dir?: Dir }
    if (p.rot === undefined && 'dir' in p && p.dir && deg % 90 === 0) p.dir = turnDir(p.dir, deg)
    else {
      p.rot = norm360(pieceAngle(p) + deg)
      if ('dir' in p) delete p.dir
      if (p.rot === 0 && !('dir' in p)) delete p.rot
    }
    if (p.type === 'jump-pad') {
      const [x, z] = rotXZ([p.to[0], p.to[2]], p.at, deg)
      p.to = [round(x), p.to[1], round(z)]
    }
  } else if (r.kind === 'spawn' || r.kind === 'horse') {
    const s = it as Spawn
    s.yaw = norm360((s.yaw ?? 0) + deg)
  } else if (isRectKind(r.kind) && Math.abs(deg % 180) === 90) {
    const [cx, cz] = center(def, r)
    const q = rectOf(it)
    const hw = Math.abs(q[2] - q[0]) / 2, hd = Math.abs(q[3] - q[1]) / 2
    ;(it as Water).rect = [round(cx - hd), round(cz - hw), round(cx + hd), round(cz + hw)]
  }
}

export function rotXZ(p: XZ, pivot: XZ, deg: number): XZ {
  const a = (deg * Math.PI) / 180
  const dx = p[0] - pivot[0], dz = p[1] - pivot[1]
  // clockwise seen from above with z pointing south (screen down)
  return [round(pivot[0] + dx * Math.cos(a) - dz * Math.sin(a)), round(pivot[1] + dx * Math.sin(a) + dz * Math.cos(a))]
}

/** Rotate a selection: alone in place, several about their common centre */
export function rotateRefs(def: MapDef, refs: Ref[], deg: number, snap: number | null) {
  if (refs.length === 1) { rotateItem(def, refs[0], deg); return }
  const cs = refs.map((r) => center(def, r))
  let pivot: XZ = [cs.reduce((a, c) => a + c[0], 0) / cs.length, cs.reduce((a, c) => a + c[1], 0) / cs.length]
  if (snap) pivot = [Math.round(pivot[0] / snap) * snap, Math.round(pivot[1] / snap) * snap]
  refs.forEach((r, k) => {
    rotateItem(def, r, deg)
    const p = rotXZ(cs[k], pivot, deg)
    if (r.kind === 'piece') {
      const pc = get(def, r) as Piece
      if (pc.type === 'jump-pad') {
        // rotateItem turned `to` about the pad; move it along with the pad
        const d = [p[0] - pc.at[0], p[1] - pc.at[1]]
        pc.to = [round(pc.to[0] + d[0]), pc.to[1], round(pc.to[2] + d[1])]
      }
    }
    setCenter(def, r, p)
  })
}

/** Move items by a delta (jump pads keep their landing spot unless moved with it) */
export function moveRef(def: MapDef, r: Ref, to: XZ) {
  setCenter(def, r, to)
}

// ---------------------------------------------------------------- mirror

export type MirrorAxis = 'x' | 'z' | 'both'
const FLIP_X: Record<Dir, Dir> = { n: 'n', s: 's', e: 'w', w: 'e' }
const swapTeam = (t: Team): Team => (t === 'a' ? 'b' : t === 'b' ? 'a' : t)
const swapColor = (c?: string) => (c === 'teamA' ? 'teamB' : c === 'teamB' ? 'teamA' : c)
const swapId = (id?: string) => id && (/-a\b/.test(id) ? id.replace(/-a\b/, '-b') : /-b\b/.test(id) ? id.replace(/-b\b/, '-a') : `${id}-m`)

/** Across x = 0 (east ↔ west) */
function mirrorPieceX(p: Piece): Piece {
  const q = { ...p, at: [-p.at[0], p.at[1]] } as Piece & Record<string, unknown>
  if (p.rot !== undefined || p.type === 'lamp' || (p.type === 'vehicle' && !p.dir)) q.rot = norm360(-(p.rot ?? 0))
  if ('dir' in p && p.dir) q.dir = FLIP_X[p.dir]
  if (p.type === 'shack') {
    if (p.door) q.door = FLIP_X[p.door]
    if (p.windows) q.windows = p.windows.map((d) => FLIP_X[d])
  }
  if (p.type === 'jump-pad') q.to = [-p.to[0], p.to[1], p.to[2]]
  return q as Piece
}

function mirrorPieceAxis(p: Piece, axis: MirrorAxis): Piece {
  if (axis === 'x') return mirrorPieceX(p)
  // the game's own north ↔ south mirror (src/maps/data/mirror.ts), keeping ids/colours for us to swap
  const z = mirrorPieceZ({ ...p, id: undefined, color: undefined } as Piece)
  const q = { ...z } as Piece & Record<string, unknown>
  if (p.id === undefined) delete q.id
  else q.id = p.id
  if (p.color === undefined) delete q.color
  else q.color = p.color
  return axis === 'both' ? mirrorPieceX(q as Piece) : (q as Piece)
}

const flipXZ = (p: XZ, axis: MirrorAxis): XZ => [axis === 'z' ? p[0] : round(-p[0]), axis === 'x' ? p[1] : round(-p[1])]
const flipYaw = (yaw: number, axis: MirrorAxis) => norm360(axis === 'x' ? -yaw : axis === 'z' ? 180 - yaw : yaw + 180)

/** A mirrored copy of one item (teams and team colours swap: the other half belongs to the other team) */
export function mirrorItem(def: MapDef, r: Ref, axis: MirrorAxis, swapTeams: boolean): Item | null {
  const it = structuredClone(get(def, r))
  if (!it) return null
  if (r.kind === 'piece') {
    const p = mirrorPieceAxis(it as Piece, axis) as Piece & Record<string, unknown>
    if (swapTeams) p.color = swapColor(p.color as string | undefined)
    if (p.color === undefined) delete p.color
    if (p.id) p.id = swapId(p.id as string)
    return p
  }
  if (r.kind === 'spawn') {
    const s = it as Spawn
    return { ...s, at: flipXZ(s.at, axis), yaw: flipYaw(s.yaw, axis), team: swapTeams ? swapTeam(s.team) : s.team }
  }
  if (r.kind === 'horse') {
    const h = it as Horse
    return { ...h, at: flipXZ(h.at, axis), yaw: flipYaw(h.yaw ?? 0, axis) }
  }
  if (r.kind === 'pickup') return { ...(it as PickupSpot), at: flipXZ((it as PickupSpot).at, axis) }
  const q = rectOf(it)
  const a = flipXZ([q[0], q[1]], axis), b = flipXZ([q[2], q[3]], axis)
  const out = { ...(it as Water), rect: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] as Rect }
  if (r.kind === 'zone') (out as unknown as Zone).name = swapTeams ? (it as Zone).name.replace(/\bA\b/, '\u0000').replace(/\bB\b/, 'A').replace('\u0000', 'B') : (it as Zone).name
  return out
}

/** Does the mirrored copy land on the original (things on the axis)? Those are not copied */
export function mirrorIsSelf(def: MapDef, r: Ref, copy: Item): boolean {
  const a = JSON.stringify(normalised(get(def, r)))
  return a === JSON.stringify(normalised(copy))
}
function normalised(it: Item | undefined) {
  if (!it) return it
  const o = structuredClone(it) as unknown as Record<string, unknown>
  delete o.id
  if ('team' in o) delete o.team
  if (typeof o.yaw === 'number') delete o.yaw
  if (typeof o.rot === 'number') o.rot = norm360(o.rot as number) % 180
  if (Array.isArray(o.at)) o.at = (o.at as number[]).map((v) => round(Math.abs(v) < 1e-6 ? 0 : v))
  return o
}

// ---------------------------------------------------------------- levels (format v2: `underground`)

/**
 * The editor's levels: 0 is the ground (and everything built up from it), −1 is below
 * ground. The format has no level field: a thing is below ground when its base `y` is
 * at least half the underground's depth down (stairs and pickups in a well say
 * `y: -depth`). Water by its top, kill volumes by their top; zones are on every level.
 * A `level` number on an item (hand-written) still wins.
 */
export const BELOW = -1

/** The map's underground depth, or null without one */
export function depthOf(def: MapDef): number | null {
  return def.underground ? (def.underground.depth ?? UNDERGROUND_DEPTH) : null
}

/** Which level an item is on (null: every level) */
export function levelOf(def: MapDef, kind: Kind, it: Item): number | null {
  const own = (it as { level?: unknown }).level
  if (typeof own === 'number') return own
  if (kind === 'zone') return null
  const y = kind === 'water' ? (it as Water).top : kind === 'kill' ? (it as KillVol).y1 : ((it as Piece).y ?? 0)
  const depth = depthOf(def) ?? UNDERGROUND_DEPTH
  return y <= -depth / 2 ? BELOW : 0
}

/** The levels a map has (empty: just the ground, no selector) */
export function levelsOf(def: MapDef): number[] {
  const out = new Set<number>()
  if (def.underground) { out.add(0); out.add(BELOW) }
  for (const kind of KINDS) for (const it of list(def, kind)) { const l = levelOf(def, kind, it); if (l !== null && l !== 0) out.add(l) }
  if (out.size) out.add(0)
  return [...out].sort((a, b) => b - a)
}

/** Put a newly placed item on a level: below ground it stands on the underground floor */
export function putOnLevel(def: MapDef, kind: Kind, it: Item, level: number) {
  if (level !== BELOW) return
  const depth = depthOf(def) ?? UNDERGROUND_DEPTH
  if (kind === 'water') { const w = it as Water; w.top -= depth; if (w.bottom !== undefined) w.bottom -= depth }
  else if (kind === 'kill') { const k = it as KillVol; k.y0 -= depth; k.y1 -= depth }
  else if (kind === 'piece' || kind === 'spawn' || kind === 'pickup') (it as Piece).y = -depth + ((it as Piece).y ?? 0)
}

/** A map size the format allows: depth (z) first, then the width the world allows at that depth (a large map: up to its own limit) */
export function clampSize(w: number, d: number, min = 4, large = false): [number, number] {
  if (large) return [Math.min(MAP_LARGE_MAX_SIZE[0], Math.max(min, w)), Math.min(MAP_LARGE_MAX_SIZE[1], Math.max(min, d))]
  const dd = Math.min(MAP_MAX_SIZE[1], Math.max(min, d))
  return [Math.min(mapMaxWidth(dd), Math.max(min, w)), dd]
}
