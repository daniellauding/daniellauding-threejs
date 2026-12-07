import type { MapDef, Piece, PickupSpot, Terrain, XZ, Rect } from '../format'
import { withModel, logPiece } from '../assets/catalog.ts'
import { terrainGrid, toPath } from '../shared.ts'

/**
 * Sommardal: a large summer valley for two teams, 200 × 200 m (Longshot is 120 × 24),
 * the first map on terrain (format v2 `terrain`, `extent: 'large'`). Team A starts in
 * the south, team B in the north.
 *
 *   Ån         a river winds west → east north of the village: the road bridge at
 *              mid, a shallow ford in the west (Vadet), the railway bridge in the east.
 *   Byn        the village in the middle: falu-red wooden houses round a green with
 *              the control ring, a barn, a wooden lookout tower (Tornet) with a ladder.
 *   Stationen  the railway runs south-west → north-east south of the village: a
 *              station, freight wagons on the track (cover), a level crossing.
 *   Ängen      south-west meadow with a ring (A's near point): hay, stone walls, a barn.
 *   Bruket     north-east sawmill with a ring (B's near point): a shed, log piles.
 *   Kullen     A's sniper hill (south-east, 15 m up): rocks along the brow, a hunting
 *              stand; it looks over the village and the river (≈ 80–100 m).
 *   Utsikten   B's sniper hill (north-west), the same the other way.
 *   Klippan    a rocky knoll on the north bank over the ford; Stenhällen its twin on
 *              the south side by the railway.
 *
 * Vehicles: two jeeps and a quad at each base, a horse at each near point.
 * Sightlines stay within the railgun's 120 m (RAIL_RANGE). Everything solid is plain
 * kit/model collision; the hills, the river and the roads are the terrain.
 */

const SIZE: XZ = [200, 200]

// ---- the land
// (it runs on well past the edge, out of the valley, so it never ends in sight)
const river: XZ[] = [[-200, -2], [-135, -8], [-105, -14], [-78, -30], [-50, -34], [-22, -22], [0, -24], [22, -34], [48, -40], [75, -28], [100, -10], [135, -6], [200, 0]]
const mainRoad: XZ[] = [[0, -98], [0, -78], [2, -60], [-3, -44], [0, -38], [0, -10], [2, 6], [4, 22], [2, 50], [0, 78], [0, 98]]
// the railway crosses the river straight north → south (bridges are boxes: kept on the axes)
const rail: XZ[] = [[-135, 62], [-70, 46], [-20, 36], [30, 22], [64, 12], [86, 2], [86, -40], [105, -62], [135, -74]]
const roads: XZ[][] = [
  mainRoad,
  [[-2, 8], [-30, 30], [-58, 56], [-100, 84]], // village → Ängen
  [[0, -42], [30, -52], [52, -62], [100, -84]], // bridge north → Bruket
  [[8, 84], [36, 70], [56, 56]], // base A → Kullen
  [[-8, -84], [-36, -70], [-56, -56]], // base B → Utsikten
  [[-58, 56], [-74, 22], [-66, -12], [-64, -33], [-60, -56]], // west: Ängen → ford → Utsikten
  [[56, 56], [76, 24], [86, 6]], // east: Kullen → the railway bridge's south end
  [[86, -44], [72, -54], [52, -62]], // the railway bridge's north end → Bruket
]

const flats: Terrain['flats'] = [
  { id: 'base-a', rect: [-22, 78, 22, 98], y: 1.4, edge: 10 },
  { id: 'base-b', rect: [-22, -98, 22, -78], y: 1.4, edge: 10 },
  { id: 'village', rect: [-32, -9, 30, 28], y: 1.0, edge: 9 },
  { id: 'bridge-s', rect: [-4, -13, 4, -9], y: 1.1, edge: 5 },
  { id: 'bridge-n', rect: [-4, -40, 4, -36], y: 1.1, edge: 5 },
  { id: 'station', rect: [-24, 34, 4, 46], y: 1.2, edge: 6 },
  { id: 'angen', rect: [-72, 48, -46, 70], y: 1.6, edge: 10 },
  { id: 'bruket', rect: [44, -74, 72, -52], y: 1.6, edge: 10 },
  { id: 'railbridge-s', rect: [82, -3, 90, 3], y: 1.6, edge: 5 },
  { id: 'railbridge-n', rect: [82, -41, 90, -35], y: 1.6, edge: 5 },
]

const terrain: Terrain = {
  cell: 2,
  base: 1,
  noise: { amp: 1.6, scale: 38, seed: 4 },
  hills: [
    { id: 'kullen', at: [62, 56], radius: 34, height: 15, top: 0.2 },
    { id: 'utsikten', at: [-62, -60], radius: 34, height: 15, top: 0.2 },
    { id: 'klippan', at: [-34, -52], radius: 15, height: 6, top: 0.15 },
    { id: 'stenhallen', at: [36, 50], radius: 15, height: 6, top: 0.15 },
    { at: [-86, 22], radius: 26, height: 8 },
    { at: [86, -22], radius: 22, height: 6 },
    { at: [-40, 88], radius: 24, height: 5 },
    { at: [40, -88], radius: 24, height: 5 },
  ],
  flats,
  rivers: [{
    id: 'an', path: river, width: 13, depth: 2.6, bank: 9, water: -0.4,
    // the ford in the west: knee-deep for a stretch
    depths: [2.6, 2.6, 2.6, 0.9, 0.9, 2.6, 2.6, 2.6, 2.6, 2.6, 2.6, 2.6, 2.6],
  }],
  roads: [
    ...roads.map((path, i) => ({ id: `road-${i}`, path, width: i === 0 ? 4.6 : 3.6 })),
    { id: 'railway', path: rail, width: 3.4, kind: 'rail' as const },
  ],
  rim: { rise: 22, width: 50 },
  margin: 70,
  rings: [
    { id: 'ring-byn', at: [-9, 8], radius: 8 },
    { id: 'ring-angen', at: [-58, 60], radius: 10 },
    { id: 'ring-bruket', at: [58, -62], radius: 10 },
  ],
}

/** The ground's height here (map metres, on the ground mesh) — for things that stand on something on the ground */
const grid = terrainGrid({ terrain, size: SIZE })!
const gy = (x: number, z: number) => grid.at(x, z)
/** A rotation (degrees, clockwise from north) that lays a piece's local x along a direction */
const along = (dx: number, dz: number) => (Math.atan2(dz, dx) * 180) / Math.PI

// ---- the village
const RED = '#9b3426'
const house = (id: string, at: XZ, size: XZ, door: 'n' | 'e' | 's' | 'w', windows: Array<'n' | 'e' | 's' | 'w'>, height = 2.6): Piece =>
  ({ id, type: 'shack', at, size, door, windows, height, color: RED })
const village: Piece[] = [
  house('house-1', [-12, -4], [7, 5], 's', ['e', 'w', 'n']),
  house('house-2', [12, -3], [6, 5], 's', ['w', 'n']),
  house('house-3', [-19, 18], [6, 5], 'e', ['n', 's']),
  house('house-4', [17, 17], [7, 5], 'w', ['n', 's', 'e']),
  house('house-5', [-26, 3], [5, 4], 'e', ['n']),
  house('house-6', [26, 5], [5, 4], 'w', ['s']),
  house('house-7', [-6, 22], [5, 4], 'n', ['e']),
  { id: 'barn', type: 'shack', at: [21, -14], size: [9, 6], height: 3.4, door: 'w', windows: ['s'], color: '#7d2a22' },
  // the lookout tower (Tornet): a deck on legs 7 m up, a ladder on its south face
  { id: 'tower', type: 'platform', at: [8, 9], size: [3, 3], height: 7, under: 'legs', surface: 'wood', color: 'wood' },
  { id: 'tower-ladder', type: 'ladder', at: [8, 10.6], height: 7, dir: 'n' },
  // a board behind the ladder (the deck is on legs: something to climb against)
  { type: 'block', at: [8, 10.42], size: [1.1, 7, 0.12], color: 'woodDark' },
  { type: 'railing', at: [8, 7.55], y: gy(8, 9) + 7, len: 3 },
  { type: 'railing', at: [6.55, 9], y: gy(8, 9) + 7, len: 3, rot: 90 },
  { type: 'railing', at: [9.45, 9], y: gy(8, 9) + 7, len: 3, rot: 90 },
  { type: 'railing', at: [7.0, 10.45], y: gy(8, 9) + 7, len: 0.9 },
  { type: 'railing', at: [9.1, 10.45], y: gy(8, 9) + 7, len: 0.7 },
  { id: 'tower-roof', type: 'roof', at: [8, 9], y: gy(8, 9) + 9.2, size: [3.6, 3.6], kind: 'gable', rise: 1.0 },
  ...[[6.7, 7.7], [9.3, 7.7], [6.7, 10.3], [9.3, 10.3]].map(([x, z]): Piece => ({ type: 'pillar', at: [x, z], y: gy(8, 9) + 7, height: 2.2, size: 0.14 })),
  // the road bridge over the river (Bron), its deck 1.3 m up, level with its ends
  { id: 'bridge', type: 'bridge', at: [0, -24], y: 0, len: 28, width: 5, height: 1.3, rot: 90 },
  // fences, crates, a well, lamps
  { type: 'railing', at: [-16, -9], len: 6 },
  { type: 'railing', at: [16, -8.5], len: 6 },
  { type: 'railing', at: [-23, 12], len: 6, rot: 90 },
  { type: 'railing', at: [23, 11], len: 6, rot: 90 },
  { type: 'crate', at: [15.5, -10.5] },
  { type: 'crate', at: [16.6, -10.2], size: 0.9, rot: 20 },
  withModel('barrel', { type: 'barrel', at: [-8.5, -6.8] }),
  withModel('barrel', { type: 'barrel', at: [-9.3, -7.4] }),
  { id: 'well', type: 'pillar', at: [-9, 8], height: 0.8, size: 1.4, round: true, color: 'rock' },
  { type: 'lamp', at: [3.5, -6], rot: 90 },
  { type: 'lamp', at: [-1.5, 14], rot: 270 },
  // low stone walls (stengärdsgårdar) along the road south of the village: cover
  { type: 'block', at: [-4.5, 34], size: [0.7, 0.9, 10], color: 'rock' },
  { type: 'block', at: [8.5, 40], size: [0.7, 0.9, 12], color: 'rock' },
]

// ---- the station and the railway
const railDir = (i: number) => along(rail[i + 1][0] - rail[i][0], rail[i + 1][1] - rail[i][1])
const onRail = (i: number, t: number): XZ => [rail[i][0] + (rail[i + 1][0] - rail[i][0]) * t, rail[i][1] + (rail[i + 1][1] - rail[i][1]) * t]
// a freight wagon in three short boxes along the track (a turned box collides as its
// axis-aligned bounds: short ones stay close to what you see)
const wagon = (id: string, i: number, t: number, color: string): Piece[] => {
  const rot = railDir(i)
  const L = Math.hypot(rail[i + 1][0] - rail[i][0], rail[i + 1][1] - rail[i][1])
  return [-2.7, 0, 2.7].flatMap((o, k): Piece[] => {
    const at = onRail(i, t + o / L)
    return [
      { id: k === 1 ? id : undefined, type: 'block', at, y: gy(...at) + 0.7, size: [2.72, 2.4, 2.6], rot, color },
      { type: 'block', at, y: gy(...at) + 0.25, size: [2.2, 0.45, 1.8], rot, color: '#2a2a30' },
    ]
  })
}
const station: Piece[] = [
  { id: 'station', type: 'shack', at: [-10, 42], size: [9, 5], height: 3, door: 'n', windows: ['e', 'w'], color: '#c9a64a' },
  { id: 'platform', type: 'platform', at: [-10, 37.3], size: [10, 2], height: 0.6, surface: 'concrete' },
  ...wagon('wagon-1', 2, 0.75, '#7d3b2a'),
  ...wagon('wagon-2', 2, 0.93, '#4a5a6a'),
  ...wagon('wagon-3', 3, 0.3, '#7d3b2a'),
  // the railway bridge over the river (Järnvägsbron), rails along its deck
  { id: 'rail-bridge', type: 'bridge', at: [86, -19], y: 0, len: 34, width: 4.4, height: 1.8, rot: 90 },
  { type: 'block', at: [85.28, -19], y: 1.8, size: [0.08, 0.12, 34], color: 'metal' },
  { type: 'block', at: [86.72, -19], y: 1.8, size: [0.08, 0.12, 34], color: 'metal' },
]

// ---- Ängen (south-west meadow) and Bruket (north-east sawmill)
const hay = (at: XZ): Piece => ({ type: 'crate', at, size: 1.3, color: '#d6be72' })
const angen: Piece[] = [
  { id: 'angen-barn', type: 'shack', at: [-70, 66], size: [7, 6], height: 3, door: 'e', windows: ['n'], color: RED },
  hay([-52, 52]), hay([-50.6, 52.4]), hay([-51.4, 53.6]), hay([-64, 50]), hay([-48, 64]), hay([-49.3, 64.6]),
  { type: 'block', at: [-46, 58], size: [0.7, 0.9, 14], color: 'rock' },
  { type: 'block', at: [-60, 72], size: [18, 0.9, 0.7], color: 'rock' },
  { type: 'block', at: [-72, 50], size: [0.7, 0.9, 10], color: 'rock' },
  withModel('tree-round', { type: 'tree', kind: 'round', at: [-56, 63], height: 9 }),
]
const bruket: Piece[] = [
  { id: 'sawmill', type: 'shack', at: [66, -70], size: [10, 6], height: 3.4, door: 'w', windows: ['n', 's'], color: '#8a6a44' },
  logPiece({ type: 'block', at: [52, -52], size: [6, 0.5, 0.5] }),
  logPiece({ type: 'block', at: [52, -51.4], size: [6, 0.5, 0.5] }),
  logPiece({ type: 'block', at: [52, -51.7], y: gy(52, -52) + 0.45, size: [6, 0.5, 0.5] }),
  logPiece({ type: 'block', at: [64, -56], size: [0.5, 0.5, 6] }),
  logPiece({ type: 'block', at: [64.6, -56], size: [0.5, 0.5, 6] }),
  { type: 'crate', at: [48, -66], size: 1.4, color: 'wood' },
  { type: 'crate', at: [49.5, -66.5], size: 1.2, color: 'wood' },
  { type: 'block', at: [70, -58], size: [0.7, 0.9, 10], color: 'rock' },
  { type: 'block', at: [58, -48], size: [14, 0.9, 0.7], color: 'rock' },
]

// ---- sniper hills: rocks along the brow, a hunting stand (4 m deck, ladder)
/** Where a hill's hunting stand stands (on whole metres, behind the brow) */
function standOf(c: XZ, toward: XZ): XZ {
  const L = Math.hypot(toward[0], toward[1])
  const fx = toward[0] / L, fz = toward[1] / L
  return [Math.round(c[0] - fx * 1 - fz * 2), Math.round(c[1] - fz * 1 + fx * 2)]
}
function sniperHill(c: XZ, toward: XZ, tag: string): Piece[] {
  const [cx, cz] = c
  const L = Math.hypot(toward[0], toward[1])
  const fx = toward[0] / L, fz = toward[1] / L
  const sx = -fz, sz = fx
  const out: Piece[] = []
  // the brow, 6 m out toward the valley: three big rocks with gaps to shoot through
  for (const [s, size] of [[-5.5, 3.6], [0, 2.6], [5.5, 3.8]] as const) {
    out.push(withModel('rock-moss', { type: 'rock', at: [cx + fx * 6 + sx * s, cz + fz * 6 + sz * s], size, seed: Math.round(cx * 7 + s * 13) }))
  }
  out.push(withModel('rock-b', { type: 'rock', at: [cx - fx * 4 + sx * 7, cz - fz * 4 + sz * 7], size: 4.5, seed: 11 }))
  out.push(withModel('rock-b', { type: 'rock', at: [cx - fx * 3 - sx * 8, cz - fz * 3 - sz * 8], size: 3.4, seed: 23 }))
  // the hunting stand behind the brow (on the axes: a turned deck would collide wider than it looks)
  const st = standOf(c, toward)
  const top = gy(...st) + 4
  const north = fz < 0 // the valley is to the north: railings north and on the valley's side, ladder south
  const side = fx < 0 ? -1 : 1
  out.push({ id: `stand-${tag}`, type: 'platform', at: st, size: [2.6, 2.6], height: 4, under: 'legs', surface: 'wood', color: 'wood' })
  out.push({ id: `stand-ladder-${tag}`, type: 'ladder', at: [st[0], st[1] + (north ? 1.38 : -1.38)], y: gy(...st), height: 4, dir: north ? 'n' : 's' })
  out.push({ type: 'block', at: [st[0], st[1] + (north ? 1.2 : -1.2)], y: gy(...st), size: [1.1, 4, 0.12], color: 'woodDark' })
  out.push({ type: 'railing', at: [st[0], st[1] + (north ? -1.25 : 1.25)], y: top, len: 2.6 })
  out.push({ type: 'railing', at: [st[0] + side * 1.25, st[1]], y: top, len: 2.6, rot: 90 })
  return out
}

// ---- Klippan and Stenhällen: rocky knolls with a ledge
const knoll = (c: XZ, seed: number): Piece[] => [
  withModel('rock-b', { type: 'rock', at: [c[0] - 4, c[1] + 2], size: 5, seed }),
  withModel('rock-moss', { type: 'rock', at: [c[0] + 3, c[1] - 1], size: 4, seed: seed + 1 }),
  withModel('rock-b', { type: 'rock', at: [c[0] + 1, c[1] + 5], size: 3, seed: seed + 2 }),
  withModel('rock-moss', { type: 'rock', at: [c[0] - 7, c[1] - 4], size: 3.4, seed: seed + 3 }),
]

// ---- the bases: a camp each (tents, sandbags, a flag), mirrored north ↔ south
function base(team: 'a' | 'b'): Piece[] {
  const s = team === 'a' ? 1 : -1
  const col = team === 'a' ? 'teamA' : 'teamB'
  const z = (v: number) => v * s
  return [
    { id: `tent-${team}-1`, type: 'shack', at: [-14, z(90)], size: [5, 4], height: 2.2, door: s > 0 ? 'n' : 's', color: '#8a8a6a' },
    { id: `tent-${team}-2`, type: 'shack', at: [14, z(90)], size: [5, 4], height: 2.2, door: s > 0 ? 'n' : 's', color: '#8a8a6a' },
    withModel('sandbags', { type: 'sandbags', at: [-8, z(80)], len: 4 }),
    withModel('sandbags', { type: 'sandbags', at: [8, z(80)], len: 4 }),
    { type: 'pillar', at: [0, z(93)], height: 7, size: 0.14, color: 'metal' },
    { type: 'block', at: [0.7, z(93)], y: gy(0, z(93)) + 5.9, size: [1.3, 0.9, 0.06], color: col },
    { type: 'floor', at: [0, z(88)], size: [10, 6], surface: 'concrete', color: col },
    { type: 'crate', at: [-19, z(84)] }, { type: 'crate', at: [19, z(84)] },
  ]
}

// ---- jumps for the vehicles: kickers with open ground beyond (a jeep at speed flies ~25 m off one)
// beside the road out of base A, towards Bruket from base B, a rock slab west of the station and one east of the village
const jumps: Piece[] = [
  { id: 'jump-a', type: 'ramp', at: [4, 60], size: [3.4, 6], height: 1.6, dir: 'n', surface: 'dirt' },
  { id: 'jump-b', type: 'ramp', at: [20, -61], size: [3.4, 6], height: 1.6, dir: 'e', surface: 'dirt' },
  { id: 'jump-station', type: 'ramp', at: [-24, 42], size: [3.4, 6], height: 1.6, dir: 'w', surface: 'rock' },
  { id: 'jump-east', type: 'ramp', at: [65, 11], size: [3.4, 6], height: 1.6, dir: 'n', surface: 'rock' },
]

// ---- woods: deterministic clusters, kept off the roads, the river, the village and the rings
let seed = 20261207
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const keepOut: Rect[] = [[-34, -12, 32, 30], [-24, 76, 24, 100], [-24, -100, 24, -76], [-26, 32, 6, 48], [-74, 46, -44, 72], [42, -76, 74, -50]]
function clear(x: number, z: number, r: number) {
  if (Math.abs(x) > SIZE[0] / 2 - 3 || Math.abs(z) > SIZE[1] / 2 - 3) return false
  if (toPath(river, x, z).d < 6.5 + 4 + r) return false
  if (toPath(rail, x, z).d < 4 + r) return false
  for (const rd of roads) if (toPath(rd, x, z).d < 3.5 + r) return false
  for (const k of keepOut) if (x > k[0] - r && x < k[2] + r && z > k[1] - r && z < k[3] + r) return false
  for (const ring of terrain.rings ?? []) if (Math.hypot(x - ring.at[0], z - ring.at[1]) < ring.radius + 2 + r) return false
  return true
}
const trees: Piece[] = []
const placed: XZ[] = []
function grove(c: XZ, radius: number, n: number, kinds: Array<'pine' | 'pine-b' | 'round' | 'palm'>) {
  for (let k = 0, tries = 0; k < n && tries < n * 12; tries++) {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * radius
    const x = c[0] + Math.cos(a) * d, z = c[1] + Math.sin(a) * d
    if (!clear(x, z, 0.8) || placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < 3.2)) continue
    placed.push([x, z])
    const kind = kinds[Math.floor(rnd() * kinds.length)]
    const height = (kind === 'round' ? 6 : kind === 'palm' ? 7 : 8) + rnd() * 4
    const at: XZ = [+x.toFixed(1), +z.toFixed(1)]
    // the kit's own low-poly trees (≈ 60 triangles, merged per material and tile): the CC0
    // models are 10–25 times that, so they are kept for a few trees people stand next to
    trees.push({ type: 'tree', kind: kind === 'pine-b' ? 'pine' : kind, at, height })
    k++
  }
}
grove([-88, -2], 18, 30, ['pine', 'pine-b'])
grove([84, 34], 16, 24, ['pine', 'pine-b', 'round'])
grove([-36, -80], 16, 20, ['pine', 'pine-b'])
grove([40, -84], 14, 16, ['pine', 'round'])
grove([36, 84], 16, 20, ['pine', 'pine-b'])
grove([-40, 84], 14, 16, ['pine', 'round'])
// the sniper hills keep their brows clear: trees on the back slopes only
grove([-76, -72], 12, 10, ['pine'])
grove([76, 68], 12, 10, ['pine'])
grove([-30, -2], 30, 14, ['round'])
grove([30, 8], 30, 14, ['round'])
// a few CC0 trees by the village and the meadow (InstancedMesh per model)
for (const [x, z, h] of [[-24, -8, 8], [24, -6, 7.5], [-14, 27, 7], [28, 14, 8], [-30, 22, 7.5], [-44, 62, 8], [46, -50, 8]] as const) {
  trees.push(withModel('tree-round', { type: 'tree', kind: 'round', at: [x, z], height: h }))
}
grove([-44, -16], 10, 4, ['palm'])
grove([40, -22], 10, 4, ['palm'])
grove([0, 64], 26, 12, ['round', 'pine'])
grove([0, -66], 26, 12, ['round', 'pine'])
grove([-80, 70], 16, 10, ['pine', 'round'])
grove([80, -66], 16, 10, ['pine', 'round'])

const scatter: Piece[] = []
for (let k = 0, tries = 0; k < 70 && tries < 800; tries++) {
  const x = (rnd() - 0.5) * 190, z = (rnd() - 0.5) * 190
  if (!clear(x, z, 1)) continue
  k++
  if (k % 3 === 0) scatter.push(withModel(k % 2 ? 'rock-moss' : 'rock-b', { type: 'rock', at: [+x.toFixed(1), +z.toFixed(1)], size: 1.4 + rnd() * 2.2, seed: k }))
  else scatter.push(withModel(k % 4 ? 'bush' : 'bush-berries', { type: 'bush', at: [+x.toFixed(1), +z.toFixed(1)], size: 1.2 + rnd() * 1.2 }))
}
// cover along the main road between the bases and the village: rocks and bushes by the verge
for (const [x, z, s] of [[-6, 62, 2.2], [6, 70, 1.8], [-6, -56, 2.2], [7, -70, 1.8], [-7, 50, 1.6], [6, -50, 1.6]] as const) {
  scatter.push(withModel('rock-moss', { type: 'rock', at: [x, z], size: s, seed: Math.round(x * 3 + z) }))
}

const pickups: PickupSpot[] = [
  { kind: 'weapon', weapon: 'mg', at: [-9, 12] },
  { kind: 'weapon', weapon: 'rl', at: [21, -10.5] },
  { kind: 'health', at: [-58, 60] },
  { kind: 'health', at: [58, -62] },
  { kind: 'health', at: [-12, 0] },
  { kind: 'health', at: [12, 2] },
  { kind: 'ammo', weapon: 'mg', at: [-6, 84] },
  { kind: 'ammo', weapon: 'mg', at: [6, -84] },
  { kind: 'weapon', weapon: 'gr', at: [-10, 38] },
  { kind: 'health', at: [62, 52] },
  { kind: 'health', at: [-62, -56] },
  // sniper rifles: up on each hill's hunting stand and on the village lookout tower (Tornet);
  // rounds on each hill's top
  ...([[[62, 56], [-1, -0.75]], [[-62, -60], [1, 0.75]]] as Array<[XZ, XZ]>).flatMap(([c, toward]): PickupSpot[] => {
    const st = standOf(c, toward)
    return [
      { kind: 'weapon', weapon: 'sn', at: st, y: gy(...st) + 4, respawn: 30 },
      { kind: 'ammo', weapon: 'sn', at: c, respawn: 20 },
    ]
  }),
  { kind: 'weapon', weapon: 'sn', at: [8, 9], y: gy(8, 9) + 7, respawn: 30 },
]

const map: MapDef = {
  format: 'gubbe-map',
  version: 2,
  mode: 'teams',
  extent: 'large',
  id: 'sommardal',
  name: 'Sommardal',
  description: 'Large summer valley, 200 × 200 m: a river, a village with a lookout tower, a railway, two sniper hills, jeeps and quads.',
  size: SIZE,
  atmosphere: { sky: 'noon', fog: 0.0036, sun: [0.55, 0.85, 0.35] },
  palette: { grass: '#79a64f', leaf: '#5f9a3f', leafDark: '#3f7a33', water: '#3a9fc0', dirt: '#a08a62' },
  ground: { surface: 'grass', outside: 'none' },
  terrain,
  border: { color: '#d8342c' },
  backdrop: { mountains: 28, height: 85, seed: 5 },
  pieces: [
    ...village,
    ...station,
    ...angen,
    ...bruket,
    ...sniperHill([62, 56], [-1, -0.75], 'kullen'),
    ...sniperHill([-62, -60], [1, 0.75], 'utsikten'),
    ...knoll([-34, -52], 31),
    ...knoll([36, 50], 41),
    ...base('a'),
    ...base('b'),
    ...jumps,
    ...trees,
    ...scatter,
  ],
  spawns: [
    ...[[-8, 86], [-3, 88], [3, 88], [8, 86], [-5, 92], [5, 92]].map(([x, z]) => ({ team: 'a' as const, at: [x, z] as XZ, yaw: 0 })),
    ...[[-8, -86], [-3, -88], [3, -88], [8, -86], [-5, -92], [5, -92]].map(([x, z]) => ({ team: 'b' as const, at: [x, z] as XZ, yaw: 180 })),
  ],
  pickups,
  horses: [{ at: [-64, 58], yaw: 60 }, { at: [64, -60], yaw: 240 }],
  vehicles: [
    { at: [-6, 96], yaw: 0, kind: 'jeep' }, { at: [6, 96], yaw: 0, kind: 'jeep' }, { at: [18, 95], yaw: 330, kind: 'quad' },
    { at: [6, -96], yaw: 180, kind: 'jeep' }, { at: [-6, -96], yaw: 180, kind: 'jeep' }, { at: [-18, -95], yaw: 150, kind: 'quad' },
  ],
  zones: [
    { name: 'Bas A', rect: [-24, 76, 24, 100] },
    { name: 'Bas B', rect: [-24, -100, 24, -76] },
    { name: 'Tornet', rect: [5, 6, 11, 12] },
    { name: 'Bron', rect: [-4, -40, 4, -9] },
    { name: 'Byn', rect: [-32, -10, 30, 28] },
    { name: 'Stationen', rect: [-26, 30, 8, 48] },
    { name: 'Ängen', rect: [-74, 46, -44, 74] },
    { name: 'Bruket', rect: [44, -76, 74, -48] },
    { name: 'Kullen', rect: [44, 38, 82, 74] },
    { name: 'Utsikten', rect: [-82, -78, -44, -42] },
    { name: 'Vadet', rect: [-80, -42, -48, -22] },
    { name: 'Järnvägsbron', rect: [74, -36, 102, 0] },
    { name: 'Klippan', rect: [-46, -62, -22, -42] },
    { name: 'Stenhällen', rect: [24, 40, 48, 60] },
  ],
}

export default map
