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

export const MAP_FORMAT = 'gubbe-map'
export const MAP_VERSION = 1
/** A map fits in this square (metres) round its middle */
export const MAP_MAX_SIZE = 50

export type XZ = [number, number]
export type XYZ = [number, number, number]
/** x0, z0, x1, z1 (metres, any corner order) */
export type Rect = [number, number, number, number]
/** Compass direction: which way a ramp/stairs/ladder goes up, a door faces, a vehicle points */
export type Dir = 'n' | 'e' | 's' | 'w'

export type Surface = 'grass' | 'concrete' | 'sand' | 'grate' | 'dirt' | 'wood' | 'tiles' | 'asphalt' | 'rock' | 'snow'
export type SkyPreset = 'noon' | 'dusk' | 'overcast' | 'night' | 'playground'
export type Team = 'a' | 'b' | 'ffa'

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
  | { type: 'tree'; kind?: 'pine' | 'round' | 'dead'; height?: number }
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
  weapon?: 'mg' | 'rl' | 'gr'
  at: XZ
  y?: number
  /** default: weapon 40/6/4, ammo 50/5/3, health 25 */
  amount?: number
  /** seconds until it is back (default 15) */
  respawn?: number
}

export interface MapDef {
  format: typeof MAP_FORMAT
  version: typeof MAP_VERSION
  /** lower-case, a–z 0–9 and '-': what /map takes */
  id: string
  name: string
  description?: string
  /** Playable square [x, z] (metres, ≤ 50 each). Players are kept inside it */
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
}

/** Loose checks for hand/AI-written maps: returns problems, empty when fine */
export function validateMap(m: MapDef): string[] {
  const out: string[] = []
  if (m.format !== MAP_FORMAT) out.push(`format must be '${MAP_FORMAT}'`)
  if (m.version !== MAP_VERSION) out.push(`version must be ${MAP_VERSION}`)
  if (!/^[a-z0-9-]{1,32}$/.test(m.id)) out.push('id: lower-case letters, digits and -')
  const [w, d] = m.size ?? [0, 0]
  if (!(w > 0 && d > 0 && w <= MAP_MAX_SIZE && d <= MAP_MAX_SIZE)) out.push(`size must be within ${MAP_MAX_SIZE}×${MAP_MAX_SIZE}`)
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
  if (m.tiles) {
    const cols = m.tiles.rows[0]?.length ?? 0
    if (m.tiles.rows.some((r) => r.length !== cols)) out.push('tiles: every row must be as long as the first')
    for (const r of m.tiles.rows) for (const c of r) if (c !== '.' && c !== ' ' && !m.tiles.legend[c]) out.push(`tiles: '${c}' is not in the legend`)
  }
  return [...new Set(out)]
}
