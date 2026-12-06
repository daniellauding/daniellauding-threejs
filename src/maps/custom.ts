import { MAP_FORMAT, type MapDef } from './format'

/**
 * "Play this map" from the map editor (editor.html): the editor writes the draft
 * to localStorage under this key and opens `/?map=custom`; the game reads it
 * here and loads it with loadMapDef (offline only, like any draft).
 */
export const CUSTOM_MAP_KEY = 'gubbe-map:custom'

export function readCustomMap(): MapDef | null {
  try {
    const raw = localStorage.getItem(CUSTOM_MAP_KEY)
    if (!raw) return null
    const def = JSON.parse(raw) as MapDef
    return def && def.format === MAP_FORMAT && Array.isArray(def.pieces) ? def : null
  } catch {
    return null
  }
}
