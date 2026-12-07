import type { MapDef, MapMode, Rect, Team, Terrain, XZ } from './format.ts'

/**
 * Map facts both ends need, without three.js or the DOM: the arena server
 * (party/maps.ts) imports this and the map data directly, so spawns, bounds and
 * teams always come from the same files the client builds the map from.
 */

/** Where every map sits in the world (src/maps/runtime.ts uses the same) */
export const MAP_ANCHOR_XYZ: readonly [number, number, number] = [0, 0, -62]
/**
 * Where a large map (`extent: 'large'`, format.ts) sits: 240 m south of the world's middle,
 * so even a 240 m deep one keeps 25 m clear of the playground's circle (WORLD_RADIUS 95)
 */
export const MAP_ANCHOR_LARGE_XYZ: readonly [number, number, number] = [0, 0, -240]
/** The most a large map may be on each axis (m) */
export const MAP_LARGE_MAX = 240

/** The spot in the world a map sits at (its [0, 0] in world coordinates) */
export function mapAnchor(def: Pick<MapDef, 'extent'>): readonly [number, number, number] {
  return def.extent === 'large' ? MAP_ANCHOR_LARGE_XYZ : MAP_ANCHOR_XYZ
}

/** Default underground depth (m) */
export const UNDERGROUND_DEPTH = 3.2

export function mapMode(def: MapDef): MapMode {
  if (def.mode) return def.mode
  const a = def.spawns.some((s) => s.team === 'a')
  const b = def.spawns.some((s) => s.team === 'b')
  return a && b ? 'teams' : 'ffa'
}

export interface SpawnPoint {
  team: Team
  /** world feet position */
  p: [number, number, number]
  /** the model's facing (rad, 0 faces +z), as placePlayer and the server's respawn use */
  yaw: number
}

/** A map's spawns in world coordinates */
export function worldSpawns(def: MapDef): SpawnPoint[] {
  const [ax, ay, az] = mapAnchor(def)
  return def.spawns.map((s) => ({
    team: s.team,
    p: [s.at[0] + ax, (s.y ?? groundY(def, s.at[0], s.at[1])) + ay, s.at[1] + az],
    // map yaw: degrees clockwise from north → the model's facing (0 faces +z)
    yaw: Math.PI - (s.yaw * Math.PI) / 180,
  }))
}

/** Playable box in world xz: [x0, z0, x1, z1] */
export function worldBounds(def: MapDef): [number, number, number, number] {
  const [ax, , az] = mapAnchor(def)
  const [w, d] = def.size
  return [ax - w / 2, az - d / 2, ax + w / 2, az + d / 2]
}

const norm = (r: Rect): Rect => [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])]

export interface Below {
  depth: number
  /** map-local rects, normalised (x0 < x1, z0 < z1) */
  rooms: Array<{ rect: Rect; open: boolean }>
  /**
   * The floor under a point (map-local metres): 0 on the ground; inside an open
   * room (a well) -depth; inside a roofed room -depth only when already below
   * the ground (y < -0.2), so walking over a passage keeps you on top of it.
   */
  floorAt(x: number, y: number, z: number): number
  /** in a room at all (map-local xz) */
  inside(x: number, z: number): boolean
  /** in an open room (no ground there) */
  open(x: number, z: number): boolean
}

/** The underground of a map (null when it has none) */
export function below(def: MapDef): Below | null {
  const ug = def.underground
  if (!ug?.rooms?.length) return null
  const depth = ug.depth ?? UNDERGROUND_DEPTH
  const rooms = ug.rooms.map((r) => ({ rect: norm(r.rect), open: !!r.open }))
  const hit = (x: number, z: number, onlyOpen: boolean) => {
    for (const r of rooms) {
      if (onlyOpen && !r.open) continue
      // edges count as inside: where two rooms meet there is no ground in between
      if (x >= r.rect[0] && x <= r.rect[2] && z >= r.rect[1] && z <= r.rect[3]) return true
    }
    return false
  }
  return {
    depth,
    rooms,
    inside: (x, z) => hit(x, z, false),
    open: (x, z) => hit(x, z, true),
    floorAt(x, y, z) {
      if (hit(x, z, true)) return -depth
      if (y < -0.2 && hit(x, z, false)) return -depth
      return 0
    },
  }
}

// ---------- v2 terrain: a height field from plain data (client, server and bots alike) ----------

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (v: number) => { const k = clamp01(v); return k * k * (3 - 2 * k) }

/** Smooth value noise in [-1, 1] (seeded, deterministic) */
function hash(i: number, j: number, seed: number) {
  let h = (i * 374761393 + j * 668265263 + seed * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return ((h >>> 0) / 4294967295) * 2 - 1
}
function vnoise(x: number, z: number, seed: number) {
  const i = Math.floor(x), j = Math.floor(z)
  const fx = x - i, fz = z - j
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz)
  const a = hash(i, j, seed), b = hash(i + 1, j, seed), c = hash(i, j + 1, seed), d = hash(i + 1, j + 1, seed)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}
/** Three octaves of value noise, roughly [-1, 1] */
export function fbm(x: number, z: number, seed = 1) {
  return (vnoise(x, z, seed) * 0.6 + vnoise(x * 2.03, z * 2.03, seed + 7) * 0.28 + vnoise(x * 4.1, z * 4.1, seed + 13) * 0.12)
}

/** Distance from a point to a polyline, and how far along it (0…1 of the nearest segment, its index) */
export function toPath(path: XZ[], x: number, z: number) {
  let best = Infinity, seg = 0, t = 0
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1]
    const dx = bx - ax, dz = bz - az
    const L = dx * dx + dz * dz
    const k = L > 0 ? clamp01(((x - ax) * dx + (z - az) * dz) / L) : 0
    const px = ax + dx * k - x, pz = az + dz * k - z
    const d = px * px + pz * pz
    if (d < best) { best = d; seg = i; t = k }
  }
  return { d: Math.sqrt(best), seg, t }
}

/** How high the river's banks reach over its outer `bank` metres */
const BANK_RISE = 6

/**
 * The ground's height at a map-local point (metres), straight from the data: base +
 * noise + hills, the rim outside the box, level pads, then the rivers cut through.
 */
export function terrainHeight(t: Terrain, size: [number, number], x: number, z: number) {
  let h = t.base ?? 0
  if (t.noise) h += fbm(x / t.noise.scale, z / t.noise.scale, t.noise.seed ?? 1) * t.noise.amp
  for (const hl of t.hills ?? []) {
    const d = Math.hypot(x - hl.at[0], z - hl.at[1])
    if (d >= hl.radius) continue
    const top = (hl.top ?? 0) * hl.radius
    h += hl.height * (d <= top ? 1 : smooth(1 - (d - top) / (hl.radius - top)))
  }
  if (t.rim) {
    const out = Math.max(Math.abs(x) - size[0] / 2, Math.abs(z) - size[1] / 2)
    if (out > 0) {
      // a river leaves the valley through a gap in the rim, not a canyon
      let open = 1
      for (const r of t.rivers ?? []) open = Math.min(open, smooth((toPath(r.path, x, z).d - r.width / 2) / 40))
      h += t.rim.rise * smooth(out / t.rim.width) * open
    }
  }
  for (const f of t.flats ?? []) {
    const x0 = Math.min(f.rect[0], f.rect[2]), x1 = Math.max(f.rect[0], f.rect[2])
    const z0 = Math.min(f.rect[1], f.rect[3]), z1 = Math.max(f.rect[1], f.rect[3])
    const dx = Math.max(x0 - x, 0, x - x1), dz = Math.max(z0 - z, 0, z - z1)
    const d = Math.hypot(dx, dz)
    const e = f.edge ?? 6
    if (d >= e) continue
    h += (f.y - h) * smooth(1 - d / e)
  }
  for (const r of t.rivers ?? []) {
    const inner = r.width / 2
    const bank = r.bank ?? 8
    const near = toPath(r.path, x, z)
    if (near.d >= inner + bank) continue
    const depth = r.depths ? r.depths[near.seg] + (r.depths[near.seg + 1] - r.depths[near.seg]) * near.t : r.depth
    const edge = (r.water ?? -0.4) + 0.5
    const cut = near.d < inner
      ? -depth + (edge + depth) * smooth(near.d / inner) ** 1.5
      : edge + ((near.d - inner) / bank) * BANK_RISE
    if (cut < h) h = cut
  }
  return h
}

/**
 * The terrain sampled on its grid (what the ground mesh is made of): heights at the
 * grid points, and `at` gives the height on the mesh's own triangles, so feet, bots,
 * the camera and the drawn ground agree exactly.
 */
export interface TerrainGrid {
  cell: number
  /** map-local corner of the grid and its point counts */
  x0: number
  z0: number
  nx: number
  nz: number
  h: Float32Array
  min: number
  max: number
  /** height on the mesh at a map-local point (outside the grid: from the data) */
  at(x: number, z: number): number
}

const grids = new WeakMap<object, { size: string; grid: TerrainGrid }>()

/** The terrain grid of a map (null without terrain); cached per terrain object, rebuilt when it or the size changes (the editor) */
export function terrainGrid(def: Pick<MapDef, 'terrain' | 'size'>): TerrainGrid | null {
  const t = def.terrain
  if (!t) return null
  const sig = `${def.size}|${JSON.stringify(t)}`
  const hit = grids.get(t)
  if (hit && hit.size === sig) return hit.grid
  const cell = t.cell ?? 2
  // the grid covers the box plus a few cells (feet near the edge, the drawn edge)
  const hx = Math.ceil((def.size[0] / 2 + cell * 2) / cell) * cell
  const hz = Math.ceil((def.size[1] / 2 + cell * 2) / cell) * cell
  const nx = Math.round((hx * 2) / cell) + 1, nz = Math.round((hz * 2) / cell) + 1
  const h = new Float32Array(nx * nz)
  let min = Infinity, max = -Infinity
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const v = terrainHeight(t, def.size, -hx + i * cell, -hz + j * cell)
    h[j * nx + i] = v
    if (v < min) min = v
    if (v > max) max = v
  }
  const g: TerrainGrid = {
    cell, x0: -hx, z0: -hz, nx, nz, h, min, max,
    at(x, z) {
      const fx = (x - g.x0) / cell, fz = (z - g.z0) / cell
      const i = Math.floor(fx), j = Math.floor(fz)
      if (i < 0 || j < 0 || i >= nx - 1 || j >= nz - 1) return terrainHeight(t, def.size, x, z)
      const u = fx - i, v = fz - j
      const a = h[j * nx + i], b = h[(j + 1) * nx + i], c = h[(j + 1) * nx + i + 1], d = h[j * nx + i + 1]
      // the mesh's two triangles per cell: (a, b, d) below the diagonal b–d, (b, c, d) above it
      return u + v <= 1 ? a + (d - a) * u + (b - a) * v : c + (b - c) * (1 - u) + (d - c) * (1 - v)
    },
  }
  grids.set(t, { size: sig, grid: g })
  return g
}

/** The ground's height at a map-local point: the terrain's, or 0 on a flat map */
export function groundY(def: Pick<MapDef, 'terrain' | 'size'>, x: number, z: number) {
  return terrainGrid(def)?.at(x, z) ?? 0
}

type P3 = { x: number; y: number; z: number }
/** Is a straight line clear of the ground? (world points, the grid's map at `anchor`; bots' eyes) */
export function clearOverGround(grid: TerrainGrid, anchor: P3, a: P3, b: P3) {
  const L = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
  const n = Math.ceil(L / grid.cell)
  for (let k = 1; k < n; k++) {
    const f = k / n
    const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f, z = a.z + (b.z - a.z) * f
    if (y < grid.at(x - anchor.x, z - anchor.z) + anchor.y) return false
  }
  return true
}
