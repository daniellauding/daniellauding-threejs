import type { MapDef, XZ } from '../maps/format'
import { KINDS, list, center, type Kind, type Item, type Ref } from './model'

/**
 * What changed between two maps, item by item: added, removed, moved (same
 * thing somewhere else) or changed (same place, other settings). Matching:
 * identical items first, then by `id`, then the nearest of the same type.
 */

export type Change = 'added' | 'removed' | 'moved' | 'changed'
export interface DiffEntry { kind: Kind; change: Change; /** index in the new map (added/moved/changed) */ next?: number; /** index in the old map (removed/moved/changed) */ prev?: number; from?: XZ; to?: XZ; label: string }
export interface MapDiff { entries: DiffEntry[]; counts: Record<Change, number>; settings: string[] }

const typeOf = (kind: Kind, it: Item) => {
  const o = it as unknown as Record<string, unknown>
  return kind === 'piece' ? String(o.type) : kind === 'spawn' ? `spawn ${o.team}` : kind === 'pickup' ? `${o.kind}${o.weapon ? ' ' + o.weapon : ''}` : kind
}
const at = (def: MapDef, kind: Kind, i: number) => center(def, { kind, i })
const dist = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1])

export function diffMaps(a: MapDef, b: MapDef): MapDiff {
  const entries: DiffEntry[] = []
  for (const kind of KINDS) {
    const A = list(a, kind), B = list(b, kind)
    const usedA = new Set<number>(), usedB = new Set<number>()
    const keyA = A.map((x) => JSON.stringify(x)), keyB = B.map((x) => JSON.stringify(x))
    // identical
    B.forEach((_, j) => {
      const i = keyA.findIndex((k, i) => !usedA.has(i) && k === keyB[j])
      if (i >= 0) { usedA.add(i); usedB.add(j) }
    })
    const pair = (i: number, j: number) => {
      usedA.add(i); usedB.add(j)
      const from = at(a, kind, i), to = at(b, kind, j)
      const moved = dist(from, to) > 0.01
      entries.push({ kind, change: moved ? 'moved' : 'changed', prev: i, next: j, from, to, label: typeOf(kind, B[j]) })
    }
    // by id
    B.forEach((y, j) => {
      if (usedB.has(j)) return
      const id = (y as { id?: string }).id
      if (!id) return
      const i = A.findIndex((x, i) => !usedA.has(i) && (x as { id?: string }).id === id)
      if (i >= 0) pair(i, j)
    })
    // nearest of the same type, within 8 m
    B.forEach((y, j) => {
      if (usedB.has(j)) return
      let best = -1, bd = 8
      A.forEach((x, i) => {
        if (usedA.has(i) || typeOf(kind, x) !== typeOf(kind, y)) return
        const d = dist(at(a, kind, i), at(b, kind, j))
        if (d < bd) { bd = d; best = i }
      })
      if (best >= 0) pair(best, j)
    })
    B.forEach((y, j) => { if (!usedB.has(j)) entries.push({ kind, change: 'added', next: j, to: at(b, kind, j), label: typeOf(kind, y) }) })
    A.forEach((x, i) => { if (!usedA.has(i)) entries.push({ kind, change: 'removed', prev: i, from: at(a, kind, i), label: typeOf(kind, x) }) })
  }
  const settings: string[] = []
  for (const k of ['id', 'name', 'description', 'size', 'atmosphere', 'palette', 'ground', 'tiles'] as const) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) settings.push(k)
  }
  const counts = { added: 0, removed: 0, moved: 0, changed: 0 }
  for (const e of entries) counts[e.change]++
  return { entries, counts, settings }
}

/** The entry for an item of the new map, if it changed */
export function changeOf(d: MapDiff, r: Ref): DiffEntry | undefined {
  return d.entries.find((e) => e.kind === r.kind && e.next === r.i)
}
