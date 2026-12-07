import * as THREE from 'three'
import type { MapDef, XZ } from './format'
import type { Kit } from './kit'
import { materials, waterMaterial, resolveColor, mapPalette } from './palette'
import { terrainGrid, terrainHeight, fbm, toPath, type TerrainGrid } from './shared.ts'

/**
 * v2 terrain (format.ts `terrain`): the ground as a height field instead of the flat
 * y = 0 square. Drawn in chunks (each one mesh: the camera and the shadow pass skip
 * the ones out of view, and a shot only tests the chunks it passes), coarser strips
 * out to the horizon, roads and railways draped over it, the river's water, painted
 * rings, the red edge of the playable box and mountains far away (no collision,
 * outside the fog). The physics reads the same grid (shared.ts, terrainGrid), so the
 * feet, the bots, the camera and the drawn ground agree.
 */

/** Chunk size in grid cells */
const CHUNK = 35
/** How high draped things (roads, rings, the edge line) sit over the ground */
const LIFT = 0.06

export interface BuiltTerrain {
  grid: TerrainGrid
  /** Ground chunks: shots stop on them */
  hit: THREE.Mesh[]
  /** River water for the runtime (wading, swimming), in world coordinates */
  water: Array<{ box: THREE.Box3; top: number }>
  waterMat: THREE.ShaderMaterial | null
  triangles: number
  dispose(): void
}

const hash = (x: number, z: number) => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return s - Math.floor(s)
}

/** Chaikin corner cutting: a polyline with soft bends (ends kept) */
function soften(path: XZ[], rounds = 3): XZ[] {
  let p = path
  for (let r = 0; r < rounds; r++) {
    const out: XZ[] = [p[0]]
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, az] = p[i], [bx, bz] = p[i + 1]
      out.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75])
    }
    out.push(p[p.length - 1])
    p = out
  }
  return p
}

/** Points along a polyline every `step` m, with the direction there */
function along(path: XZ[], step: number) {
  const out: Array<{ x: number; z: number; tx: number; tz: number }> = []
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1]
    const L = Math.hypot(bx - ax, bz - az)
    if (L < 1e-6) continue
    const tx = (bx - ax) / L, tz = (bz - az) / L
    const n = Math.max(1, Math.round(L / step))
    for (let k = 0; k < n; k++) out.push({ x: ax + (bx - ax) * (k / n), z: az + (bz - az) * (k / n), tx, tz })
  }
  const [lx, lz] = path[path.length - 1]
  const last = out[out.length - 1]
  out.push({ x: lx, z: lz, tx: last?.tx ?? 1, tz: last?.tz ?? 0 })
  return out
}

/** Collects triangles (positions, flat colours, world-projected uvs) for one mesh */
class Tris {
  pos: number[] = []
  col: number[] = []
  uv: number[] = []
  add(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color) {
    for (const v of [a, b, c]) {
      this.pos.push(v.x, v.y, v.z)
      this.col.push(color.r, color.g, color.b)
      this.uv.push(v.x / 4, v.z / 4)
    }
  }
  get count() { return this.pos.length / 9 }
  geometry() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.computeVertexNormals()
    g.computeBoundingSphere()
    g.computeBoundingBox()
    return g
  }
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3()
const _n = new THREE.Vector3(), _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3()
const _col = new THREE.Color()

export function buildTerrain(def: MapDef, kit: Kit, anchor: THREE.Vector3, group: THREE.Group, haze: THREE.Color): BuiltTerrain | null {
  const t = def.terrain
  const grid = terrainGrid(def)
  if (!t || !grid) return null
  const pal = mapPalette(def)
  const mats = materials()
  const disposables: Array<{ dispose(): void }> = []
  const hit: THREE.Mesh[] = []
  let triangles = 0
  const water0 = Math.min(...(t.rivers ?? []).map((r) => r.water ?? -0.4), Infinity)

  // ---- colours: summer grass in patches, rock on steep slopes, sand and mud by the water
  const grass = resolveColor(undefined, pal, 'grass')
  const dry = grass.clone().lerp(new THREE.Color('#c8b765'), 0.38)
  const lush = grass.clone().multiplyScalar(0.82)
  const rock = resolveColor(undefined, pal, 'rock')
  const sand = resolveColor(undefined, pal, 'sand').multiplyScalar(0.9)
  const mud = resolveColor(undefined, pal, 'dirt').multiplyScalar(0.7)
  const paint = (cx: number, cy: number, cz: number, ny: number, out: THREE.Color) => {
    const patch = fbm(cx / 26, cz / 26, 5)
    out.copy(grass).lerp(patch > 0 ? dry : lush, Math.min(1, Math.abs(patch) * 1.6))
    if (cy < water0 + 0.25) out.copy(mud)
    else if (cy < water0 + 0.7) out.lerp(sand, 0.75)
    if (ny < 0.8) out.lerp(rock, Math.min(1, (0.8 - ny) / 0.18))
    return out.multiplyScalar(0.95 + hash(cx, cz) * 0.1)
  }

  // ---- ground: the grid in chunks (two triangles a cell, the same split the physics uses)
  const { cell, nx, nz, h } = grid
  const P = (i: number, j: number, v: THREE.Vector3) => v.set(grid.x0 + i * cell + anchor.x, h[j * nx + i] + anchor.y, grid.z0 + j * cell + anchor.z)
  const tri = (tr: Tris, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    _n.crossVectors(_e1.subVectors(b, a), _e2.subVectors(c, a)).normalize()
    paint((a.x + b.x + c.x) / 3 - anchor.x, (a.y + b.y + c.y) / 3 - anchor.y, (a.z + b.z + c.z) / 3 - anchor.z, _n.y, _col)
    tr.add(a, b, c, _col)
  }
  for (let cj = 0; cj < nz - 1; cj += CHUNK) {
    for (let ci = 0; ci < nx - 1; ci += CHUNK) {
      const tr = new Tris()
      for (let j = cj; j < Math.min(cj + CHUNK, nz - 1); j++) {
        for (let i = ci; i < Math.min(ci + CHUNK, nx - 1); i++) {
          P(i, j, _a); P(i, j + 1, _b); P(i + 1, j + 1, _c); P(i + 1, j, _d)
          tri(tr, _a, _b, _d)
          tri(tr, _b, _c, _d)
        }
      }
      const geo = tr.geometry()
      const mesh = new THREE.Mesh(geo, mats.solid)
      mesh.name = 'map-terrain'
      mesh.receiveShadow = true
      mesh.matrixAutoUpdate = false
      group.add(mesh)
      hit.push(mesh)
      disposables.push(geo)
      triangles += tr.count
    }
  }

  // ---- out to the horizon: coarse strips round the grid, from the data (rim, noise, hills),
  // tucked a little under the grid's edge so no seam shows
  const margin = t.margin ?? 60
  const C = cell * 4
  const gx0 = grid.x0, gz0 = grid.z0, gx1 = grid.x0 + (nx - 1) * cell, gz1 = grid.z0 + (nz - 1) * cell
  const M = Math.ceil(margin / C) * C
  const outer = new Tris()
  const strip = (x0: number, z0: number, x1: number, z1: number) => {
    const sx = Math.max(1, Math.round((x1 - x0) / C)), sz = Math.max(1, Math.round((z1 - z0) / C))
    const Q = (i: number, j: number, v: THREE.Vector3) => {
      const x = x0 + ((x1 - x0) * i) / sx, z = z0 + ((z1 - z0) * j) / sz
      const inside = x >= gx0 && x <= gx1 && z >= gz0 && z <= gz1
      return v.set(x + anchor.x, terrainHeight(t, def.size, x, z) - (inside ? 0.25 : 0) + anchor.y, z + anchor.z)
    }
    for (let j = 0; j < sz; j++) for (let i = 0; i < sx; i++) {
      Q(i, j, _a); Q(i, j + 1, _b); Q(i + 1, j + 1, _c); Q(i + 1, j, _d)
      tri(outer, _a, _b, _d)
      tri(outer, _b, _c, _d)
    }
  }
  strip(gx0 - M, gz0 - M, gx1 + M, gz0 + C)
  strip(gx0 - M, gz1 - C, gx1 + M, gz1 + M)
  strip(gx0 - M, gz0 + C, gx0 + C, gz1 - C)
  strip(gx1 - C, gz0 + C, gx1 + M, gz1 - C)
  {
    const geo = outer.geometry()
    const mesh = new THREE.Mesh(geo, mats.solid)
    mesh.name = 'map-terrain-outside'
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    disposables.push(geo)
    triangles += outer.count
  }

  // ---- draped things: roads, rings, the edge line (over the ground, no collision)
  const drape = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0, map: (mats.solid as THREE.MeshStandardMaterial).map, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  const paintMat = new THREE.MeshBasicMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
  disposables.push(drape, paintMat)
  const roadTris = new Tris()
  const paintTris = new Tris()
  /** A ribbon over the ground: `cols` strips across, colour per strip */
  /** roads and rails stop at the water (a bridge carries them over) */
  const wet = water0 + 0.3
  const ribbon = (tr: Tris, pts: Array<{ x: number; z: number; tx: number; tz: number }>, width: number, color: (k: number, s: number) => THREE.Color, cols = 2, lift = LIFT, dry = false) => {
    const row = (p: { x: number; z: number; tx: number; tz: number }) => {
      const out: THREE.Vector3[] = []
      for (let k = 0; k <= cols; k++) {
        const o = (k / cols - 0.5) * width
        const x = p.x - p.tz * o, z = p.z + p.tx * o
        out.push(new THREE.Vector3(x + anchor.x, grid.at(x, z) + lift + anchor.y, z + anchor.z))
      }
      return out
    }
    let prev = row(pts[0])
    for (let s = 1; s < pts.length; s++) {
      const cur = row(pts[s])
      if (dry && [...prev, ...cur].some((v) => v.y - anchor.y - lift < wet)) { prev = cur; continue }
      for (let k = 0; k < cols; k++) {
        const c = color(k, s)
        // (prev k, cur k, prev k+1) and (cur k, cur k+1, prev k+1): faces up for either turn
        const up = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3) => {
          _n.crossVectors(_e1.subVectors(b, a), _e2.subVectors(d, a))
          if (_n.y >= 0) tr.add(a, b, d, c)
          else tr.add(a, d, b, c)
        }
        up(prev[k], cur[k], prev[k + 1])
        up(cur[k], cur[k + 1], prev[k + 1])
      }
      prev = cur
    }
  }
  const dirt = resolveColor(undefined, pal, 'dirt')
  for (const r of t.roads ?? []) {
    const pts = along(soften(r.path), 1.6)
    if (r.kind === 'rail') {
      const ballast = new THREE.Color('#8b8378')
      ribbon(roadTris, pts, r.width, (_k, s) => _col.copy(ballast).multiplyScalar(0.93 + hash(s, 3) * 0.12).clone(), 2, LIFT + 0.04, true)
      // sleepers every 0.9 m, two rails over them (kit boxes: merged with the rest of the map)
      const sleeper = resolveColor(undefined, pal, 'woodDark')
      const steel = resolveColor(undefined, pal, 'metal').multiplyScalar(0.8)
      const fine = along(soften(r.path), 0.9)
      for (const p of fine) {
        if (grid.at(p.x, p.z) < wet) continue
        kit.begin(p.x, grid.at(p.x, p.z) + 0.05, p.z, (Math.atan2(p.tz, p.tx) * 180) / Math.PI)
        kit.box('planks', sleeper, 0.24, 0.12, 2.3, 0, 0.06, 0, false)
      }
      for (let s = 0; s < pts.length - 1; s++) {
        const a = pts[s], b = pts[s + 1]
        const L = Math.hypot(b.x - a.x, b.z - a.z)
        const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2
        if (grid.at(a.x, a.z) < wet || grid.at(b.x, b.z) < wet) continue
        kit.begin(mx, grid.at(mx, mz) + 0.17, mz, (Math.atan2(b.z - a.z, b.x - a.x) * 180) / Math.PI)
        for (const o of [-0.72, 0.72]) kit.box('solid', steel, L + 0.04, 0.1, 0.08, 0, 0.05, o, false)
      }
    } else {
      const base = r.surface ? resolveColor(undefined, pal, r.surface === 'grass' ? 'grass' : r.surface) : dirt
      // two wheel tracks: the outer strips a little darker
      ribbon(roadTris, pts, r.width, (k, s) => _col.copy(base).multiplyScalar((k === 0 || k === 3 ? 0.9 : 1.04) * (0.96 + hash(s, k) * 0.08)).clone(), 4, LIFT, true)
    }
  }
  for (const ring of t.rings ?? []) {
    const n = Math.max(24, Math.round(ring.radius * 4))
    const pts: Array<{ x: number; z: number; tx: number; tz: number }> = []
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2
      pts.push({ x: ring.at[0] + Math.cos(a) * ring.radius, z: ring.at[1] + Math.sin(a) * ring.radius, tx: -Math.sin(a), tz: Math.cos(a) })
    }
    const c = new THREE.Color(ring.color ?? '#f3f0e4')
    ribbon(paintTris, pts, 0.4, () => c, 1, LIFT + 0.02)
  }
  if (def.border) {
    const [W, D] = def.size
    const c = new THREE.Color(def.border.color ?? '#d8342c')
    const x = W / 2 - 0.3, z = D / 2 - 0.3
    for (const [a, b] of [[[-x, -z], [x, -z]], [[x, -z], [x, z]], [[x, z], [-x, z]], [[-x, z], [-x, -z]]] as Array<[XZ, XZ]>) {
      ribbon(paintTris, along([a, b], 1), 0.6, () => c, 1, LIFT + 0.12)
    }
  }
  for (const [tr, mat, name] of [[roadTris, drape, 'map-roads'], [paintTris, paintMat, 'map-paint']] as const) {
    if (!tr.count) continue
    const geo = tr.geometry()
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = name
    mesh.receiveShadow = mat === drape
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    disposables.push(geo)
    triangles += tr.count
  }

  // ---- river water: one coarse sheet per river over its whole course (the ground hides it
  // where it is higher), plus boxes for the runtime along the channel
  let waterMat: THREE.ShaderMaterial | null = null
  const water: BuiltTerrain['water'] = []
  for (const r of t.rivers ?? []) {
    const top = r.water ?? -0.4
    waterMat ??= waterMaterial(pal.water)
    const xs = r.path.map((p) => p[0]), zs = r.path.map((p) => p[1])
    const pad = r.width / 2 + (r.bank ?? 8)
    const x0 = Math.max(Math.min(...xs) - pad, gx0 - M), x1 = Math.min(Math.max(...xs) + pad, gx1 + M)
    const z0 = Math.max(Math.min(...zs) - pad, gz0 - M), z1 = Math.min(Math.max(...zs) + pad, gz1 + M)
    const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0, Math.max(1, Math.round((x1 - x0) / 4)), Math.max(1, Math.round((z1 - z0) / 4))).rotateX(-Math.PI / 2)
    const mesh = new THREE.Mesh(geo, waterMat)
    mesh.position.set((x0 + x1) / 2 + anchor.x, top + anchor.y, (z0 + z1) / 2 + anchor.z)
    mesh.name = 'map-water'
    mesh.renderOrder = 2
    group.add(mesh)
    disposables.push(geo)
    triangles += geo.getAttribute('position').count / 3
    const deep = Math.max(r.depth, ...(r.depths ?? [])) + 1
    for (let i = 0; i < r.path.length - 1; i++) {
      const [ax, az] = r.path[i], [bx, bz] = r.path[i + 1]
      const e = r.width / 2 + 1
      water.push({
        box: new THREE.Box3(
          new THREE.Vector3(Math.min(ax, bx) - e + anchor.x, top - deep + anchor.y, Math.min(az, bz) - e + anchor.z),
          new THREE.Vector3(Math.max(ax, bx) + e + anchor.x, top + anchor.y, Math.max(az, bz) + e + anchor.z)),
        top: top + anchor.y,
      })
    }
  }

  // ---- mountains far out: one merged mesh, not in the fog (tinted toward the haze instead)
  const bd = def.backdrop
  if (bd && (bd.mountains ?? 0) > 0) {
    const n = bd.mountains!
    const dist = bd.distance ?? Math.max(def.size[0], def.size[1]) * 0.5 + margin + 120
    const H = bd.height ?? 70
    let s = (bd.seed ?? 3) * 9301 + 49297
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
    const base = new THREE.Color(bd.color ?? '#6f7a72')
    const low = new THREE.Color('#4f6a45'), top = new THREE.Color('#d9dde0')
    const tr = new Tris()
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.25
      const d = dist * (0.85 + rnd() * 0.4)
      const hh = H * (0.55 + rnd() * 0.7)
      const rad = hh * (1.5 + rnd() * 0.8)
      const geo = new THREE.ConeGeometry(rad, hh, 9, 4).toNonIndexed()
      const p = geo.getAttribute('position') as THREE.BufferAttribute
      const cx = Math.cos(ang) * d, cz = Math.sin(ang) * d
      for (let k = 0; k < p.count; k++) {
        const y = p.getY(k) + hh / 2
        const j = y > 0.1 && y < hh - 0.1 ? 1 + (hash(p.getX(k) + i, p.getZ(k) - i) - 0.5) * 0.35 : 1
        p.setXYZ(k, p.getX(k) * j + cx + anchor.x, y - 6 + anchor.y, p.getZ(k) * j + cz + anchor.z)
      }
      for (let k = 0; k < p.count; k += 3) {
        _a.fromBufferAttribute(p, k); _b.fromBufferAttribute(p, k + 1); _c.fromBufferAttribute(p, k + 2)
        const f = ((_a.y + _b.y + _c.y) / 3 - anchor.y + 6) / hh
        _col.copy(low).lerp(base, Math.min(1, f * 2)).lerp(top, hh > H * 0.9 ? Math.max(0, (f - 0.72) * 3) : 0)
        _col.lerp(haze, 0.45).multiplyScalar(0.94 + hash(k, i) * 0.12)
        tr.add(_a, _b, _c, _col)
      }
      geo.dispose()
    }
    const geo = tr.geometry()
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = 'map-mountains'
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    disposables.push(geo, mat)
    triangles += tr.count
  }

  return {
    grid, hit, water, waterMat, triangles,
    dispose() { for (const d of disposables) d.dispose() },
  }
}

/**
 * The crosshair ray against the ground (world coordinates): the distance to where it
 * goes into the ground, or Infinity. Marches in half cells, then narrows it down.
 */
export function rayGround(grid: TerrainGrid, anchor: THREE.Vector3, o: THREE.Vector3, d: THREE.Vector3, far: number) {
  const below = (s: number) => o.y + d.y * s - anchor.y < grid.at(o.x + d.x * s - anchor.x, o.z + d.z * s - anchor.z)
  if (below(0)) return Infinity
  const step = grid.cell * 0.5
  let prev = 0
  for (let s = step; s <= far + step; s += step) {
    if (!below(s)) { prev = s; continue }
    let lo = prev, hi = s
    for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (below(m)) hi = m; else lo = m }
    return hi
  }
  return Infinity
}

/** Is a straight line clear of the ground? (world points; bots' eyes) */
export function clearOverGround(grid: TerrainGrid, anchor: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  const L = a.distanceTo(b)
  const n = Math.ceil(L / grid.cell)
  for (let k = 1; k < n; k++) {
    const f = k / n
    const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f, z = a.z + (b.z - a.z) * f
    if (y < grid.at(x - anchor.x, z - anchor.z) + anchor.y) return false
  }
  return true
}

export { toPath }
