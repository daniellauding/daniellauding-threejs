import type { MapDef, Piece } from '../format'
import { mirrorPieces, mirrorPickups, mirrorSpawns } from './mirror.ts'
import { withModel } from '../assets/catalog.ts'

/**
 * Arena 1: a compact two-team arena, 40 × 40 m, for 1v1 / 2v2 (fine for a small FFA).
 * Team B starts north, team A south; the map is mirrored north ↔ south.
 *
 *   B base   spawn room behind a 3.5 m wall with three openings, a sniper ledge (ladder)
 *            with the sniper rifle and its ammo on it
 *   West     a lane past the hut (MG inside, windows north and south)
 *   Mid      a deck 3.1 m up on legs (rocket launcher), ramps east and west,
 *            jump pads from each side, spikes in the dead space under its edges
 *   Tunnel   the underpass beneath mid, ankle-deep water, health in the middle
 *   East     a catwalk on legs (MG) with stairs at both ends; fire vents under it
 *   Under    a real underground passage (format v2): a stair well in each field
 *            (x 6…10) down 3.2 m, a dark roofed passage under the east ramp
 *            between them, two lamps; the ground has holes over the wells
 */

// Team B's front wall (z = -12): 2 m segments with openings at the lanes and mid
const frontWall: Piece[] = []
for (let x = -19; x <= 19; x += 2) {
  if ([-15, -13, -1, 1, 13, 15].includes(x)) continue
  frontWall.push({ type: 'wall', at: [x, -12], len: 2, height: 3.5, thick: 0.4, variant: [-7, -5, 5, 7].includes(x) ? 'window' : 'plain' })
}

const half: Piece[] = [
  ...frontWall,
  // team stripe along the top of the front wall
  { type: 'block', at: [-18, -12], size: [4, 0.35, 0.46], y: 3.0, color: 'teamB' },
  { type: 'block', at: [-7, -12], size: [10, 0.35, 0.46], y: 3.0, color: 'teamB' },
  { type: 'block', at: [7, -12], size: [10, 0.35, 0.46], y: 3.0, color: 'teamB' },
  { type: 'block', at: [18, -12], size: [4, 0.35, 0.46], y: 3.0, color: 'teamB' },
  // door mats in team colour at the three openings
  { type: 'floor', at: [-14, -12], size: [4, 1.2], surface: 'concrete', color: 'teamB' },
  { type: 'floor', at: [0, -12], size: [4, 1.2], surface: 'concrete', color: 'teamB' },
  { type: 'floor', at: [14, -12], size: [4, 1.2], surface: 'concrete', color: 'teamB' },

  // base: sniper ledge (ladder up its south face), cover by the openings
  { id: 'ledge-b', type: 'platform', at: [-14.5, -17.75], size: [9, 3.5], height: 2.4 },
  { type: 'ladder', at: [-11, -15.95], height: 2.4, dir: 'n' },
  { type: 'railing', at: [-15.5, -16.15], len: 7, y: 2.4 },
  { type: 'crate', at: [-9, -14.2] },
  { type: 'crate', at: [-9, -14.2], y: 1.2, size: 0.9, rot: 20 },
  { type: 'crate', at: [-7.7, -14.6], size: 1.0, rot: -10 },
  withModel('sandbags', { type: 'sandbags', at: [4, -14.3], len: 3 }),
  { type: 'crate', at: [9.5, -14.2] },
  withModel('barrel', { type: 'barrel', at: [10.2, -17.4] }),
  withModel('barrel', { type: 'barrel', at: [11, -17.9], explosive: true }),
  { type: 'lamp', at: [-3, -12.6] },
  { type: 'lamp', at: [3, -12.6] },

  // the field between base and mid
  { type: 'jump-pad', id: 'pad-b', at: [5, -9.5], to: [2.5, 3.1, -1.5] },
  { type: 'block', at: [0, -7.85], size: [4, 0.3, 0.3], color: 'concreteDark' }, // weir at the tunnel mouth
  { type: 'wall', at: [-2.5, -3.6], y: 3.1, len: 3, variant: 'half' },
  { type: 'wall', at: [2.5, -3.6], y: 3.1, len: 3, variant: 'half' },
  { type: 'trap', kind: 'spikes', at: [3.7, -2.3], size: [1.6, 3.2] },
  { type: 'trap', kind: 'spikes', at: [-3.7, -2.3], size: [1.6, 3.2] },
  withModel('sandbags', { type: 'sandbags', at: [8, -2.6], len: 3 }),
  withModel('sandbags', { type: 'sandbags', at: [-8, -2.6], len: 3 }),
  { type: 'lamp', at: [-3.2, -8.4] },

  // west lane: cover on the way to the hut
  withModel('sandbags', { type: 'sandbags', at: [-13.6, -7], len: 2.6 }),
  { type: 'crate', at: [-10.2, -6.4] },
  withModel('barrel', { type: 'barrel', at: [-11.4, -9.2] }),

  // east lane: stairs up to the catwalk
  { type: 'stairs', at: [15.5, -8.5], size: [3, 5], height: 2.4, dir: 's' },
  { type: 'crate', at: [12.2, -9.6], size: 1.0, rot: 15 },

  // the underpass: a stair well (open from the north, railings round the other three sides)
  { id: 'well-b', type: 'stairs', at: [8, -8], y: -3.2, size: [4, 4], height: 3.2, dir: 'n' },
  { type: 'railing', at: [5.9, -8], len: 4, rot: 90 },
  { type: 'railing', at: [10.1, -8], len: 4, rot: 90 },
  { type: 'railing', at: [8, -5.9], len: 4.2 },
]

const map: MapDef = {
  format: 'gubbe-map',
  version: 2,
  id: 'arena1',
  name: 'Arena 1',
  description: 'Compact mirrored 2-team arena: two bases, a raised mid with jump pads, a wet underpass, a hut lane, a catwalk lane and an underground passage.',
  mode: 'teams',
  underground: {
    depth: 3.2,
    rooms: [
      { id: 'well-b', rect: [6, -10, 10, -6], open: true },
      { id: 'underpass', rect: [6.5, -6, 9.5, 6] },
      { id: 'well-a', rect: [6, 6, 10, 10], open: true },
    ],
    lights: [{ at: [8, -2.5] }, { at: [8, 2.5] }],
  },
  size: [40, 40],
  atmosphere: { sky: 'noon' },
  ground: { surface: 'sand', outside: 'hills' },
  tiles: {
    cell: 2,
    legend: { t: 'tiles', a: 'asphalt', c: 'concrete', g: 'grass', s: 'sand', m: 'grate' },
    rows: [
      'tttttttttttttttttttt',
      'tttttttttttttttttttt',
      'tttttttttttttttttttt',
      'tttttttttttttttttttt',
      'ggaagggccccccgggaagg',
      'ggaagggccccccgggaagg',
      'ggaaggssccccccssaagg',
      'ggaaggssccccccssaagg',
      'ggaaggmmmmmmmmmmaagg',
      'ggaaggmmmmmmmmmmaagg',
      'ggaaggmmmmmmmmmmaagg',
      'ggaaggmmmmmmmmmmaagg',
      'ggaaggssccccccssaagg',
      'ggaaggssccccccssaagg',
      'ggaagggccccccgggaagg',
      'ggaagggccccccgggaagg',
      'tttttttttttttttttttt',
      'tttttttttttttttttttt',
      'tttttttttttttttttttt',
      'tttttttttttttttttttt',
    ],
  },
  pieces: [
    // outer walls
    { type: 'block', at: [-19.7, 0], size: [0.6, 5, 40], color: 'concreteDark' },
    { type: 'block', at: [19.7, 0], size: [0.6, 5, 40], color: 'concreteDark' },
    { type: 'block', at: [0, -19.7], size: [40, 5, 0.6], color: 'concreteDark' },
    { type: 'block', at: [0, 19.7], size: [40, 5, 0.6], color: 'concreteDark' },
    ...[-12, -4, 4, 12].flatMap((v): Piece[] => [
      { type: 'pillar', at: [-19.2, v], height: 5.6, size: 1 },
      { type: 'pillar', at: [19.2, v], height: 5.6, size: 1 },
    ]),

    // mid: the tunnel underneath, the deck on top, ramps east and west
    { id: 'tunnel', type: 'tunnel', at: [0, 0], len: 16, width: 4, height: 2.6, rot: 90 },
    { id: 'mid', type: 'platform', at: [0, 0], size: [10, 8], height: 3.1, under: 'legs', surface: 'grate' },
    { type: 'ramp', at: [8, 0], size: [3, 6], height: 3.1, dir: 'w' },
    { type: 'ramp', at: [-8, 0], size: [3, 6], height: 3.1, dir: 'e' },

    // west: the hut, on the middle line so both teams reach it alike
    { id: 'hut', type: 'shack', at: [-16.75, 0], size: [4.5, 6], door: 'e', windows: ['n', 's'] },
    withModel('tree-round', { type: 'tree', kind: 'round', at: [-13.4, 4.6], height: 4.5 }),
    withModel('bush-berries', { type: 'bush', at: [-13.2, -4.4] }),

    // east: the catwalk, railing on its outer side, fire vents beneath
    { id: 'catwalk', type: 'platform', at: [15.5, 0], size: [3, 12], height: 2.4, under: 'legs', surface: 'grate' },
    { type: 'railing', at: [16.95, 0], len: 12, y: 2.4, rot: 90 },
    { type: 'trap', kind: 'fire', at: [15.5, 0], size: [2.4, 5], cycle: [2, 3] },

    ...mirrorPieces(half),
  ],
  spawns: mirrorSpawns([
    { team: 'b', at: [-6, -17], yaw: 180 },
    { team: 'b', at: [0, -17.5], yaw: 180 },
    { team: 'b', at: [6, -17], yaw: 180 },
  ]),
  pickups: [
    { kind: 'weapon', weapon: 'rl', at: [0, 0], y: 3.1, respawn: 25 },
    { kind: 'health', at: [0, 0], amount: 50, respawn: 25 },
    { kind: 'weapon', weapon: 'mg', at: [-16.75, 0], respawn: 15 },
    { kind: 'weapon', weapon: 'mg', at: [15.5, 0], y: 2.4, respawn: 15 },
    ...mirrorPickups([
      { kind: 'weapon', weapon: 'gr', at: [-8, -5.2], respawn: 15 },
      { kind: 'ammo', weapon: 'mg', at: [11.4, -5.2] },
      { kind: 'ammo', weapon: 'rl', at: [-4.2, -9.6] },
      { kind: 'health', at: [-17.5, -18], y: 2.4 },
      // the sniper ledge: the rifle and a box of rounds (ladder up at x −11)
      { kind: 'weapon', weapon: 'sn', at: [-14, -18.1], y: 2.4, respawn: 30 },
      { kind: 'ammo', weapon: 'sn', at: [-11.4, -18.6], y: 2.4, respawn: 20 },
      { kind: 'health', at: [12.5, -15.5] },
    ]),
    // down in the underpass, halfway
    { kind: 'health', at: [8, 0], y: -3.2, respawn: 20 },
  ],
  water: [{ rect: [-2, -7.7, 2, 7.7], top: 0.28, bottom: 0 }],
  zones: [
    { name: 'Underpass', rect: [6, -10, 10, 10] },
    { name: 'Tunnel', rect: [-2.5, -8, 2.5, 8] },
    { name: 'Mid', rect: [-11, -4, 11, 4] },
    { name: 'B Base', rect: [-20, -20, 20, -12] },
    { name: 'A Base', rect: [-20, 12, 20, 20] },
    { name: 'Hut', rect: [-20, -12, -12, 12] },
    { name: 'Catwalk', rect: [12, -12, 20, 12] },
    { name: 'B Field', rect: [-12, -12, 12, -4] },
    { name: 'A Field', rect: [-12, 4, 12, 12] },
  ],
}

export default map
