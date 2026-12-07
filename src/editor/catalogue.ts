import type { MapDef, Piece, PieceType, XZ, PickupSpot, Team, Surface, SkyPreset, Dir } from '../maps/format'
import { MAP_FORMAT, MAP_VERSION } from '../maps/format'
import { SURFACES, SKIES } from '../maps/palette'
import { MODELS, withModel } from '../maps/assets/catalog'
import type { Kind } from './model'

/**
 * What you can place: every kit piece (with a few handy variants) and the
 * map's markers. Pieces are plain templates; `make()` drops one at a spot.
 */

export interface Entry {
  key: string
  name: string
  group: 'Structure' | 'Cover' | 'Nature' | 'Props' | 'Gameplay' | 'Markers' | 'Volumes'
  kind: Kind
  tags: string
  /** Kit piece template (at is filled in on placement) */
  piece?: Omit<Piece, 'at'>
  make: (at: XZ, extra?: { team?: Team }) => unknown
  /** Volumes are drawn as a rectangle */
  rect?: boolean
}

const P = (key: string, name: string, group: Entry['group'], piece: Record<string, unknown>, tags = ''): Entry => ({
  key, name, group, kind: 'piece', tags: `${piece.type} ${tags}`, piece: piece as Omit<Piece, 'at'>,
  make: (at) => {
    const p = { ...structuredClone(piece), at } as Piece & Record<string, unknown>
    // jump pads aim 6 m north and 3 m up from where they land
    if (p.type === 'jump-pad') p.to = [at[0], 3, at[1] - 6]
    return p
  },
})

/**
 * A bought-in CC0 model (src/maps/assets/catalog.ts) over the kit piece it stands in for:
 * the piece's collision either way, and the piece is what shows if the model does not load.
 */
const M = (model: string, name: string, group: Entry['group'], piece: Record<string, unknown>, tags = ''): Entry => {
  const { at: _at, ...m } = withModel(model, { ...piece, at: [0, 0] } as Piece) as Piece & Record<string, unknown>
  return P(`model-${model}`, `${name} · model`, group, m, `model cc0 ${model} ${String(piece.type)} ${tags}`)
}

/** One entry per model in the catalogue, with the kit piece the maps use under it */
const MODEL_ENTRIES: Entry[] = [
  M('sandbags', 'Sandbags', 'Cover', { type: 'sandbags', len: 3 }),
  M('sandbags-short', 'Short sandbags', 'Cover', { type: 'sandbags', len: 2 }),
  M('barrel', 'Barrel', 'Props', { type: 'barrel' }),
  M('suv', 'SUV', 'Props', { type: 'vehicle', kind: 'jeep' }, 'car jeep vehicle'),
  M('delivery', 'Delivery truck', 'Props', { type: 'vehicle', kind: 'truck' }, 'truck vehicle'),
  M('log', 'Log', 'Nature', { type: 'block', size: [1.6, 0.35, 0.4], surface: 'wood', color: 'trunk' }, 'wood'),
  M('pine', 'Pine', 'Nature', { type: 'tree', kind: 'pine', height: 6 }, 'tree'),
  M('pine-b', 'Pine (snowy)', 'Nature', { type: 'tree', kind: 'pine', height: 6 }, 'tree'),
  M('tree-round', 'Round tree', 'Nature', { type: 'tree', kind: 'round', height: 5 }, 'tree'),
  M('tree-dead', 'Dead tree', 'Nature', { type: 'tree', kind: 'dead', height: 5 }, 'tree'),
  M('rock-moss', 'Mossy rock', 'Nature', { type: 'rock', size: 1.6 }, 'stone boulder'),
  M('rock-b', 'Rock', 'Nature', { type: 'rock', size: 1.6 }, 'stone boulder'),
  M('bush', 'Bush', 'Nature', { type: 'bush', size: 1.2 }, 'shrub'),
  M('bush-berries', 'Berry bush', 'Nature', { type: 'bush', size: 1.2 }, 'shrub'),
]
// a model added to the catalogue without an entry here still shows (as a plain model, its own box)
for (const id of Object.keys(MODELS)) {
  if (!MODEL_ENTRIES.some((e) => e.key === `model-${id}`)) MODEL_ENTRIES.push(P(`model-${id}`, `${id} · model`, 'Props', { type: 'model', model: id }, `model cc0 ${id}`))
}

export const CATALOGUE: Entry[] = [
  P('block', 'Block', 'Structure', { type: 'block', size: [4, 3, 0.6] }, 'box wall outer'),
  P('floor', 'Floor', 'Structure', { type: 'floor', size: [4, 4], surface: 'concrete' }, 'tile slab'),
  P('wall', 'Wall', 'Structure', { type: 'wall', len: 4 }),
  P('wall-window', 'Wall · window', 'Structure', { type: 'wall', len: 4, variant: 'window' }),
  P('wall-door', 'Wall · door', 'Structure', { type: 'wall', len: 4, variant: 'door' }),
  P('wall-half', 'Half wall', 'Cover', { type: 'wall', len: 3, variant: 'half' }, 'cover'),
  P('ramp', 'Ramp', 'Structure', { type: 'ramp', size: [3, 5], height: 2, dir: 'n' }, 'slope'),
  P('stairs', 'Stairs', 'Structure', { type: 'stairs', size: [2, 4], height: 2, dir: 'n' }, 'steps'),
  P('pillar', 'Pillar', 'Structure', { type: 'pillar', height: 3 }, 'column'),
  P('pillar-round', 'Round pillar', 'Structure', { type: 'pillar', height: 3, round: true }, 'column'),
  P('platform', 'Platform', 'Structure', { type: 'platform', size: [4, 4], height: 1.6 }, 'deck'),
  P('platform-legs', 'Platform · legs', 'Structure', { type: 'platform', size: [4, 4], height: 2.4, under: 'legs', surface: 'grate' }, 'deck catwalk'),
  P('bridge', 'Bridge', 'Structure', { type: 'bridge', len: 8, height: 2 }, 'deck'),
  P('railing', 'Railing', 'Structure', { type: 'railing', len: 4 }, 'fence'),
  P('roof', 'Roof', 'Structure', { type: 'roof', size: [4, 4], kind: 'gable' }),
  P('tunnel', 'Tunnel', 'Structure', { type: 'tunnel', len: 8 }, 'underpass culvert'),
  P('shack', 'Shack', 'Structure', { type: 'shack', size: [4, 5], door: 's', windows: ['e', 'w'] }, 'hut house building'),
  P('crate', 'Crate', 'Cover', { type: 'crate' }, 'box'),
  P('crate-small', 'Small crate', 'Cover', { type: 'crate', size: 0.9 }, 'box'),
  P('sandbags', 'Sandbags', 'Cover', { type: 'sandbags', len: 3 }),
  P('barrel', 'Barrel', 'Props', { type: 'barrel' }),
  P('barrel-x', 'Explosive barrel', 'Props', { type: 'barrel', explosive: true }),
  P('lamp', 'Lamp', 'Props', { type: 'lamp' }, 'light post'),
  P('jeep', 'Jeep', 'Props', { type: 'vehicle', kind: 'jeep' }, 'car vehicle'),
  P('truck', 'Truck', 'Props', { type: 'vehicle', kind: 'truck' }, 'vehicle'),
  P('pine', 'Pine', 'Nature', { type: 'tree', kind: 'pine' }, 'tree'),
  P('tree-round', 'Round tree', 'Nature', { type: 'tree', kind: 'round' }, 'tree'),
  P('tree-dead', 'Dead tree', 'Nature', { type: 'tree', kind: 'dead' }, 'tree'),
  P('rock', 'Rock', 'Nature', { type: 'rock' }, 'stone boulder'),
  P('bush', 'Bush', 'Nature', { type: 'bush' }, 'shrub'),
  P('jump-pad', 'Jump pad', 'Gameplay', { type: 'jump-pad', to: [0, 3, -6] }, 'launch'),
  P('ladder', 'Ladder', 'Gameplay', { type: 'ladder', height: 2.4, dir: 'n' }, 'climb'),
  P('spikes', 'Spike trap', 'Gameplay', { type: 'trap', kind: 'spikes', size: [2, 2] }, 'trap hazard kill'),
  P('fire', 'Fire trap', 'Gameplay', { type: 'trap', kind: 'fire', size: [2, 2], cycle: [2, 3] }, 'trap hazard burn'),
  ...MODEL_ENTRIES,

  ...(['a', 'b', 'ffa'] as Team[]).map((team): Entry => ({
    key: `spawn-${team}`, name: `Spawn ${team === 'ffa' ? 'FFA' : team.toUpperCase()}`, group: 'Markers', kind: 'spawn', tags: 'spawn player start team',
    make: (at) => ({ team, at, yaw: team === 'b' ? 180 : 0 }),
  })),
  ...(['mg', 'rl', 'gr', 'sn'] as const).flatMap((w): Entry[] => [
    { key: `weapon-${w}`, name: `Weapon ${w.toUpperCase()}`, group: 'Markers', kind: 'pickup', tags: 'pickup weapon gun', make: (at): PickupSpot => ({ kind: 'weapon', weapon: w, at }) },
    { key: `ammo-${w}`, name: `Ammo ${w.toUpperCase()}`, group: 'Markers', kind: 'pickup', tags: 'pickup ammo', make: (at): PickupSpot => ({ kind: 'ammo', weapon: w, at }) },
  ]),
  { key: 'health', name: 'Health', group: 'Markers', kind: 'pickup', tags: 'pickup health medkit', make: (at): PickupSpot => ({ kind: 'health', at }) },
  { key: 'horse', name: 'Horse', group: 'Markers', kind: 'horse', tags: 'horse mount ride', make: (at) => ({ at, yaw: 0 }) },
  { key: 'water', name: 'Water', group: 'Volumes', kind: 'water', rect: true, tags: 'water pool river', make: (at) => ({ rect: [at[0] - 2, at[1] - 2, at[0] + 2, at[1] + 2], top: 0.3, bottom: 0 }) },
  { key: 'kill', name: 'Kill volume', group: 'Volumes', kind: 'kill', rect: true, tags: 'kill pit death trap', make: (at) => ({ rect: [at[0] - 2, at[1] - 2, at[0] + 2, at[1] + 2], y0: -5, y1: 0.2 }) },
  { key: 'zone', name: 'Zone (callout)', group: 'Volumes', kind: 'zone', rect: true, tags: 'zone callout name area', make: (at) => ({ name: 'Zone', rect: [at[0] - 4, at[1] - 4, at[0] + 4, at[1] + 4] }) },
]

export const PIECE_TYPES: PieceType[] = [...new Set(CATALOGUE.flatMap((e) => (e.piece ? [e.piece.type] : [])))]
export const SURFACE_LIST = Object.keys(SURFACES) as Surface[]
export const SKY_LIST = [...Object.keys(SKIES), 'playground'] as SkyPreset[]
export const DIR_LIST: Dir[] = ['n', 'e', 's', 'w']

/** Tile characters: the map's legend first, then one letter per surface */
const PREFERRED: Record<Surface, string> = { grass: 'g', concrete: 'c', sand: 's', grate: 'm', dirt: 'd', wood: 'w', tiles: 't', asphalt: 'a', rock: 'r', snow: 'n' }
export function tileChar(def: MapDef, s: Surface): string {
  const legend = def.tiles?.legend ?? {}
  const have = Object.entries(legend).find(([, v]) => v === s)
  if (have) return have[0]
  let c = PREFERRED[s]
  for (const alt of `${c}${s.toUpperCase()}abcdefghijklmnopqrstuvwxyz0123456789`) if (!legend[alt] && alt !== '.' && alt !== ' ') { c = alt; break }
  return c
}

export function newMap(opts: { id?: string; name?: string; size?: [number, number]; sky?: SkyPreset; surface?: Surface; outside?: Surface | 'hills' | 'none'; palette?: Record<string, string> } = {}): MapDef {
  const [w, d] = opts.size ?? [40, 40]
  const def: MapDef = {
    format: MAP_FORMAT, version: MAP_VERSION,
    id: opts.id ?? 'new-map', name: opts.name ?? 'New map',
    size: [w, d],
    atmosphere: { sky: opts.sky ?? 'noon' },
    ground: { surface: opts.surface ?? 'concrete', outside: opts.outside ?? 'hills' },
    pieces: [
      { type: 'block', at: [0, -d / 2 + 0.3], size: [w, 4, 0.6], color: 'concreteDark' },
      { type: 'block', at: [0, d / 2 - 0.3], size: [w, 4, 0.6], color: 'concreteDark' },
      { type: 'block', at: [-w / 2 + 0.3, 0], size: [0.6, 4, d], color: 'concreteDark' },
      { type: 'block', at: [w / 2 - 0.3, 0], size: [0.6, 4, d], color: 'concreteDark' },
    ],
    spawns: [
      { team: 'a', at: [0, d / 2 - 3], yaw: 0 },
      { team: 'b', at: [0, -d / 2 + 3], yaw: 180 },
    ],
  }
  if (opts.palette && Object.keys(opts.palette).length) def.palette = opts.palette
  return def
}
