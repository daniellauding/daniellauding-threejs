import * as THREE from 'three'
import type { MapDef } from './format'
import type { Kit } from './kit'
import { SURFACES } from './palette'
import { below, type Below } from './shared.ts'

/**
 * The level below ground (format v2, `underground`): rooms dug to `depth` under
 * the ground. Touching rooms join into one space; the outline gets walls, the
 * floor is a slab, roofed rooms get a ceiling just under the ground (it stops
 * you and casts the sun's shadow), open rooms leave a hole in the ground.
 * Everything below ground is drawn darker, and its lamps are real point lights.
 *
 * Collision is plain map boxes (like every piece), so the runtime, the camera's
 * spring arm, the aim ray, mantling and grenades need nothing new; only the few
 * places that assumed "the floor is y = 0" ask mapHooks.floorAt instead.
 */

/** Raster step for joining rooms (m) */
const CELL = 0.5
const WALL = 0.4
const SLAB = 0.3
/** Ceiling slab: from the ground down this far (its drawn top stays a little under the ground: no z-fighting) */
const CEIL = 0.35
const CEIL_GAP = 0.12

export interface BuiltUnderground {
  below: Below
  lights: THREE.PointLight[]
}

interface R { x0: number; z0: number; x1: number; z1: number }

/** Greedy rectangles covering the true cells of a grid */
function rects(grid: Uint8Array, nx: number, nz: number, want: (v: number) => boolean): R[] {
  const used = new Uint8Array(nx * nz)
  const out: R[] = []
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i
      if (used[k] || !want(grid[k])) continue
      let i1 = i
      while (i1 + 1 < nx && !used[j * nx + i1 + 1] && want(grid[j * nx + i1 + 1])) i1++
      let j1 = j
      grow: while (j1 + 1 < nz) {
        for (let ii = i; ii <= i1; ii++) { const kk = (j1 + 1) * nx + ii; if (used[kk] || !want(grid[kk])) break grow }
        j1++
      }
      for (let jj = j; jj <= j1; jj++) for (let ii = i; ii <= i1; ii++) used[jj * nx + ii] = 1
      out.push({ x0: i, z0: j, x1: i1 + 1, z1: j1 + 1 })
    }
  }
  return out
}

export function buildUnderground(kit: Kit, def: MapDef): BuiltUnderground | null {
  const b = below(def)
  const ug = def.underground
  if (!b || !ug) return null
  const [W, D] = def.size
  const nx = Math.ceil(W / CELL), nz = Math.ceil(D / CELL)
  const ox = -W / 2, oz = -D / 2
  // 0 rock, 1 roofed room, 2 open room
  const grid = new Uint8Array(nx * nz)
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = ox + (i + 0.5) * CELL, z = oz + (j + 0.5) * CELL
    grid[j * nx + i] = b.open(x, z) ? 2 : b.inside(x, z) ? 1 : 0
  }
  const depth = b.depth
  const floorS = SURFACES[ug.surface ?? 'concrete']
  const floorC = kit.color(undefined, floorS.color)
  const wallC = kit.color(ug.wall, 'concreteDark')
  const ceilC = wallC.clone().multiplyScalar(0.8)
  kit.begin(0, 0, 0, 0)
  const X = (i: number) => ox + i * CELL
  const Z = (j: number) => oz + j * CELL

  // floor slabs (top at -depth) and ceilings (roofed rooms)
  for (const r of rects(grid, nx, nz, (v) => v > 0)) {
    const x0 = X(r.x0), x1 = X(r.x1), z0 = Z(r.z0), z1 = Z(r.z1)
    kit.box(floorS.mat, floorC, x1 - x0, SLAB, z1 - z0, (x0 + x1) / 2, -depth - SLAB / 2, (z0 + z1) / 2, true, { floor: true, jitter: 0.03 })
  }
  for (const r of rects(grid, nx, nz, (v) => v === 1)) {
    const x0 = X(r.x0), x1 = X(r.x1), z0 = Z(r.z0), z1 = Z(r.z1)
    kit.box('panels', ceilC, x1 - x0, CEIL - CEIL_GAP, z1 - z0, (x0 + x1) / 2, -(CEIL + CEIL_GAP) / 2, (z0 + z1) / 2, false)
    kit.collide(x0, -CEIL, z0, x1, 0, z1)
  }

  // walls round the outline: runs of edges whose neighbour is rock
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= nx || j >= nz ? 0 : grid[j * nx + i])
  const wallBox = (x0: number, z0: number, x1: number, z1: number) => {
    const h = depth + SLAB - CEIL_GAP
    kit.box('panels', wallC, x1 - x0, h, z1 - z0, (x0 + x1) / 2, -depth - SLAB + h / 2, (z0 + z1) / 2, false)
    kit.collide(x0, -depth - SLAB, z0, x1, 0, z1)
  }
  // north / south faces (runs along x)
  for (const side of [-1, 1]) {
    for (let j = 0; j < nz; j++) {
      let i = 0
      while (i < nx) {
        if (!(at(i, j) && !at(i, j + side))) { i++; continue }
        let i1 = i
        while (i1 + 1 < nx && at(i1 + 1, j) && !at(i1 + 1, j + side)) i1++
        const z = side < 0 ? Z(j) : Z(j + 1)
        wallBox(X(i) - WALL, side < 0 ? z - WALL : z, X(i1 + 1) + WALL, side < 0 ? z : z + WALL)
        i = i1 + 1
      }
    }
  }
  // west / east faces (runs along z)
  for (const side of [-1, 1]) {
    for (let i = 0; i < nx; i++) {
      let j = 0
      while (j < nz) {
        if (!(at(i, j) && !at(i + side, j))) { j++; continue }
        let j1 = j
        while (j1 + 1 < nz && at(i, j1 + 1) && !at(i + side, j1 + 1)) j1++
        const x = side < 0 ? X(i) : X(i + 1)
        wallBox(side < 0 ? x - WALL : x, Z(j), side < 0 ? x : x + WALL, Z(j1 + 1))
        j = j1 + 1
      }
    }
  }

  // lamps: a glowing fitting under the ceiling and a real point light
  const lights: THREE.PointLight[] = []
  for (const L of ug.lights ?? []) {
    const y = L.y ?? -CEIL - 0.25
    const c = new THREE.Color(L.color ?? '#ffd59a')
    kit.box('solid', kit.color(undefined, 'metal').multiplyScalar(0.6), 0.5, 0.08, 0.5, L.at[0], y + 0.16, L.at[1], false)
    kit.box('glow', c.clone(), 0.36, 0.1, 0.36, L.at[0], y + 0.08, L.at[1], false)
    const light = new THREE.PointLight(c, L.intensity ?? 14, L.range ?? 11, 2)
    light.position.copy(kit.world(L.at[0], y - 0.1, L.at[1]))
    light.castShadow = false
    light.name = 'map-underground-light'
    lights.push(light)
  }
  return { below: b, lights }
}

/**
 * Below ground is darker: every vertex under the ground (in any piece: stairs,
 * crates down there) is multiplied toward black by `shade`
 */
export function shadeUnderground(geos: Iterable<THREE.BufferGeometry[]>, groundY: number, shade: number) {
  if (shade <= 0) return
  const k = 1 - Math.min(1, shade)
  for (const list of geos) {
    for (const g of list) {
      const pos = g.getAttribute('position') as THREE.BufferAttribute
      const col = g.getAttribute('color') as THREE.BufferAttribute | undefined
      if (!col) continue
      let changed = false
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) - groundY
        if (y >= -0.1) continue
        // the first metre down fades in, below that the full shade
        const f = 1 - (1 - k) * Math.min(1, (-y - 0.1) / 0.9 + 0.35)
        col.setXYZ(i, col.getX(i) * f, col.getY(i) * f, col.getZ(i) * f)
        changed = true
      }
      if (changed) col.needsUpdate = true
    }
  }
}

/**
 * Cut the ground's holes: drop the triangles of a floor geometry whose middle is
 * in an open room (`all`: drop any triangle that touches one, for the far terrain
 * under the map, where the map's own ground covers what goes missing)
 */
export function cutHoles(g: THREE.BufferGeometry, anchor: THREE.Vector3, b: Below, all = false) {
  const pos = g.getAttribute('position') as THREE.BufferAttribute
  const keep: number[] = []
  const n = pos.count / 3
  for (let t = 0; t < n; t++) {
    let hole = false
    if (all) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
      for (let v = 0; v < 3; v++) {
        const x = pos.getX(t * 3 + v) - anchor.x, z = pos.getZ(t * 3 + v) - anchor.z
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z)
      }
      hole = b.rooms.some((r) => r.open && x0 < r.rect[2] && x1 > r.rect[0] && z0 < r.rect[3] && z1 > r.rect[1])
    } else {
      let x = 0, z = 0
      for (let v = 0; v < 3; v++) { x += pos.getX(t * 3 + v); z += pos.getZ(t * 3 + v) }
      hole = b.open(x / 3 - anchor.x, z / 3 - anchor.z)
    }
    if (!hole) keep.push(t)
  }
  if (keep.length === n) return
  for (const name of Object.keys(g.attributes)) {
    const a = g.getAttribute(name) as THREE.BufferAttribute
    const s = a.itemSize
    const out = new (a.array.constructor as Float32ArrayConstructor)(keep.length * 3 * s)
    keep.forEach((t, i) => out.set((a.array as Float32Array).subarray(t * 3 * s, t * 3 * s + 3 * s), i * 3 * s))
    g.setAttribute(name, new THREE.BufferAttribute(out, s, a.normalized))
  }
}
