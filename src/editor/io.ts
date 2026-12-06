import { MAP_FORMAT, type MapDef } from '../maps/format'
import { CUSTOM_MAP_KEY } from '../maps/custom'

/** Save, load, copy as TS and "Play this map" */

export function download(def: MapDef) {
  const blob = new Blob([JSON.stringify(def, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${def.id || 'map'}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** Text → a map, or an error that says what is wrong */
export function parseMap(text: string): MapDef {
  let v: unknown
  try { v = JSON.parse(text) } catch (err) {
    // pasted from a chat: a ```json block or text round the object
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/)
    const body = m ? m[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
    try { v = JSON.parse(body) } catch { throw new Error(`Not JSON: ${(err as Error).message}`) }
  }
  const def = (v && typeof v === 'object' && 'map' in (v as object) && !('format' in (v as object)) ? (v as { map: unknown }).map : v) as MapDef
  if (!def || typeof def !== 'object') throw new Error('Not a map object')
  if (def.format !== MAP_FORMAT) throw new Error(`"format" must be "${MAP_FORMAT}"`)
  if (!Array.isArray(def.pieces)) throw new Error('A map needs a "pieces" list')
  if (!Array.isArray(def.spawns)) def.spawns = []
  if (!Array.isArray(def.size) || def.size.length !== 2) throw new Error('A map needs "size": [w, d]')
  def.atmosphere ??= { sky: 'noon' }
  def.ground ??= { surface: 'concrete', outside: 'hills' }
  return def
}

/** A src/maps/data/<id>.ts file: paste it there and add a line to MAPS in src/maps/index.ts */
export function toTs(def: MapDef): string {
  const body = JSON.stringify(def, null, 2)
    // unquote simple keys, single quotes for strings without quotes inside
    .replace(/^(\s*)"([a-zA-Z_$][\w$]*)":/gm, '$1$2:')
    .replace(/"((?:[^"\\']|\\.)*)"/g, (_, s: string) => `'${s}'`)
    // short number pairs/triples on one line
    .replace(/\[\s*(-?[\d.]+),\s*(-?[\d.]+)(?:,\s*(-?[\d.]+))?(?:,\s*(-?[\d.]+))?\s*\]/g, (m) => m.replace(/\s+/g, ' ').replace('[ ', '[').replace(' ]', ']'))
  const name = def.id.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())
  return `import type { MapDef } from '../format'

/**
 * ${def.name}${def.description ? `: ${def.description}` : ''}
 * Made in the map editor (editor.html). Add to MAPS in src/maps/index.ts:
 *   { id: '${def.id}', name: '${def.name}', blurb: '…', load: () => import('./data/${def.id}').then((m) => m.default) },
 */
const ${/^[a-z]/i.test(name) ? name : 'map'}: MapDef = ${body}

export default ${/^[a-z]/i.test(name) ? name : 'map'}
`
}

/** Hand the draft to the game: it reads it on `/?map=custom` (src/maps/custom.ts) */
export function play(def: MapDef) {
  try {
    localStorage.setItem(CUSTOM_MAP_KEY, JSON.stringify(def))
  } catch {
    alert('Could not hand the map to the game (storage is full or blocked).')
    return null
  }
  return window.open('/?map=custom', '_blank')
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // no clipboard permission: a hidden textarea and execCommand
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}
