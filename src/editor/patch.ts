import { MAP_FORMAT, type MapDef } from '../maps/format'

/**
 * What the map AI may answer (shared by the editor and netlify/functions/map-ai.ts,
 * so no DOM or three.js here):
 *
 *   { "mode": "full",  "map": { ...a whole MapDef... }, "note": "..." }
 *   { "mode": "patch", "set": { name?, atmosphere?, ground?, tiles?, size?, palette?, description? },
 *     "add":    { "pieces": [...], "spawns": [...], "pickups": [...], "horses": [...], "water": [...], "kill": [...], "zones": [...] },
 *     "update": { "pieces": [{ "index": 3, "set": { "at": [1, 2] } }], ... },
 *     "remove": { "pieces": [4, 7], ... }, "note": "..." }
 *
 * Indices are into the lists of the map the AI was given. Updates apply first,
 * then removals (by index, on the original lists), then additions.
 */

const LISTS = ['pieces', 'spawns', 'pickups', 'horses', 'water', 'kill', 'zones'] as const
type ListKey = (typeof LISTS)[number]
const SETTABLE = ['id', 'name', 'description', 'size', 'atmosphere', 'palette', 'ground', 'tiles'] as const

export interface AiAnswer {
  mode?: 'full' | 'patch'
  map?: unknown
  set?: Record<string, unknown>
  add?: Partial<Record<ListKey, unknown[]>>
  update?: Partial<Record<ListKey, Array<{ index: number; set: Record<string, unknown> }>>>
  remove?: Partial<Record<ListKey, number[]>>
  note?: string
}

/** Pull the JSON object out of a model's text (tolerates a ```json fence or text around it) */
export function extractJson(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = (fence ? fence[1] : text).trim()
  try { return JSON.parse(body) } catch { /* fall through */ }
  const a = body.indexOf('{'), b = body.lastIndexOf('}')
  if (a >= 0 && b > a) return JSON.parse(body.slice(a, b + 1))
  throw new Error('no JSON object in the answer')
}

/** The answer → a whole map (throws on a shape it cannot use) */
export function applyAnswer(current: MapDef, answer: unknown): { map: MapDef; note: string } {
  if (!answer || typeof answer !== 'object') throw new Error('the answer is not an object')
  const a = answer as AiAnswer & Partial<MapDef>
  // a bare map is fine too
  if ((a as MapDef).format === MAP_FORMAT && Array.isArray((a as MapDef).pieces)) return { map: a as MapDef, note: '' }
  if (a.mode === 'full' || (a.map && !a.mode)) {
    const m = a.map as MapDef
    if (!m || typeof m !== 'object' || !Array.isArray(m.pieces)) throw new Error('mode "full" needs a "map" with a pieces list')
    return { map: m, note: a.note ?? '' }
  }
  if (a.mode !== 'patch') throw new Error('answer needs "mode": "full" or "patch"')
  const map = structuredClone(current) as MapDef & Record<string, unknown>
  for (const [k, v] of Object.entries(a.set ?? {})) if ((SETTABLE as readonly string[]).includes(k)) map[k] = v
  const rec = map as unknown as Record<ListKey, unknown[] | undefined>
  for (const key of LISTS) {
    const orig = rec[key] ?? []
    for (const u of a.update?.[key] ?? []) {
      const it = orig[u.index] as Record<string, unknown> | undefined
      if (!it) throw new Error(`update ${key}[${u.index}]: no such item`)
      Object.assign(it, u.set ?? {})
      for (const [k, v] of Object.entries(u.set ?? {})) if (v === null) delete it[k]
    }
    const drop = new Set((a.remove?.[key] ?? []).map(Number))
    const kept = orig.filter((_, i) => !drop.has(i))
    const added = a.add?.[key] ?? []
    if (!Array.isArray(added)) throw new Error(`add.${key} must be a list`)
    if (kept.length || added.length || rec[key]) rec[key] = [...kept, ...added]
  }
  return { map, note: a.note ?? '' }
}
