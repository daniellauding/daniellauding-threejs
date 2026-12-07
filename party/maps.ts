/**
 * The maps the arena can run, straight from the client's map data (src/maps/data),
 * reduced to what the rules need: spawns (with teams), the playable box, how far
 * below ground a player may be, and ffa/teams. No three.js here.
 */
import arena1 from '../src/maps/data/arena1.ts'
import outpost from '../src/maps/data/outpost.ts'
import longshot from '../src/maps/data/longshot.ts'
import sommardal from '../src/maps/data/sommardal.ts'
import type { MapDef } from '../src/maps/format.ts'
import { mapMode, worldBounds, worldSpawns, below, terrainGrid, mapAnchor, type SpawnPoint } from '../src/maps/shared.ts'
import { SPAWNS, WORLD_RADIUS, type MapModeWire } from '../src/net/protocol.ts'

export interface ServerMap {
  id: string
  name: string
  mode: MapModeWire
  spawns: SpawnPoint[]
  /** world xz box [x0, z0, x1, z1], or null: the playground's circle (WORLD_RADIUS) */
  box: [number, number, number, number] | null
  /** lowest feet height allowed (below ground on maps with an underground) */
  yMin: number
}

/** The playground: the old spawns, facing the middle, as the server always had them */
const PLAYGROUND: ServerMap = {
  id: 'playground',
  name: 'Playground',
  mode: 'ffa',
  spawns: SPAWNS.map((s) => ({ team: 'ffa', p: [s[0], s[1], s[2]], yaw: Math.atan2(-s[0], -s[2]) })),
  box: null,
  yMin: -1,
}

function fromDef(def: MapDef): ServerMap {
  const ug = below(def)
  // a map on terrain: down to its lowest ground (the river bed)
  const tg = terrainGrid(def)
  const ay = mapAnchor(def)[1]
  return {
    id: def.id,
    name: def.name,
    mode: mapMode(def),
    spawns: worldSpawns(def),
    box: worldBounds(def),
    yMin: tg ? ay + Math.min(-1, tg.min - 1) : ug ? -ug.depth - 1 : -1,
  }
}

export const SERVER_MAPS: Record<string, ServerMap> = {
  playground: PLAYGROUND,
  arena1: fromDef(arena1),
  outpost: fromDef(outpost),
  longshot: fromDef(longshot),
  sommardal: fromDef(sommardal),
}

/** Keep a feet position inside the map (mutates p) */
export function clampToMap(m: ServerMap, p: number[]) {
  if (m.box) {
    p[0] = Math.max(m.box[0] - 1, Math.min(m.box[2] + 1, p[0]))
    p[2] = Math.max(m.box[1] - 1, Math.min(m.box[3] + 1, p[2]))
  } else {
    const r = Math.hypot(p[0], p[2])
    if (r > WORLD_RADIUS + 1) { p[0] *= (WORLD_RADIUS + 1) / r; p[2] *= (WORLD_RADIUS + 1) / r }
  }
  p[1] = Math.max(m.yMin, Math.min(40, p[1]))
}
