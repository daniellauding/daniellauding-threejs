/**
 * The map format (v1): plain data a person or an AI can write by hand. See MAPS.md.
 *
 * Units are metres. Seen from above with north up: x grows east, z grows south,
 * y is up. (0, 0) is the middle of the map; the game places the whole map at its
 * own spot in the world, so a map never needs to know where that is.
 * Angles are degrees, clockwise seen from above (0 = facing north, 90 = east).
 *
 * Collision is never written by hand: every piece knows its own boxes.
 */

import { MAP_ANCHOR_XYZ, MAP_LARGE_MAX } from './shared.ts'
import { parseEnv } from '../env/themes.ts'
import { WORLD_RADIUS } from '../net/protocol.ts'

export const MAP_FORMAT = 'gubbe-map'
/** The version every v1 map declares (still valid: v2 only adds optional fields) */
export const MAP_VERSION = 1
/**
 * v2 (additive): `mode` (ffa / teams) and `underground` (rooms dug below the
 * ground: stair wells, passages with a ceiling). A map that uses them says
 * `version: 2`; everything that reads v1 reads v2 the same way otherwise.
 */
export const MAP_VERSION_LATEST = 2
export type MapVersion = 1 | 2
/**
 * How big a map may be. Every map sits at MAP_ANCHOR_XYZ (62 m from the world's middle)
 * and players never leave the world's circle (WORLD_RADIUS, 95 m, the server's bound
 * too), so the limit is per axis:
 * - depth (z) at most 50 m: the map's edge toward the playground stays 37 m from the
 *   world's middle, clear of the playground's props (hidden while a map is on, still solid);
 * - width (x) as wide as the circle allows at that depth (`mapMaxWidth`): ≈ 145 m for a
 *   thin strip, 120.9 m at 24 m deep (Longshot is 120 × 24), 78.9 m at 50 m deep.
 * Players are kept MAP_EDGE inside the edge, so that is what must stay in the circle.
 */
export const MAP_EDGE = 0.4
const MAP_MAX_DEPTH = 50
/** The widest a map may be (x, metres) at a given depth (z) */
export function mapMaxWidth(depth: number): number {
  const zFar = Math.abs(MAP_ANCHOR_XYZ[2]) + depth / 2 - MAP_EDGE
  if (zFar >= WORLD_RADIUS) return 0
  return Math.floor((Math.sqrt(WORLD_RADIUS ** 2 - zFar ** 2) + MAP_EDGE) * 2 * 10) / 10
}
/** Per axis [x, z] (metres): the width also depends on the depth (mapMaxWidth) */
export const MAP_MAX_SIZE: readonly [number, number] = [mapMaxWidth(0), MAP_MAX_DEPTH]

/**
 * Large maps (opt-in, `extent: 'large'`): they sit at their own spot in the world, well
 * clear of the playground's circle (MAP_ANCHOR_LARGE_XYZ), so the circle does not limit
 * them: at most MAP_LARGE_MAX (240 m) on each axis. Everything else stays as above.
 */
export const MAP_LARGE_MAX_SIZE: readonly [number, number] = [MAP_LARGE_MAX, MAP_LARGE_MAX]

export type XZ = [number, number]
export type XYZ = [number, number, number]
/** x0, z0, x1, z1 (metres, any corner order) */
export type Rect = [number, number, number, number]
/** Compass direction: which way a ramp/stairs/ladder goes up, a door faces, a vehicle points */
export type Dir = 'n' | 'e' | 's' | 'w'

export type Surface = 'grass' | 'concrete' | 'sand' | 'grate' | 'dirt' | 'wood' | 'tiles' | 'asphalt' | 'rock' | 'snow'
export type SkyPreset = 'noon' | 'dusk' | 'overcast' | 'night' | 'playground'
export type Team = 'a' | 'b' | 'ffa'
/** How a map is played: everyone for themselves, or two teams (a / b, auto-balanced) */
export type MapMode = 'ffa' | 'teams'

/**
 * v2: the level below ground. Rooms are rectangles dug out to `depth` under the
 * ground; rooms that touch join into one space (walls only round the outside).
 * A room is roofed by the ground (a passage, a cellar) unless it is `open`: then
 * the ground has a hole there (a stair well, a pit) and you see the sky.
 * Put stairs/ramps in open rooms with `y: -depth`. Open rooms sit on the 2 m grid.
 */
export interface Underground {
  /** Floor height below the ground (m, default 3.2; at least 2.6 for headroom under the ceiling) */
  depth?: number
  /** The floor (default concrete) */
  surface?: Surface
  /** Walls and ceiling colour: a palette key or '#rrggbb' (default concreteDark) */
  wall?: PaletteKey | string
  rooms: Array<{ rect: Rect; open?: boolean; id?: string }>
  /** Lamps below ground: real point lights (keep it to ≤ 4 per map) */
  lights?: Array<{ at: XZ; y?: number; color?: string; intensity?: number; range?: number }>
  /** How much darker it is below ground: 0 not at all … 1 black (default 0.55) */
  shade?: number
}

/**
 * v2, opt-in: a height field instead of the flat y = 0 ground (rolling hills, a river
 * valley, level pads for a village). Plain data: the heights are computed from it the
 * same way on the client, the server and the bots (src/maps/shared.ts, terrainHeight).
 * Pieces, spawns, pickups, horses and vehicles without a `y` stand on the ground at
 * their `at`; with a `y` it is the height in map metres, as everywhere else.
 */
export interface Terrain {
  /** Grid of the ground mesh and of the physics (m, default 2) */
  cell?: number
  /** Height everywhere before the rest (default 0) */
  base?: number
  /** Rolling ground: smooth noise, `amp` metres high, features about `scale` metres across */
  noise?: { amp: number; scale: number; seed?: number }
  /** Round hills (summed): `height` at the middle, flat over `top` (0…1 of the radius), down to 0 at `radius` */
  hills?: Array<{ at: XZ; radius: number; height: number; top?: number; id?: string }>
  /** Level pads (villages, bases, bridge ends): the ground goes to `y` inside `rect`, blended over `edge` m (default 6) */
  flats?: Array<{ rect: Rect; y: number; edge?: number; id?: string }>
  /**
   * Rivers: a channel cut along `path`, `width` m wide and `depth` m deep (per point with
   * `depths`), with banks that rise `bank` m out (default 8). Water fills it up to `water`
   * (default -0.4): drawn along the river, wading and swimming as in any water.
   */
  rivers?: Array<{ path: XZ[]; width: number; depth: number; depths?: number[]; bank?: number; water?: number; id?: string }>
  /** Gravel roads and railways drawn on the ground along `path` (no collision; rails get sleepers and rails) */
  roads?: Array<{ path: XZ[]; width: number; kind?: 'road' | 'rail'; surface?: Surface; id?: string }>
  /** Outside the playable box the ground rises `rise` m over `width` m (a valley's walls; default none) */
  rim?: { rise: number; width: number }
  /** How far the ground mesh goes past the edge (m, default 60; coarser out there) */
  margin?: number
  /** Painted rings on the ground (control points): white unless `color` */
  rings?: Array<{ at: XZ; radius: number; color?: string; id?: string }>
}

/** Named colours a map may override ('#rrggbb'); see src/maps/palette.ts for the defaults */
export type PaletteKey =
  | 'grass' | 'concrete' | 'concreteDark' | 'sand' | 'grate' | 'dirt' | 'wood' | 'woodDark' | 'tiles' | 'asphalt'
  | 'rock' | 'snow' | 'metal' | 'rust' | 'roof' | 'trunk' | 'leaf' | 'leafDark' | 'teamA' | 'teamB'
  | 'accent' | 'water' | 'glow' | 'fire' | 'vehicle' | 'glass' | 'sandbag'

interface PieceBase {
  /** Stable name (optional): QA, callouts and prompts can point at it */
  id?: string
  /** Middle of the piece's footprint (metres) */
  at: XZ
  /** Height of the piece's base (default 0: on the floor) */
  y?: number
  /** Turn (degrees, clockwise from above). Ramps, stairs and ladders can use `dir` instead */
  rot?: number
  /** Colour override: a palette key or '#rrggbb' */
  color?: PaletteKey | string
}

export type Piece = PieceBase & (
  /** Any box: the escape hatch. size = [width x, height, depth z] */
  | { type: 'block'; size: XYZ; surface?: Surface }
  /** A raised floor patch (or a thin tile at y = 0) */
  | { type: 'floor'; size: XZ; surface: Surface }
  /** A wall along local x. len default 2, height 3, thick 0.3 */
  | { type: 'wall'; len?: number; height?: number; thick?: number; variant?: 'plain' | 'window' | 'door' | 'half'; surface?: Surface }
  /** Up toward `dir` (default n). size = [width, run length] */
  | { type: 'ramp'; size: XZ; height: number; dir?: Dir; surface?: Surface }
  | { type: 'stairs'; size: XZ; height: number; dir?: Dir; surface?: Surface }
  | { type: 'pillar'; height?: number; size?: number; round?: boolean }
  /** A raised deck: solid underneath (default), on legs, or open (only the slab) */
  | { type: 'platform'; size: XZ; height: number; under?: 'solid' | 'legs' | 'open'; surface?: Surface }
  /** A deck over a gap along local x with railings */
  | { type: 'bridge'; len: number; width?: number; height: number; surface?: Surface }
  | { type: 'railing'; len?: number; height?: number }
  | { type: 'crate'; size?: number }
  | { type: 'barrel'; explosive?: boolean }
  /** A row of sandbags along local x (0.9 m: crouch cover) */
  | { type: 'sandbags'; len?: number }
  /** Roof over a footprint; walkable (stepped boxes under the slope) */
  | { type: 'roof'; size: XZ; kind?: 'flat' | 'gable' | 'shed'; rise?: number }
  /** A box culvert along local x you can walk through; its top is walkable */
  | { type: 'tunnel'; len: number; width?: number; height?: number }
  /** Hut: four walls, a door on `door` side, windows, gable roof */
  | { type: 'shack'; size: XZ; height?: number; door?: Dir; windows?: Dir[] }
  | { type: 'tree'; kind?: 'pine' | 'round' | 'dead' | 'palm'; height?: number }
  | { type: 'rock'; size?: number; seed?: number }
  | { type: 'bush'; size?: number }
  /** Parked vehicle facing `rot`/`dir` */
  | { type: 'vehicle'; kind?: 'jeep' | 'truck'; dir?: Dir }
  /** UT jump pad: lands you at `to` (local metres, [x, y, z]) */
  | { type: 'jump-pad'; to: XYZ }
  /** Hazards: spikes kill at once, fire burns on a cycle [on s, off s] */
  | { type: 'trap'; kind: 'spikes' | 'fire'; size?: XZ; cycle?: [number, number] }
  /** Climb by walking into it; up toward the side it faces (`dir`) */
  | { type: 'ladder'; height: number; dir?: Dir }
  | { type: 'lamp'; height?: number }
  /**
   * A bought-in low-poly model (src/maps/assets/catalog.ts: CC0 Kenney / Quaternius).
   * `fallback` is a kit piece without `at` (it takes this piece's at/y/rot/dir): its
   * collision is used either way, so gameplay is the same whether or not the model
   * downloads, and it is what you see if the model fails to load. Without a fallback
   * the collision is the model's box (`collide: 'none'` for none).
   */
  | { type: 'model'; model: string; scale?: number; dir?: Dir; collide?: 'box' | 'none'; fallback?: FallbackPiece }
)

export type PieceType = Piece['type']

/** A kit piece used under a model: everything but its position (taken from the model piece) */
export type FallbackPiece = Piece extends infer P ? P extends { type: 'model' } ? never : Omit<P, 'at'> & { at?: XZ } : never

export interface PickupSpot {
  kind: 'weapon' | 'ammo' | 'health'
  /** weapon and ammo: which weapon */
  weapon?: 'mg' | 'rl' | 'gr' | 'sn'
  at: XZ
  y?: number
  /** default: weapon 40/6/4/5 (mg/rl/gr/sn), ammo 50/5/3/5, health 25 */
  amount?: number
  /** seconds until it is back (default 15) */
  respawn?: number
}

export interface MapDef {
  format: typeof MAP_FORMAT
  version: MapVersion
  /** lower-case, a–z 0–9 and '-': what /map takes */
  id: string
  name: string
  description?: string
  /** Playable box [x, z] (metres; z ≤ 50, x as the world allows: MAP_MAX_SIZE, mapMaxWidth). Players are kept inside it */
  size: XZ
  atmosphere: {
    sky: SkyPreset
    /** FogExp2 density (default from the preset) */
    fog?: number
    /** Direction the sunlight comes from [x, y, z] (default from the preset) */
    sun?: XYZ
  }
  palette?: Partial<Record<PaletteKey, string>>
  ground: {
    /** The floor everywhere in `size` */
    surface: Surface
    /** Beyond the edge, to the horizon: a surface, gentle hills, or nothing */
    outside?: Surface | 'hills' | 'none'
  }
  /**
   * Floor tiles drawn as text (pixel-art style): one character per cell, rows
   * north → south, columns west → east, centred on the map. A legend maps
   * characters to surfaces; '.' or ' ' leaves the ground as it is.
   */
  tiles?: { cell?: number; legend: Record<string, Surface>; rows: string[] }
  pieces: Piece[]
  spawns: Array<{ team: Team; at: XZ; y?: number; yaw: number }>
  pickups?: PickupSpot[]
  horses?: Array<{ at: XZ; yaw?: number }>
  /** Water: surface at `top`, slows you, deep water floats you */
  water?: Array<{ rect: Rect; top: number; bottom?: number }>
  /** Extra kill volumes (pits, outside the map); traps bring their own */
  kill?: Array<{ rect: Rect; y0: number; y1: number }>
  /** Callouts (CS style): names for places, for prompts, QA and later the HUD */
  zones?: Array<{ name: string; rect: Rect }>
  /** v2: ffa or teams (default: teams when it has both a and b spawns, else ffa) */
  mode?: MapMode
  /** v2: rooms and passages below the ground */
  underground?: Underground
  /** v2, opt-in: 'large' puts the map at its own spot in the world, up to 240 × 240 m (default 'arena') */
  extent?: 'arena' | 'large'
  /** v2, opt-in: hills, rivers, roads (see Terrain); not together with `underground` */
  terrain?: Terrain
  /** v2, opt-in: vehicles you can drive (G), like the horses; they go back to their spot after a while on their own */
  vehicles?: Array<{ at: XZ; yaw?: number; kind?: 'jeep' | 'quad'; y?: number }>
  /** v2, opt-in: draw the edge of the playable box (a red line on the ground) */
  border?: { color?: string }
  /** v2, opt-in: mountains far outside the map (no collision, not in the fog) */
  backdrop?: { mountains?: number; distance?: number; height?: number; color?: string; seed?: number }
  /**
   * Opt-in, any version: the map's own time of day and weather, what a player on
   * "Auto" sees (src/env/themes.ts): e.g. 'night', 'snow', 'dusk+rain'. Unset: the
   * map's sky as it is, clear weather. Visual only (the server ignores it)
   */
  env?: string
}

/** Loose checks for hand/AI-written maps: returns problems, empty when fine */
export function validateMap(m: MapDef): string[] {
  const out: string[] = []
  if (m.format !== MAP_FORMAT) out.push(`format must be '${MAP_FORMAT}'`)
  if (m.version !== MAP_VERSION && m.version !== MAP_VERSION_LATEST) out.push(`version must be ${MAP_VERSION} or ${MAP_VERSION_LATEST}`)
  if ((m.underground || m.mode) && m.version !== MAP_VERSION_LATEST) out.push('mode and underground need version 2')
  const v2only = (['extent', 'terrain', 'vehicles', 'border', 'backdrop'] as const).filter((k) => m[k] !== undefined)
  if (v2only.length && m.version !== MAP_VERSION_LATEST) out.push(`${v2only.join(', ')} need version 2`)
  if (m.extent !== undefined && m.extent !== 'arena' && m.extent !== 'large') out.push(`extent must be 'arena' or 'large'`)
  if (m.terrain && m.underground) out.push('terrain and underground do not go together (yet)')
  if (m.env !== undefined && !parseEnv(m.env)) out.push(`env: '${m.env}' is not a time and/or weather (e.g. 'night', 'snow', 'dusk+rain')`)
  if (!/^[a-z0-9-]{1,32}$/.test(m.id)) out.push('id: lower-case letters, digits and -')
  const [w, d] = m.size ?? [0, 0]
  if (!(w > 0 && d > 0)) out.push('size must be two positive numbers [x, z]')
  else if (m.extent === 'large') {
    if (w > MAP_LARGE_MAX_SIZE[0] || d > MAP_LARGE_MAX_SIZE[1]) out.push(`size: a large map is at most ${MAP_LARGE_MAX_SIZE[0]} × ${MAP_LARGE_MAX_SIZE[1]} m, ${w} × ${d} given`)
  } else if (d > MAP_MAX_SIZE[1]) out.push(`size: at most ${MAP_MAX_SIZE[1]} m deep (z), ${d} given`)
  else if (w > mapMaxWidth(d)) out.push(`size: at ${d} m deep a map is at most ${mapMaxWidth(d)} m wide (x), ${w} given (the world's ${WORLD_RADIUS} m circle)`)
  const inside = (p: XZ, what: string) => {
    if (Math.abs(p[0]) > w / 2 || Math.abs(p[1]) > d / 2) out.push(`${what} at [${p}] is outside the map`)
  }
  if (!m.spawns?.length) out.push('needs at least one spawn')
  m.spawns?.forEach((s, i) => inside(s.at, `spawn ${i}`))
  m.pickups?.forEach((p, i) => {
    inside(p.at, `pickup ${i}`)
    if (p.kind !== 'health' && !p.weapon) out.push(`pickup ${i}: ${p.kind} needs a weapon`)
  })
  m.pieces?.forEach((p, i) => inside(p.at, `piece ${i} (${p.type}${p.id ? ' ' + p.id : ''})`))
  m.vehicles?.forEach((v, i) => {
    inside(v.at, `vehicle ${i}`)
    if (v.kind && v.kind !== 'jeep' && v.kind !== 'quad') out.push(`vehicle ${i}: kind must be 'jeep' or 'quad'`)
  })
  const t = m.terrain
  if (t) {
    if (t.cell !== undefined && !(t.cell >= 1 && t.cell <= 8)) out.push('terrain: cell must be 1…8 m')
    t.rivers?.forEach((r, i) => {
      if ((r.path?.length ?? 0) < 2) out.push(`terrain river ${i}: needs a path of 2+ points`)
      if (r.depths && r.depths.length !== r.path.length) out.push(`terrain river ${i}: depths must have one value per path point`)
    })
    t.roads?.forEach((r, i) => { if ((r.path?.length ?? 0) < 2) out.push(`terrain road ${i}: needs a path of 2+ points`) })
  }
  if (m.tiles) {
    const cols = m.tiles.rows[0]?.length ?? 0
    if (m.tiles.rows.some((r) => r.length !== cols)) out.push('tiles: every row must be as long as the first')
    for (const r of m.tiles.rows) for (const c of r) if (c !== '.' && c !== ' ' && !m.tiles.legend[c]) out.push(`tiles: '${c}' is not in the legend`)
  }
  if (m.mode && m.mode !== 'ffa' && m.mode !== 'teams') out.push(`mode must be 'ffa' or 'teams'`)
  if (m.mode === 'teams' && !(m.spawns?.some((s) => s.team === 'a') && m.spawns?.some((s) => s.team === 'b'))) out.push('teams: needs spawns for team a and team b')
  const ug = m.underground
  if (ug) {
    if ((ug.depth ?? 3.2) < 2.6) out.push('underground: depth must be at least 2.6')
    if (!ug.rooms?.length) out.push('underground: needs at least one room')
    const onGrid = (v: number, half: number) => Math.abs(((v + half) / 2) - Math.round((v + half) / 2)) < 1e-6
    ug.rooms?.forEach((r, i) => {
      const name = `underground room ${i}${r.id ? ' ' + r.id : ''}`
      inside([r.rect[0], r.rect[1]], name)
      inside([r.rect[2], r.rect[3]], name)
      if (r.rect[0] === r.rect[2] || r.rect[1] === r.rect[3]) out.push(`${name} is empty`)
      if (r.open && !(onGrid(r.rect[0], w / 2) && onGrid(r.rect[2], w / 2) && onGrid(r.rect[1], d / 2) && onGrid(r.rect[3], d / 2))) out.push(`${name}: an open room must sit on the 2 m grid`)
    })
    if ((ug.lights?.length ?? 0) > 4) out.push('underground: at most 4 lights')
  }
  return [...new Set(out)]
}
