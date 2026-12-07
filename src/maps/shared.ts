import type { MapDef, MapMode, Rect, Team } from './format.ts'

/**
 * Map facts both ends need, without three.js or the DOM: the arena server
 * (party/maps.ts) imports this and the map data directly, so spawns, bounds and
 * teams always come from the same files the client builds the map from.
 */

/** Where every map sits in the world (src/maps/runtime.ts uses the same) */
export const MAP_ANCHOR_XYZ: readonly [number, number, number] = [0, 0, -62]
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
  const [ax, ay, az] = MAP_ANCHOR_XYZ
  return def.spawns.map((s) => ({
    team: s.team,
    p: [s.at[0] + ax, (s.y ?? 0) + ay, s.at[1] + az],
    // map yaw: degrees clockwise from north → the model's facing (0 faces +z)
    yaw: Math.PI - (s.yaw * Math.PI) / 180,
  }))
}

/** Playable box in world xz: [x0, z0, x1, z1] */
export function worldBounds(def: MapDef): [number, number, number, number] {
  const [ax, , az] = MAP_ANCHOR_XYZ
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
