import type { MapDef } from './format'
import { mapHooks } from './hooks'
import type { MapDeps } from './runtime'

/**
 * Maps you can switch to: offline with /map <id>, the Esc menu or ?map=<id>; in
 * multiplayer the server's room state says which (welcome.map, default
 * playground). The kit and the map data load on first use, so the playground
 * downloads nothing extra.
 */

export interface MapEntry {
  id: string
  name: string
  blurb: string
  load: () => Promise<MapDef>
}

export const MAPS: MapEntry[] = [
  { id: 'playground', name: 'Playground', blurb: 'the open sandbox (props, range, horses)', load: async () => { throw new Error('playground is not a map file') } },
  { id: 'arena1', name: 'Arena 1', blurb: 'compact 2-team arena, 1v1 / 2v2', load: () => import('./data/arena1').then((m) => m.default) },
  { id: 'outpost', name: 'Outpost', blurb: 'outdoor sample: trees, rocks, vehicles, shack', load: () => import('./data/outpost').then((m) => m.default) },
  { id: 'longshot', name: 'Longshot', blurb: 'long 2-team sniper map: towers, valley, ridge, ditch', load: () => import('./data/longshot').then((m) => m.default) },
  { id: 'sommardal', name: 'Sommardal', blurb: 'large summer valley (200 × 200 m): river, village, railway, sniper hills, jeeps', load: () => import('./data/sommardal').then((m) => m.default) },
]

type Runtime = typeof import('./runtime')
let runtime: Runtime | null = null
let deps: MapDeps
let multiplayer = false
let serverMap = 'playground'
let current = 'playground'
let busy: Promise<boolean> | null = null
const listeners: Array<(id: string) => void> = []

export function initMaps(d: MapDeps & { multiplayer: boolean }) {
  deps = d
  multiplayer = d.multiplayer
  mapHooks.onServerMap = (id) => {
    serverMap = MAPS.some((m) => m.id === id) ? id : 'playground'
    return serverMap !== current ? switchMap(serverMap, true) : Promise.resolve(true)
  }
}

export function currentMap() {
  return current
}

/** Called after every switch (the menu marks the current one) */
export function onMapChange(fn: (id: string) => void) {
  listeners.push(fn)
}

async function getRuntime() {
  if (!runtime) {
    runtime = await import('./runtime')
    runtime.initRuntime(deps)
  }
  return runtime
}

/** Load a map (or 'playground'): true when it is now the current one */
export async function switchMap(id: string, fromServer = false): Promise<boolean> {
  const entry = MAPS.find((m) => m.id === id.toLowerCase())
  if (!entry) {
    deps.say(`* No map "${id}". Maps: ${MAPS.map((m) => m.id).join(', ')}`)
    return false
  }
  if (multiplayer && !fromServer && entry.id !== serverMap) {
    if (mapHooks.requestMap?.(entry.id)) return false
    deps.say('* In multiplayer the server picks the map')
    return false
  }
  if (entry.id === current) return true
  while (busy) await busy
  if (entry.id === current) return true // it was being loaded already
  const run = async () => {
    try {
      if (entry.id === 'playground') {
        runtime?.unload()
      } else {
        const [rt, def] = await Promise.all([getRuntime(), entry.load()])
        const built = await rt.load(def)
        console.log(`Map ${def.id}: ${built.stats.triangles} triangles, ${built.stats.meshes} meshes, ${built.stats.colliders} boxes`)
      }
      current = entry.id
      deps.say(`* Map: ${entry.name}`)
      for (const l of listeners) l(current)
      return true
    } catch (err) {
      console.error(err)
      deps.say(`* Could not load ${entry.name}`)
      return false
    }
  }
  const pr = run()
  busy = pr
  void pr.finally(() => { if (busy === pr) busy = null })
  return pr
}

/** Load a map that is not in MAPS (a JSON draft, e.g. one an AI just wrote); offline only */
export async function loadMapDef(def: MapDef): Promise<boolean> {
  if (multiplayer) { deps.say('* In multiplayer the server picks the map'); return false }
  while (busy) await busy
  try {
    const built = await (await getRuntime()).load(def)
    current = def.id
    deps.say(`* Map: ${def.name} (draft)`)
    for (const l of listeners) l(current)
    console.log(`Map ${def.id}: ${built.stats.triangles} triangles, ${built.stats.meshes} meshes, ${built.stats.colliders} boxes`)
    return true
  } catch (err) {
    console.error(err)
    deps.say(`* Could not load ${def.name ?? 'that map'}`)
    return false
  }
}

/** Synchronous way back (the environment menu needs the playground first) */
export function leaveMap() {
  if (current === 'playground') return
  runtime?.unload()
  current = 'playground'
  for (const l of listeners) l(current)
}

/** /map, /map <id>, /maps */
export function mapCommand(text: string): boolean {
  const m = text.trim().match(/^\/maps?(?:\s+([a-z0-9-]+))?$/i)
  if (!m) return false
  if (!m[1]) {
    deps.say(`* Map: ${current}. Switch with /map <id>: ${MAPS.map((e) => `${e.id} (${e.blurb})`).join(' · ')}`)
    return true
  }
  void switchMap(m[1])
  return true
}

/** For QA: the runtime's state, once loaded */
export async function mapDebug() {
  const rt = await getRuntime()
  return { state: rt.mapState, map: rt.current(), anchor: rt.MAP_ANCHOR }
}
