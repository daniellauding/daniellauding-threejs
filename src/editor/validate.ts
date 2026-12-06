import * as THREE from 'three'
import { validateMap, type MapDef, type Piece } from '../maps/format'
import { list, shapeOf, shapeAabb, type Ref } from './model'

/**
 * Problems in the map: the game's own validateMap() (errors: the game warns on
 * load) plus editor checks (warnings): team spawns, overlapping spawns, spawns
 * or pickups inside something solid, pickups floating in the air, things
 * hanging over the edge, jump pads aimed outside.
 */

export interface Issue { level: 'error' | 'warn'; msg: string; ref?: Ref }

const REF_RE: Array<[RegExp, Ref['kind']]> = [[/^spawn (\d+)/, 'spawn'], [/^pickup (\d+)/, 'pickup'], [/^piece (\d+)/, 'piece']]

export function checkMap(def: MapDef, colliders: THREE.Box3[] = []): Issue[] {
  const out: Issue[] = []
  let base: string[] = []
  try { base = validateMap(def) } catch (err) { base = [`validateMap failed: ${(err as Error).message}`] }
  for (const msg of base) {
    let ref: Ref | undefined
    for (const [re, kind] of REF_RE) { const m = msg.match(re); if (m) ref = { kind, i: +m[1] } }
    out.push({ level: 'error', msg, ref })
  }

  const spawns = def.spawns ?? []
  const teams = { a: 0, b: 0, ffa: 0 }
  spawns.forEach((s) => { teams[s.team] = (teams[s.team] ?? 0) + 1 })
  if (teams.a && !teams.b) out.push({ level: 'warn', msg: 'team A has spawns, team B has none' })
  if (teams.b && !teams.a) out.push({ level: 'warn', msg: 'team B has spawns, team A has none' })
  if (teams.a && teams.b && teams.a !== teams.b) out.push({ level: 'warn', msg: `uneven team spawns (A ${teams.a}, B ${teams.b})` })

  spawns.forEach((s, i) => spawns.forEach((t, j) => {
    if (j <= i) return
    if (Math.hypot(s.at[0] - t.at[0], s.at[1] - t.at[1]) < 1 && Math.abs((s.y ?? 0) - (t.y ?? 0)) < 1) out.push({ level: 'warn', msg: `spawn ${i} and spawn ${j} overlap`, ref: { kind: 'spawn', i: j } })
  }))

  const box = new THREE.Box3()
  const solidAt = (x: number, y: number, z: number, r: number, h: number) => {
    box.set(new THREE.Vector3(x - r, y + 0.05, z - r), new THREE.Vector3(x + r, y + h, z + r))
    return colliders.some((c) => c.intersectsBox(box))
  }
  // something to stand on at height y (the floor, or a top within a step)
  const floorAt = (x: number, y: number, z: number) => y < 0.3 || colliders.some((c) =>
    x >= c.min.x - 0.2 && x <= c.max.x + 0.2 && z >= c.min.z - 0.2 && z <= c.max.z + 0.2 && Math.abs(c.max.y - y) < 0.35)

  spawns.forEach((s, i) => {
    const y = s.y ?? 0
    if (colliders.length && solidAt(s.at[0], y, s.at[1], 0.3, 1.6)) out.push({ level: 'warn', msg: `spawn ${i} is inside something solid`, ref: { kind: 'spawn', i } })
    else if (colliders.length && !floorAt(s.at[0], y, s.at[1])) out.push({ level: 'warn', msg: `spawn ${i} floats at y ${y} (nothing under it)`, ref: { kind: 'spawn', i } })
  })
  ;(def.pickups ?? []).forEach((p, i) => {
    const y = p.y ?? 0
    if (colliders.length && solidAt(p.at[0], y, p.at[1], 0.15, 0.6)) out.push({ level: 'warn', msg: `pickup ${i} (${p.kind}) is inside something solid`, ref: { kind: 'pickup', i } })
    else if (colliders.length && !floorAt(p.at[0], y, p.at[1])) out.push({ level: 'warn', msg: `pickup ${i} (${p.kind}) floats at y ${y}: unreachable`, ref: { kind: 'pickup', i } })
  })

  const [W, D] = def.size ?? [0, 0]
  list(def, 'piece').forEach((p, i) => {
    const pc = p as Piece
    const s = shapeOf(def, { kind: 'piece', i })
    if (s) {
      const [x0, z0, x1, z1] = shapeAabb(s)
      if (x0 < -W / 2 - 0.5 || x1 > W / 2 + 0.5 || z0 < -D / 2 - 0.5 || z1 > D / 2 + 0.5) out.push({ level: 'warn', msg: `piece ${i} (${pc.type}${pc.id ? ' ' + pc.id : ''}) hangs over the edge`, ref: { kind: 'piece', i } })
    }
    if (pc.type === 'jump-pad' && (Math.abs(pc.to[0]) > W / 2 || Math.abs(pc.to[2]) > D / 2)) out.push({ level: 'warn', msg: `piece ${i} (jump pad) lands outside the map`, ref: { kind: 'piece', i } })
  })

  const ids = new Map<string, number>()
  list(def, 'piece').forEach((p, i) => {
    const id = (p as Piece).id
    if (!id) return
    if (ids.has(id)) out.push({ level: 'warn', msg: `piece ${i}: id "${id}" is used twice`, ref: { kind: 'piece', i } })
    ids.set(id, i)
  })
  return out
}
