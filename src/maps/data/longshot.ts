import type { MapDef, Piece, PickupSpot, Team, XZ, Dir } from '../format'

/**
 * Longshot: a long, narrow 2-team sniper map, 120 × 24 m, laid out west ↔ east.
 * Team B starts west, team A east; the map is mirrored west ↔ east (x → −x).
 *
 *   Towers   each base has a 4 m tower: firing slits (window walls) toward the
 *            other tower, a team-coloured roof, stairs up the back, a ladder on
 *            the north face. The spawn pocket sits behind it, out of sight.
 *   Valley   the middle 12 m: sparse cover (sandbags, crates, rocks, a wrecked
 *            truck, a ruined wall, low walls); the line tower → tower is clear.
 *   Mid      a hut with windows east and west (forward position), low walls,
 *            the rocket launcher in the open in front of it.
 *   Ridge    the high route along the north edge: rock shelves 3.2 m up joined
 *            by rope bridges (MG on the middle bridge). Stairs from each base,
 *            a ramp and a jump pad up from the valley.
 *   Ditch    the low route along the south edge behind a bank, shallow water in
 *            the middle and an underpass (culvert) under mid (MG inside).
 *
 * Why 120 × 24 and east–west: maps sit at MAP_ANCHOR (62 m south of the world's
 * middle) and the world is a 95 m circle. North–south would reach 122 m from
 * the middle; east–west at 140 m the far corners would be 102 m out. At 120 × 24
 * the corners are 95.3 m out and the player (kept 0.4 m inside the edge) never
 * gets further than 94.7 m, so nothing changes in the world bound.
 * The format's size limit is per axis for this (MAP_MAX_SIZE, mapMaxWidth): ≤ 50 m deep,
 * as wide as the world's circle allows at that depth (120.9 m at 24 m deep).
 */

const FLIP: Record<Dir, Dir> = { n: 'n', s: 's', e: 'w', w: 'e' }
const mx = (p: XZ): XZ => [-p[0], p[1]]
const myaw = (deg: number) => (360 - deg) % 360

/** Team B's piece (west) → team A's (east) */
function mirrorX(p: Piece): Piece {
  const q = { ...p, at: mx(p.at) } as Piece & Record<string, unknown>
  if (p.rot !== undefined) q.rot = myaw(p.rot)
  if ('dir' in p && p.dir) q.dir = FLIP[p.dir]
  if (p.type === 'shack') {
    if (p.door) q.door = FLIP[p.door]
    if (p.windows) q.windows = p.windows.map((d) => FLIP[d])
  }
  if (p.type === 'jump-pad') q.to = [-p.to[0], p.to[1], p.to[2]]
  if (p.id) q.id = p.id.replace(/-b\b/, '-a')
  if (p.color === 'teamB') q.color = 'teamA'
  return q as Piece
}
const both = (list: Piece[]) => [...list, ...list.map(mirrorX)]
const bothPickups = (list: PickupSpot[]) => [...list, ...list.map((p) => ({ ...p, at: mx(p.at) }))]
type Spawn = { team: Team; at: XZ; y?: number; yaw: number }
const bothSpawns = (list: Spawn[]): Spawn[] => [...list, ...list.map((s) => ({ ...s, team: (s.team === 'b' ? 'a' : s.team) as Team, at: mx(s.at), yaw: myaw(s.yaw) }))]

// ---- heights
const TOWER = 4
const RIDGE = 3.2
const RZ = -8.9 // ridge line (z)
const DZ = 8.6 // ditch / underpass line (z)

// Tower B parapet (east edge, x = -47.15): slits in the middle three segments
const parapet: Piece[] = [-4, -2, 0, 2, 4].map((z) => ({
  type: 'wall', at: [-47.15, z], y: TOWER, len: 2, height: 2.6, rot: 90,
  variant: Math.abs(z) < 3 ? 'window' : 'plain', color: 'concreteDark',
}))

const half: Piece[] = [
  // ===== Base B (west) =====
  { id: 'tower-b', type: 'platform', at: [-49.5, 0], size: [5, 10], height: TOWER, surface: 'concrete' },
  ...parapet,
  { type: 'pillar', at: [-51.7, -4.7], y: TOWER, height: 2.6, size: 0.5 },
  { type: 'pillar', at: [-51.7, 4.7], y: TOWER, height: 2.6, size: 0.5 },
  { id: 'tower-roof-b', type: 'roof', at: [-49.5, 0], y: TOWER + 2.6, size: [5.8, 10.8], kind: 'flat', color: 'teamB' },
  // edges: railings (a gap on the north for the ladder, on the west for the stairs)
  { type: 'railing', at: [-51.15, -4.95], y: TOWER, len: 1.7 },
  { type: 'railing', at: [-48, -4.95], y: TOWER, len: 1.4 },
  { type: 'railing', at: [-49.5, 4.95], y: TOWER, len: 4.4 },
  { type: 'railing', at: [-51.95, -1.75], y: TOWER, len: 6.4, rot: 90 },
  { id: 'tower-stairs-b', type: 'stairs', at: [-54.8, 3], size: [3, 5.6], height: TOWER, dir: 'e' },
  { id: 'tower-ladder-b', type: 'ladder', at: [-49.5, -5.05], height: TOWER, dir: 's' },
  // team stripe on the tower's face, a team mat in the spawn pocket
  { type: 'block', at: [-46.95, 0], size: [0.12, 0.5, 10], y: 3.2, color: 'teamB' },
  { type: 'floor', at: [-56.5, -1.5], size: [4, 4], surface: 'concrete', color: 'teamB' },
  // spawn pocket: a wall to the north-west, crates by the south exit
  { type: 'wall', at: [-57.7, -6], len: 3.4, height: 3, color: 'concreteDark' },
  { type: 'crate', at: [-54.2, 6.6] },
  { type: 'crate', at: [-54.2, 6.6], y: 1.2, size: 0.9, rot: 20 },
  { type: 'barrel', at: [-59, -4.6] },
  { type: 'lamp', at: [-58.5, -1.5], rot: 90 },
  // the base front (x = -44): window walls with wide openings to the ridge and the ditch
  { type: 'wall', at: [-44, -10.5], len: 1.8, height: 3, rot: 90, variant: 'plain', color: 'concreteDark' },
  { type: 'wall', at: [-44, -5.9], len: 1.8, height: 3, rot: 90, variant: 'plain', color: 'concreteDark' },
  { type: 'wall', at: [-44, 6.9], len: 3, height: 3, rot: 90, variant: 'window', color: 'concreteDark' },
  { type: 'sandbags', at: [-45.2, 2.6], len: 2.4, rot: 90 },
  { type: 'lamp', at: [-44.6, -4.6], rot: 90 },
  { type: 'lamp', at: [-44.6, 4.6], rot: 90 },

  // ===== Ridge (north, high route) =====
  { id: 'ridge-stairs-b', type: 'stairs', at: [-39, RZ], size: [3, 6], height: RIDGE, dir: 'e' },
  { id: 'ridge-b', type: 'platform', at: [-30, RZ], size: [12, 5], height: RIDGE, surface: 'rock', color: 'rock' },
  { type: 'bridge', at: [-20.5, RZ], len: 7.4, width: 3, height: RIDGE },
  { id: 'ridge-mid-b', type: 'platform', at: [-12, RZ], size: [10, 5], height: RIDGE, surface: 'rock', color: 'rock' },
  { id: 'ridge-ramp-b', type: 'ramp', at: [-12, -3.6], size: [3, 5.6], height: RIDGE, dir: 'n', surface: 'rock' },
  { id: 'pad-b', type: 'jump-pad', at: [-29, -3.6], to: [-31, RIDGE, RZ] },
  // cover on the ridge: half walls on the valley edge, rocks and a dead tree
  { type: 'wall', at: [-33, -6.65], y: RIDGE, len: 2.4, variant: 'half', surface: 'rock', color: 'rock' },
  { type: 'wall', at: [-26.5, -6.65], y: RIDGE, len: 2, variant: 'half', surface: 'rock', color: 'rock' },
  { type: 'wall', at: [-15.5, -6.65], y: RIDGE, len: 2, variant: 'half', surface: 'rock', color: 'rock' },
  { type: 'rock', at: [-29, -10.4], y: RIDGE, size: 1.6, seed: 11 },
  { type: 'rock', at: [-9, -10.5], y: RIDGE, size: 1.3, seed: 12 },
  { type: 'tree', kind: 'dead', at: [-13.5, -10.3], y: RIDGE, height: 4 },
  { type: 'bush', at: [-35, -10.3], y: RIDGE },

  // ===== Ditch (south, low route) =====
  { type: 'block', at: [-33, 5.8], size: [14, 1.5, 0.6], surface: 'rock', color: 'rock' },
  { type: 'block', at: [-15.1, 5.8], size: [13.8, 1.5, 0.6], surface: 'rock', color: 'rock' },
  { type: 'rock', at: [-26.6, 6.8], size: 1.1, seed: 21 },
  { type: 'sandbags', at: [-30, 9.2], len: 2.4, rot: 90 },
  { type: 'crate', at: [-17, 10.6], size: 1.0, rot: 12 },
  { type: 'bush', at: [-38, 10.5] },

  // ===== Valley (B half) =====
  { type: 'sandbags', at: [-38, -2.5], len: 3, rot: 90 },
  { type: 'crate', at: [-37.5, 2.4] },
  { type: 'crate', at: [-36.4, 2.7], size: 1.0, rot: 25 },
  { type: 'rock', at: [-31, 0.8], size: 2.2, seed: 31 },
  { type: 'wall', at: [-26, -2.8], len: 4, variant: 'half', rot: 90 },
  { id: 'ruin-wall-b', type: 'wall', at: [-22.5, 1.8], len: 3, height: 3, variant: 'window', rot: 90, color: 'concreteDark' },
  { id: 'wreck-b', type: 'vehicle', kind: 'truck', at: [-17, -1.6], rot: 78, color: 'rust' },
  { type: 'sandbags', at: [-9, 2], len: 2.5, rot: 90 },
  { type: 'crate', at: [-7.6, -3.4] },
  { type: 'barrel', at: [-6.2, -4.8] },
  { type: 'rock', at: [-20, -5.2], size: 1.2, seed: 33 },

  // ===== Mid: the ruin's west side =====
  { type: 'wall', at: [-4, 2.3], len: 2.6, variant: 'half', rot: 90 },
  { type: 'lamp', at: [-3, -4.8], rot: 90 },
]

const map: MapDef = {
  format: 'gubbe-map',
  version: 1,
  id: 'longshot',
  name: 'Longshot',
  description: 'Long sniper map, 120 × 24 m: two towers with firing slits, a valley with sparse cover, a mid hut, a high ridge and a wet ditch with an underpass.',
  size: [120, 24],
  atmosphere: { sky: 'dusk', fog: 0.0035 },
  ground: { surface: 'grass', outside: 'hills' },
  tiles: {
    cell: 4,
    legend: { c: 'concrete', d: 'dirt', s: 'sand', r: 'rock', a: 'asphalt' },
    // 30 columns (x -60 … 60) × 6 rows (z -12 … 12)
    rows: [
      'ccccc....rrrrrrrrrrrr....ccccc',
      'cccccd..dddddddddddddd..dccccc',
      'cccccdddsddddddddddddsdddccccc',
      'cccccdddsddddddddddddsdddccccc',
      'cccccaarrrrrrrrrrrrrrrraaccccc',
      'cccccaarrrrrrrrrrrrrrrraaccccc',
    ],
  },
  pieces: [
    // outer walls
    { type: 'block', at: [0, -11.7], size: [120, 4, 0.6], color: 'concreteDark' },
    { type: 'block', at: [0, 11.7], size: [120, 4, 0.6], color: 'concreteDark' },
    { type: 'block', at: [-59.7, 0], size: [0.6, 4, 24], color: 'concreteDark' },
    { type: 'block', at: [59.7, 0], size: [0.6, 4, 24], color: 'concreteDark' },

    // mid: the hut (windows toward both towers), the underpass, the middle bridge
    { id: 'mid-hut', type: 'shack', at: [0, -2], size: [5, 4], door: 's', windows: ['e', 'w'] },
    { id: 'underpass', type: 'tunnel', at: [0, DZ], len: 16, width: 4, height: 2.6 },
    { id: 'ridge-bridge', type: 'bridge', at: [0, RZ], len: 14.4, width: 3, height: RIDGE },

    ...both(half),
  ],
  spawns: bothSpawns([
    { team: 'b', at: [-57.5, -3], yaw: 90 },
    { team: 'b', at: [-55.5, -1], yaw: 90 },
    { team: 'b', at: [-57.5, 0.5], yaw: 90 },
  ]),
  pickups: [
    { kind: 'weapon', weapon: 'rl', at: [0, 2.6], respawn: 30 },
    { kind: 'health', at: [0, -2], amount: 50, respawn: 25 },
    { kind: 'weapon', weapon: 'mg', at: [0, DZ], respawn: 15 },
    { kind: 'weapon', weapon: 'mg', at: [0, RZ], y: RIDGE, respawn: 15 },
    ...bothPickups([
      { kind: 'health', at: [-50.5, 2], y: TOWER, respawn: 20 },
      // the sniper rifle up in each tower, rounds on the ridge
      { kind: 'weapon', weapon: 'sn', at: [-49.6, -2.4], y: TOWER, respawn: 30 },
      { kind: 'ammo', weapon: 'sn', at: [-34, RZ], y: RIDGE, respawn: 20 },
      { kind: 'ammo', weapon: 'mg', at: [-24, RZ], y: RIDGE },
      { kind: 'health', at: [-20, DZ] },
    ]),
  ],
  horses: [
    { at: [-56, -9], yaw: 90 },
    { at: [-56, 9], yaw: 90 },
    { at: [56, -9], yaw: 270 },
    { at: [56, 9], yaw: 270 },
  ],
  water: [{ rect: [-24, 6.6, 24, 10.6], top: 0.28, bottom: 0 }],
  zones: [
    { name: 'B Tower', rect: [-52, -5, -47, 5] },
    { name: 'A Tower', rect: [47, -5, 52, 5] },
    { name: 'B Base', rect: [-60, -12, -42, 12] },
    { name: 'A Base', rect: [42, -12, 60, 12] },
    { name: 'Ridge', rect: [-42, -12, 42, -6.4] },
    { name: 'Underpass', rect: [-8, 6, 8, 12] },
    { name: 'Ditch', rect: [-42, 6, 42, 12] },
    { name: 'Mid', rect: [-8, -6.4, 8, 6] },
    { name: 'B Valley', rect: [-42, -6.4, -8, 6] },
    { name: 'A Valley', rect: [8, -6.4, 42, 6] },
  ],
}

export default map
