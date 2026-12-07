import type { MapDef, Piece, XZ } from '../format'
import { withModel, logPiece } from '../assets/catalog.ts'

/**
 * Outpost: an outdoor sample (48 × 48 m) to prove the kit outside — a dirt road
 * through a small compound (shack, watchtower, sandbag nest, parked jeep and
 * truck), a water cistern you can swim in, a campfire, pines and rocks round it.
 */

const pines: XZ[] = [
  [-20, -20], [-16, -22], [-21, -14], [-22, -5], [-19, 2], [-22, 14], [-18, 20], [-12, 21],
  [19, -21], [22, -16], [16, -22], [21, -6], [22, 4], [20, 18], [14, 21], [22, 12],
  [-15, -15], [15, 7], [-6, 21], [9, -19],
]
const rocks: Array<[number, number, number]> = [
  [-22, -10, 2.4], [-20, 9, 1.8], [-14, 18, 2.2], [21, -11, 2.6], [18, 14, 1.6], [6, 22, 2.0],
  [-9, -21, 1.8], [12, -12, 1.2], [-2, 12, 1.0], [17, -2, 1.4],
]
const bushes: XZ[] = [[-17, -9], [-13, 13], [-4, 17], [11, 17], [18, -8], [9, -15], [-12, -16], [15, 2]]

const map: MapDef = {
  format: 'gubbe-map',
  version: 2,
  mode: 'ffa',
  id: 'outpost',
  name: 'Outpost',
  description: 'Outdoor sample: road, compound with shack and watchtower, vehicles, a cistern to swim in, trees and rocks.',
  size: [48, 48],
  atmosphere: { sky: 'dusk' },
  ground: { surface: 'grass', outside: 'hills' },
  tiles: {
    cell: 4,
    legend: { d: 'dirt', s: 'sand', a: 'asphalt' },
    rows: [
      '....dd......',
      '....dd......',
      '....dd......',
      '...ssssss...',
      '...ssssss...',
      '...ssssss...',
      '...ssssss...',
      '.....dd.....',
      '......dd....',
      '......dd....',
      '......dd....',
      '......dd....',
    ],
  },
  pieces: [
    // compound
    { id: 'shack', type: 'shack', at: [6, -6], size: [5, 4], door: 's', windows: ['e', 'w'] },
    { type: 'crate', at: [9.6, -3.4] },
    { type: 'crate', at: [10.5, -2.4], size: 0.9, rot: 25 },
    { type: 'crate', at: [3, -9.6], size: 1.0 },
    withModel('barrel', { type: 'barrel', at: [-6, 1] }),
    withModel('barrel', { type: 'barrel', at: [-5.2, 1.6], explosive: true }),
    { type: 'lamp', at: [-11, -11], rot: 135 },
    { type: 'lamp', at: [11, 3], rot: -45 },
    // sandbag nest in the middle
    withModel('sandbags', { type: 'sandbags', at: [0, -1], len: 3 }),
    withModel('sandbags-short', { type: 'sandbags', at: [-1.7, 0.4], len: 2, rot: 90 }),
    withModel('sandbags-short', { type: 'sandbags', at: [1.7, 0.4], len: 2, rot: 90 }),

    // lookout tower: a deck on legs, ladder on its south side, railings (open top: the jump pad lands you there)
    { id: 'tower', type: 'platform', at: [-8, -8], size: [3, 3], height: 3.5, under: 'legs', surface: 'wood' },
    { type: 'ladder', at: [-8, -6.45], height: 3.5, dir: 'n' },
    { type: 'railing', at: [-8, -9.45], y: 3.5, len: 3 },
    { type: 'railing', at: [-9.45, -8], y: 3.5, len: 3, rot: 90 },
    { type: 'railing', at: [-6.55, -8], y: 3.5, len: 3, rot: 90 },
    { type: 'jump-pad', id: 'pad-tower', at: [-3, -12], to: [-8, 3.5, -8] },

    // cistern: walls 2.2 m, water 2 m deep inside, ladders out and in
    { type: 'block', at: [-14, 4.8], size: [6.8, 2.2, 0.4] },
    { type: 'block', at: [-14, 11.2], size: [6.8, 2.2, 0.4] },
    { type: 'block', at: [-17.2, 8], size: [0.4, 2.2, 6] },
    { id: 'cistern', type: 'block', at: [-10.8, 8], size: [0.4, 2.2, 6] },
    { type: 'ladder', at: [-10.55, 9], height: 2.2, dir: 'w' },
    { type: 'ladder', at: [-11.05, 7], height: 2.2, dir: 'e' },

    // vehicles
    // (Kenney Car Kit models; the procedural vehicle underneath keeps the collision)
    withModel('delivery', { id: 'truck', type: 'vehicle', kind: 'truck', at: [-4, -18], dir: 'n' }),
    withModel('suv', { id: 'jeep', type: 'vehicle', kind: 'jeep', at: [4, 2.5], rot: 35 }),
    withModel('suv', { type: 'vehicle', kind: 'jeep', at: [4.5, 15], dir: 's', color: '#7b6a4a' }),

    // campfire (always burning), logs round it
    { type: 'trap', kind: 'fire', at: [-2, 8], size: [1.2, 1.2], cycle: [1, 0] },
    logPiece({ type: 'block', at: [-2, 9.3], size: [1.6, 0.35, 0.4], surface: 'wood', color: 'trunk' }),
    logPiece({ type: 'block', at: [-0.7, 8], size: [0.4, 0.35, 1.6], surface: 'wood', color: 'trunk' }),

    // nature (Quaternius Ultimate Nature models over the procedural trees, rocks and bushes)
    ...pines.map((at, i): Piece => withModel(i % 5 === 4 ? 'tree-round' : i % 2 ? 'pine-b' : 'pine', { type: 'tree', kind: i % 5 === 4 ? 'round' : 'pine', at, height: 5 + (i % 4) })),
    withModel('tree-dead', { type: 'tree', kind: 'dead', at: [13, 11], height: 4.5 }),
    ...rocks.map(([x, z, size], i): Piece => withModel(i % 3 === 2 ? 'rock-b' : 'rock-moss', { type: 'rock', at: [x, z], size, seed: i + 3, rot: i * 47 })),
    ...bushes.map((at, i): Piece => withModel(i % 3 === 1 ? 'bush-berries' : 'bush', { type: 'bush', at, size: 1.3 })),
  ],
  spawns: [
    { team: 'a', at: [0, 20], yaw: 0 },
    { team: 'a', at: [-8, 21], yaw: 0 },
    { team: 'a', at: [8, 20.5], yaw: 0 },
    { team: 'b', at: [4, -21], yaw: 180 },
    { team: 'b', at: [12, -20], yaw: 180 },
    { team: 'b', at: [-13, -20.5], yaw: 180 },
  ],
  pickups: [
    { kind: 'weapon', weapon: 'mg', at: [6, -6] },
    { kind: 'weapon', weapon: 'rl', at: [-8, -8], y: 3.5, respawn: 25 },
    { kind: 'weapon', weapon: 'gr', at: [-14, 1.5] },
    { kind: 'health', at: [-8, 13] },
    { kind: 'health', at: [14, -14] },
    { kind: 'ammo', weapon: 'mg', at: [0, 0.4] },
    { kind: 'ammo', weapon: 'rl', at: [12, 10] },
  ],
  horses: [{ at: [14, 14], yaw: 220 }],
  water: [{ rect: [-17, 5, -11, 11], top: 2.0, bottom: 0 }],
  zones: [
    { name: 'Watchtower', rect: [-10, -10, -6, -6] },
    { name: 'Shack', rect: [3.5, -8, 8.5, -4] },
    { name: 'Cistern', rect: [-17.5, 4.5, -10.5, 11.5] },
    { name: 'Compound', rect: [-12, -12, 12, 4] },
    { name: 'North Road', rect: [-8, -24, 0, -12] },
    { name: 'South Road', rect: [-4, 4, 8, 24] },
  ],
}

export default map
