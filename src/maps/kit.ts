import * as THREE from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Piece, Dir, Surface, PaletteKey, XYZ } from './format'
import { SURFACES, UV_SCALE, resolveColor, type MatKey } from './palette'
import { MODELS } from './assets/catalog'
import { getModel, placementScale, type ModelPlacement } from './assets/models'

/**
 * The modular low-poly kit, built in code. Each piece adds triangles to shared
 * per-material buckets (merged into one mesh per material afterwards) and its
 * own collision boxes, plus any volumes it brings (jump pad, trap, ladder).
 *
 * Piece space: x along the piece (east at rot 0), z toward the viewer (south),
 * "forward"/"up the ramp" is -z (north). Rotations are clockwise from above.
 */

export const DIR_DEG: Record<Dir, number> = { n: 0, e: 90, s: 180, w: 270 }

export interface PadVol { pos: THREE.Vector3; vel: THREE.Vector3; radius: number }
export interface TrapVol { box: THREE.Box3; kind: 'spikes' | 'fire'; cycle: [number, number]; flames: THREE.BufferGeometry[]; mesh?: THREE.Mesh }
export interface LadderVol { box: THREE.Box3; out: THREE.Vector3; top: number }

const GRAVITY = 20
/** Ramps' hidden collision steps (m) */
const RAMP_STEP = 0.12

let seed = 1
export function reseed(s: number) { seed = s >>> 0 || 1 }
export const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

const _v = new THREE.Vector3()
const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _c = new THREE.Vector3()
const _n = new THREE.Vector3()

export class Kit {
  readonly geos = new Map<string, THREE.BufferGeometry[]>()
  readonly colliders: THREE.Box3[] = []
  readonly pads: PadVol[] = []
  readonly traps: TrapVol[] = []
  readonly ladders: LadderVol[] = []
  private piece = new THREE.Matrix4()
  private stack: THREE.Matrix4[] = []
  private cur = new THREE.Matrix4()
  /** Map space → world (the anchor) */
  readonly toWorld: THREE.Matrix4
  readonly pal: Record<PaletteKey, string>

  constructor(toWorld: THREE.Matrix4, pal: Record<PaletteKey, string>) {
    this.toWorld = toWorld
    this.pal = pal
  }

  color(c: string | undefined, fallback: PaletteKey) {
    return resolveColor(c, this.pal, fallback)
  }

  /** Start a piece: its origin (map space) and turn (degrees clockwise) */
  begin(x: number, y: number, z: number, deg: number) {
    this.piece.makeRotationY(-deg * Math.PI / 180).setPosition(x, y, z).premultiply(this.toWorld)
    this.cur.copy(this.piece)
    this.stack.length = 0
  }

  /** Nest a local transform (shack walls, roof halves) */
  push(local: THREE.Matrix4) {
    this.stack.push(this.cur.clone())
    this.cur.multiply(local)
  }

  pop() {
    this.cur.copy(this.stack.pop()!)
  }

  /** Add a geometry in the current piece space; colours each triangle with a little jitter */
  add(mat: MatKey, geo: THREE.BufferGeometry, color: THREE.Color, local?: THREE.Matrix4, opts: { jitter?: number; floor?: boolean } = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone()
    g.deleteAttribute('uv')
    if (!g.getAttribute('normal')) g.computeVertexNormals()
    const m = local ? this.cur.clone().multiply(local) : this.cur
    g.applyMatrix4(m)
    const pos = g.getAttribute('position') as THREE.BufferAttribute
    const n = pos.count
    const col = new Float32Array(n * 3)
    const uv = new Float32Array(n * 2)
    const jitter = opts.jitter ?? 0.05
    const s = UV_SCALE[mat]
    for (let t = 0; t < n; t += 3) {
      const k = 1 + (rnd() * 2 - 1) * jitter
      _a.fromBufferAttribute(pos, t)
      _b.fromBufferAttribute(pos, t + 1)
      _c.fromBufferAttribute(pos, t + 2)
      _n.subVectors(_c, _b).cross(_v.subVectors(_a, _b)).normalize()
      const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z)
      for (let i = 0; i < 3; i++) {
        const j = t + i
        col[j * 3] = color.r * k
        col[j * 3 + 1] = color.g * k
        col[j * 3 + 2] = color.b * k
        _v.fromBufferAttribute(pos, j)
        // world-projected UVs: the texture is the same size on every piece
        if (ay >= ax && ay >= az) { uv[j * 2] = _v.x / s; uv[j * 2 + 1] = _v.z / s }
        else if (ax >= az) { uv[j * 2] = _v.z / s; uv[j * 2 + 1] = _v.y / s }
        else { uv[j * 2] = _v.x / s; uv[j * 2 + 1] = _v.y / s }
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    // only the attributes every bucket shares
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name)
    g.morphAttributes = {}
    const key = opts.floor ? `${mat}:floor` : mat
    let list = this.geos.get(key)
    if (!list) this.geos.set(key, (list = []))
    list.push(g)
    if (g !== geo) geo.dispose()
    return g
  }

  /** A collision box in piece space (any rotation: its world AABB) */
  collide(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const b = new THREE.Box3()
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) b.expandByPoint(_v.set(x, y, z).applyMatrix4(this.cur))
    this.colliders.push(b)
    return b
  }

  /** A world AABB of a piece-space box, without colliding (volumes) */
  volume(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const b = this.collide(x0, y0, z0, x1, y1, z1)
    this.colliders.pop()
    return b
  }

  /** Box by centre and size, in piece space; collides unless told not to */
  box(mat: MatKey, color: THREE.Color, w: number, h: number, d: number, cx: number, cy: number, cz: number, collide = true, opts: { jitter?: number; floor?: boolean } = {}) {
    this.add(mat, new THREE.BoxGeometry(w, h, d), color, new THREE.Matrix4().makeTranslation(cx, cy, cz), opts)
    if (collide) this.collide(cx - w / 2, cy - h / 2, cz - d / 2, cx + w / 2, cy + h / 2, cz + d / 2)
  }

  /** Bought-in models placed so far (src/maps/assets): become InstancedMeshes in build.ts */
  readonly models: ModelPlacement[] = []

  /** How many geometries each bucket holds now (see dropSince) */
  mark() {
    return new Map([...this.geos].map(([key, list]) => [key, list.length]))
  }

  /** Throw away the triangles added since `mark()`, keep their collision and volumes */
  dropSince(m: Map<string, number>) {
    for (const [key, list] of this.geos) for (const g of list.splice(m.get(key) ?? 0)) g.dispose()
  }

  /** The current piece transform (piece space → world) */
  current() {
    return this.cur.clone()
  }

  /** A point in piece space → world */
  world(x: number, y: number, z: number) {
    return new THREE.Vector3(x, y, z).applyMatrix4(this.cur)
  }

  /** A direction in piece space → world */
  worldDir(x: number, z: number) {
    const o = this.world(0, 0, 0)
    return this.world(x, 0, z).sub(o).setY(0).normalize()
  }
}

const surf = (s: Surface | undefined, fallback: Surface) => SURFACES[s ?? fallback]
const T = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z)
const RY = (deg: number) => new THREE.Matrix4().makeRotationY(-deg * Math.PI / 180)

/** A wedge: full height at z = -len/2, nothing at +len/2 (bottom face left out) */
function wedge(w: number, len: number, h: number) {
  const x0 = -w / 2, x1 = w / 2, zf = -len / 2, zb = len / 2
  const p = [
    // slope
    x0, 0, zb, x1, 0, zb, x1, h, zf, x0, 0, zb, x1, h, zf, x0, h, zf,
    // back (tall end)
    x1, 0, zf, x0, 0, zf, x0, h, zf, x1, 0, zf, x0, h, zf, x1, h, zf,
    // sides
    x0, 0, zb, x0, h, zf, x0, 0, zf,
    x1, 0, zb, x1, 0, zf, x1, h, zf,
  ]
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  g.computeVertexNormals()
  return g
}

/** Gable roof prism, ridge along x: eaves at y = 0, ridge at y = rise */
function gable(w: number, d: number, rise: number) {
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2
  const p = [
    x0, 0, z1, x1, 0, z1, x1, rise, 0, x0, 0, z1, x1, rise, 0, x0, rise, 0,
    x1, 0, z0, x0, 0, z0, x0, rise, 0, x1, 0, z0, x0, rise, 0, x1, rise, 0,
    x0, 0, z0, x0, 0, z1, x0, rise, 0,
    x1, 0, z1, x1, 0, z0, x1, rise, 0,
  ]
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  g.computeVertexNormals()
  return g
}

/** A lumpy low-poly rock (welded so the dents do not crack it) */
function rockGeo(r: number) {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(r, 0)
  g.deleteAttribute('normal')
  g.deleteAttribute('uv')
  g = mergeVertices(g)
  const pos = g.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i).multiplyScalar(0.78 + rnd() * 0.44)
    _v.y *= 0.72
    pos.setXYZ(i, _v.x, _v.y, _v.z)
  }
  const out = g.toNonIndexed()
  out.computeVertexNormals()
  g.dispose()
  return out
}

/** Wall segment along local x (also used by the shack) */
function wall(k: Kit, len: number, h: number, t: number, variant: string, mat: MatKey, color: THREE.Color) {
  const dark = color.clone().multiplyScalar(0.72)
  // a darker plinth: reads as low-poly detail and hides the floor seam
  k.box(mat, dark, len + 0.02, 0.22, t + 0.06, 0, 0.11, 0, false)
  if (variant === 'window' && len >= 1.2 && h >= 2.3) {
    const ow = Math.min(1.2, len - 0.6), sill = 1.0, head = 2.0
    const jw = (len - ow) / 2
    k.box(mat, color, len, sill, t, 0, sill / 2, 0)
    k.box(mat, color, len, h - head, t, 0, (head + h) / 2, 0)
    k.box(mat, color, jw, head - sill, t, -(ow + jw) / 2, (sill + head) / 2, 0)
    k.box(mat, color, jw, head - sill, t, (ow + jw) / 2, (sill + head) / 2, 0)
    k.box('solid', dark, ow + 0.1, 0.06, t + 0.14, 0, sill + 0.03, 0, false)
  } else if (variant === 'door' && len >= 1.6) {
    const ow = Math.min(1.4, len - 0.4), dh = Math.min(2.4, h - 0.3)
    const jw = (len - ow) / 2
    k.box(mat, color, jw, dh, t, -(ow + jw) / 2, dh / 2, 0)
    k.box(mat, color, jw, dh, t, (ow + jw) / 2, dh / 2, 0)
    k.box(mat, color, len, h - dh, t, 0, (dh + h) / 2, 0)
  } else {
    k.box(mat, color, len, h, t, 0, h / 2, 0)
  }
}

function railing(k: Kit, len: number, h: number) {
  const metal = k.color(undefined, 'metal')
  const n = Math.max(2, Math.round(len / 1.2) + 1)
  for (let i = 0; i < n; i++) k.box('solid', metal, 0.08, h, 0.08, -len / 2 + (len * i) / (n - 1), h / 2, 0, false)
  k.box('solid', metal, len, 0.07, 0.09, 0, h, 0, false)
  k.box('solid', metal, len, 0.05, 0.06, 0, h * 0.5, 0, false)
  k.collide(-len / 2, 0, -0.06, len / 2, h, 0.06)
}

function roof(k: Kit, w: number, d: number, kind: string, rise: number, color: THREE.Color) {
  if (kind === 'flat') {
    k.box('panels', color, w, 0.25, d, 0, 0.125, 0)
    return
  }
  if (kind === 'shed') {
    // up toward -z
    k.add('planks', wedge(w, d, rise), color)
    k.add('planks', new THREE.BoxGeometry(w, 0.12, d), color, T(0, -0.06, 0))
  } else {
    k.add('planks', gable(w, d, rise), color)
    k.add('solid', new THREE.BoxGeometry(w + 0.08, 0.14, 0.18), color.clone().multiplyScalar(0.75), T(0, rise, 0))
  }
  // walkable: stepped boxes under the slope
  const n = 4
  for (let i = 1; i <= n; i++) {
    const top = (rise * i) / n
    const f = (i - 0.5) / n
    if (kind === 'shed') k.collide(-w / 2, 0, -d / 2, w / 2, top, d / 2 - d * f)
    else k.collide(-w / 2, 0, -(d / 2) * (1 - f), w / 2, top, (d / 2) * (1 - f))
  }
}

/** Everything one piece adds */
export function buildPiece(k: Kit, p: Piece, toMapWorld: (x: number, y: number, z: number) => THREE.Vector3) {
  const y = p.y ?? 0
  const dirDeg = 'dir' in p && p.dir ? DIR_DEG[p.dir] : undefined
  k.begin(p.at[0], y, p.at[1], p.rot ?? dirDeg ?? 0)

  switch (p.type) {
    case 'block': {
      const s = surf(p.surface, 'concrete')
      const [w, h, d] = p.size
      k.box(s.mat, k.color(p.color, s.color), w, h, d, 0, h / 2, 0)
      break
    }
    case 'floor': {
      const s = surf(p.surface, 'concrete')
      const [w, d] = p.size
      const c = k.color(p.color, s.color)
      if (y > 0.05) k.box(s.mat, c, w, 0.2, d, 0, -0.1, 0)
      else k.add(s.mat, new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), c, T(0, 0.02, 0), { floor: true, jitter: 0.03 })
      break
    }
    case 'wall': {
      const s = surf(p.surface, 'concrete')
      const len = p.len ?? 2
      const variant = p.variant ?? 'plain'
      const h = p.height ?? (variant === 'half' ? 1.1 : 3)
      wall(k, len, h, p.thick ?? 0.3, variant, s.mat, k.color(p.color, s.color))
      break
    }
    case 'ramp': {
      const s = surf(p.surface, 'concrete')
      const [w, len] = p.size
      const h = p.height
      k.add(s.mat, wedge(w, len, h), k.color(p.color, s.color))
      const n = Math.max(1, Math.ceil(h / RAMP_STEP))
      const dh = h / n
      for (let i = 1; i <= n; i++) {
        const zk = len / 2 - ((i - 0.5) * dh * len) / h
        k.collide(-w / 2, 0, -len / 2, w / 2, i * dh, zk)
      }
      break
    }
    case 'stairs': {
      const s = surf(p.surface, 'concrete')
      const [w, len] = p.size
      const n = Math.max(1, Math.round(p.height / 0.22))
      const dh = p.height / n
      const run = len / n
      const c = k.color(p.color, s.color)
      for (let i = 1; i <= n; i++) {
        const z1 = len / 2 - (i - 1) * run
        const z0 = z1 - run
        k.box(s.mat, i % 2 ? c : c.clone().multiplyScalar(0.94), w, i * dh, run, 0, (i * dh) / 2, (z0 + z1) / 2)
      }
      break
    }
    case 'pillar': {
      const h = p.height ?? 3
      const s = p.size ?? 0.6
      const c = k.color(p.color, 'concreteDark')
      if (p.round) k.add('solid', new THREE.CylinderGeometry(s / 2, s / 2, h, 8), c, T(0, h / 2, 0))
      else k.box('panels', c, s, h, s, 0, h / 2, 0, false)
      k.box('solid', c.clone().multiplyScalar(0.8), s + 0.14, 0.2, s + 0.14, 0, h - 0.1, 0, false)
      k.collide(-s / 2, 0, -s / 2, s / 2, h, s / 2)
      break
    }
    case 'platform': {
      const s = surf(p.surface, 'concrete')
      const [w, d] = p.size
      const h = p.height
      const top = k.color(p.color, s.color)
      const side = k.color(undefined, 'concreteDark')
      const under = p.under ?? 'solid'
      if (under === 'solid') {
        k.box('panels', side, w, h - 0.08, d, 0, (h - 0.08) / 2, 0, false)
        k.box(s.mat, top, w + 0.06, 0.08, d + 0.06, 0, h - 0.04, 0, false)
        k.collide(-w / 2, 0, -d / 2, w / 2, h, d / 2)
      } else {
        k.box(s.mat, top, w, 0.3, d, 0, h - 0.15, 0)
        if (under === 'legs') {
          const lx = w / 2 - 0.3, lz = d / 2 - 0.3
          for (const [x, z] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) k.box('solid', side, 0.3, h - 0.3, 0.3, x, (h - 0.3) / 2, z)
        }
      }
      break
    }
    case 'bridge': {
      const s = surf(p.surface, 'wood')
      const w = p.width ?? 3
      const h = p.height
      k.box(s.mat, k.color(p.color, s.color), p.len, 0.3, w, 0, h - 0.15, 0)
      for (const z of [-w / 2 + 0.05, w / 2 - 0.05]) {
        k.push(T(0, h, z))
        railing(k, p.len, 1.0)
        k.pop()
      }
      break
    }
    case 'railing':
      railing(k, p.len ?? 2, p.height ?? 1)
      break
    case 'crate': {
      const s = p.size ?? 1.2
      const c = k.color(p.color, 'wood')
      const dark = c.clone().multiplyScalar(0.62)
      k.box('planks', c, s, s, s, 0, s / 2, 0)
      // frame on the edges
      const e = 0.09
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.box('solid', dark, e, s + 0.01, e, (x * (s - e)) / 2 + x * 0.01, s / 2, (z * (s - e)) / 2 + z * 0.01, false)
      for (const yy of [e / 2, s - e / 2]) {
        k.box('solid', dark, s + 0.03, e, e, 0, yy, s / 2, false)
        k.box('solid', dark, s + 0.03, e, e, 0, yy, -s / 2, false)
      }
      break
    }
    case 'barrel': {
      const c = k.color(p.color, p.explosive ? 'teamA' : 'rust')
      k.add('solid', new THREE.CylinderGeometry(0.36, 0.36, 1.05, 10), c, T(0, 0.525, 0))
      const band = c.clone().multiplyScalar(0.6)
      for (const yy of [0.22, 0.83]) k.add('solid', new THREE.CylinderGeometry(0.375, 0.375, 0.06, 10), band, T(0, yy, 0))
      if (p.explosive) k.add('glow', new THREE.CylinderGeometry(0.37, 0.37, 0.12, 10), k.color(undefined, 'accent'), T(0, 0.525, 0))
      k.collide(-0.36, 0, -0.36, 0.36, 1.05, 0.36)
      break
    }
    case 'sandbags': {
      const len = p.len ?? 2
      const c = k.color(p.color, 'sandbag')
      const per = Math.max(2, Math.round(len / 0.55))
      for (let row = 0; row < 3; row++) {
        const off = row % 2 ? 0.27 : 0
        for (let i = 0; i < per - (row % 2); i++) {
          const x = -len / 2 + 0.28 + off + (i * (len - 0.56)) / Math.max(1, per - 1)
          const g = new THREE.IcosahedronGeometry(0.5, 0)
          k.add('solid', g, c.clone().multiplyScalar(0.92 + rnd() * 0.16), new THREE.Matrix4().compose(
            _v.set(x, 0.16 + row * 0.27, (rnd() - 0.5) * 0.06), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (rnd() - 0.5) * 0.3, 0)), new THREE.Vector3(0.58, 0.34, 0.62)), { jitter: 0.08 })
        }
      }
      k.collide(-len / 2, 0, -0.3, len / 2, 0.9, 0.3)
      break
    }
    case 'roof': {
      const [w, d] = p.size
      roof(k, w, d, p.kind ?? 'gable', p.rise ?? 1.2, k.color(p.color, 'roof'))
      break
    }
    case 'tunnel': {
      const W = p.width ?? 4, H = p.height ?? 2.6, L = p.len
      const t = 0.5
      const c = k.color(p.color, 'concrete')
      const dark = k.color(undefined, 'concreteDark')
      for (const side of [-1, 1]) {
        k.box('panels', c, L, H, t, 0, H / 2, side * (W / 2 + t / 2))
        // chamfer in the upper inner corner (low-poly culvert look)
        const ch = new THREE.BoxGeometry(L, 0.5, 0.5)
        k.add('panels', ch, dark, new THREE.Matrix4().compose(_v.set(0, H - 0.05, side * (W / 2 - 0.05)), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 4, 0, 0)), new THREE.Vector3(1, 1, 1)))
      }
      k.box('panels', c, L, t, W + 2 * t, 0, H + t / 2, 0)
      // lit strip along the ceiling
      k.box('glow', k.color(undefined, 'accent').multiplyScalar(0.75), L - 1.2, 0.03, 0.1, 0, H - 0.015, 0, false)
      // a lip at both mouths
      for (const end of [-1, 1]) k.box('solid', dark, 0.25, 0.3, W + 2 * t + 0.1, end * (L / 2 - 0.12), H + t + 0.15, 0, false)
      break
    }
    case 'shack': {
      const [w, d] = p.size
      const h = p.height ?? 2.6
      const t = 0.2
      const wood = k.color(p.color, 'wood')
      const door = p.door ?? 's'
      const windows = new Set(p.windows ?? [])
      // each side: centre, length, turn (outward-facing wall runs along its local x)
      const sides: Array<[Dir, number, number, number, number]> = [
        ['n', 0, -d / 2 + t / 2, w, 0],
        ['s', 0, d / 2 - t / 2, w, 0],
        ['e', w / 2 - t / 2, 0, d - 2 * t, 90],
        ['w', -w / 2 + t / 2, 0, d - 2 * t, 90],
      ]
      for (const [side, x, z, len, deg] of sides) {
        k.push(T(x, 0, z).multiply(RY(deg)))
        wall(k, len, h, t, side === door ? 'door' : windows.has(side) ? 'window' : 'plain', 'planks', wood)
        k.pop()
      }
      k.add('planks', new THREE.PlaneGeometry(w - 0.1, d - 0.1).rotateX(-Math.PI / 2), k.color(undefined, 'woodDark'), T(0, 0.03, 0), { floor: true })
      k.push(T(0, h, 0))
      roof(k, w + 0.6, d + 0.6, 'gable', 1.1, k.color(undefined, 'roof'))
      k.pop()
      break
    }
    case 'tree': {
      const kind = p.kind ?? 'pine'
      const h = p.height ?? (kind === 'pine' ? 6 : 5)
      const trunk = k.color(undefined, 'trunk')
      const leaf = k.color(p.color, 'leaf')
      const leafDark = k.color(undefined, 'leafDark')
      if (kind === 'pine') {
        k.add('solid', new THREE.CylinderGeometry(0.12, 0.22, h * 0.45, 6), trunk, T(0, h * 0.225, 0))
        for (let i = 0; i < 3; i++) {
          const r = h * (0.27 - i * 0.065)
          const ch = h * 0.36
          k.add('leaf', new THREE.ConeGeometry(r, ch, 7), i % 2 ? leaf : leafDark, new THREE.Matrix4().compose(_v.set(0, h * 0.32 + i * h * 0.2 + ch / 2, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd() * 3, 0)), new THREE.Vector3(1, 1, 1)), { jitter: 0.07 })
        }
      } else if (kind === 'round') {
        k.add('solid', new THREE.CylinderGeometry(0.14, 0.24, h * 0.55, 6), trunk, T(0, h * 0.275, 0))
        for (let i = 0; i < 3; i++) {
          const r = h * (0.24 - i * 0.03)
          k.add('leaf', new THREE.IcosahedronGeometry(r, 0), i % 2 ? leaf : leafDark, T((rnd() - 0.5) * h * 0.2, h * (0.62 + i * 0.12), (rnd() - 0.5) * h * 0.2), { jitter: 0.08 })
        }
      } else if (kind === 'palm') {
        // a leaning trunk in four segments, a crown of drooping fronds
        const lean = (rnd() - 0.5) * 0.5
        const seg = 4
        let px = 0, py = 0
        for (let i = 0; i < seg; i++) {
          const a = lean * (i + 1) / seg
          const l = (h * 0.9) / seg
          const r0 = 0.2 - i * 0.03
          k.add('solid', new THREE.CylinderGeometry(r0 - 0.03, r0, l, 6), trunk.clone().multiplyScalar(1.08 - i * 0.04), new THREE.Matrix4().compose(_v.set(px + Math.sin(a) * l / 2, py + Math.cos(a) * l / 2, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -a)), new THREE.Vector3(1, 1, 1)))
          px += Math.sin(a) * l
          py += Math.cos(a) * l
        }
        const fronds = 7
        for (let i = 0; i < fronds; i++) {
          const yaw = (i / fronds) * Math.PI * 2 + rnd() * 0.4
          const len = h * (0.36 + rnd() * 0.08)
          const frond = new THREE.ConeGeometry(0.42, len, 3, 1).rotateX(Math.PI / 2).scale(1, 0.25, 1).translate(0, 0, len / 2)
          k.add('leaf', frond, i % 2 ? leaf : leafDark, new THREE.Matrix4().compose(_v.set(px, py, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.45 + rnd() * 0.25, yaw, 0, 'YXZ')), new THREE.Vector3(1, 1, 1)), { jitter: 0.08 })
        }
      } else {
        k.add('solid', new THREE.CylinderGeometry(0.1, 0.22, h, 5), trunk, T(0, h / 2, 0))
        for (let i = 0; i < 3; i++) {
          const a = rnd() * Math.PI * 2
          k.add('solid', new THREE.CylinderGeometry(0.04, 0.08, h * 0.35, 4), trunk, new THREE.Matrix4().compose(_v.set(Math.cos(a) * 0.3, h * (0.5 + i * 0.13), Math.sin(a) * 0.3), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9)), new THREE.Vector3(1, 1, 1)))
        }
      }
      k.collide(-0.25, 0, -0.25, 0.25, h * 0.6, 0.25)
      break
    }
    case 'rock': {
      const s = p.size ?? 1.6
      if (p.seed !== undefined) reseed(p.seed)
      const g = rockGeo(s / 2)
      g.computeBoundingBox()
      const bb = g.boundingBox!
      const lift = -bb.min.y * 0.75
      k.add('solid', g, k.color(p.color, 'rock'), T(0, lift, 0), { jitter: 0.09 })
      const f = 0.82
      k.collide(bb.min.x * f, 0, bb.min.z * f, bb.max.x * f, (bb.max.y + lift) * 0.95, bb.max.z * f)
      break
    }
    case 'bush': {
      const s = p.size ?? 1.2
      const leaf = k.color(p.color, 'leafDark')
      for (let i = 0; i < 3; i++) k.add('leaf', new THREE.IcosahedronGeometry(s * (0.42 - i * 0.06), 0), leaf.clone().multiplyScalar(0.9 + rnd() * 0.25), T((rnd() - 0.5) * s * 0.6, s * 0.3, (rnd() - 0.5) * s * 0.6), { jitter: 0.1 })
      break
    }
    case 'vehicle': {
      const kind = p.kind ?? 'jeep'
      const body = k.color(p.color, 'vehicle')
      const dark = body.clone().multiplyScalar(0.6)
      const tyre = new THREE.Color(0x222428)
      const glass = k.color(undefined, 'glass')
      const wheel = (x: number, z: number, r: number) => k.add('solid', new THREE.CylinderGeometry(r, r, 0.32, 8).rotateZ(Math.PI / 2), tyre, T(x, r, z))
      if (kind === 'jeep') {
        // nose toward -z
        k.box('solid', body, 1.8, 0.7, 3.6, 0, 0.75, 0, false)
        k.box('solid', body, 1.7, 0.25, 1.3, 0, 1.2, -1.1, false)
        k.box('solid', glass, 1.6, 0.6, 0.08, 0, 1.45, -0.4, false)
        k.box('solid', dark, 0.08, 0.7, 0.08, -0.8, 1.45, -0.4, false)
        k.box('solid', dark, 0.08, 0.7, 0.08, 0.8, 1.45, -0.4, false)
        k.box('solid', dark, 1.7, 0.08, 0.08, 0, 1.8, 0.6, false)
        k.box('solid', dark, 0.08, 0.7, 0.08, -0.8, 1.45, 0.6, false)
        k.box('solid', dark, 0.08, 0.7, 0.08, 0.8, 1.45, 0.6, false)
        k.box('solid', dark, 1.9, 0.18, 0.2, 0, 0.5, -1.85, false)
        k.box('glow', k.color(undefined, 'accent'), 0.3, 0.14, 0.04, -0.6, 0.9, -1.81, false)
        k.box('glow', k.color(undefined, 'accent'), 0.3, 0.14, 0.04, 0.6, 0.9, -1.81, false)
        for (const [x, z] of [[-0.85, -1.2], [0.85, -1.2], [-0.85, 1.2], [0.85, 1.2]]) wheel(x, z, 0.42)
        k.add('solid', new THREE.CylinderGeometry(0.36, 0.36, 0.25, 8).rotateX(Math.PI / 2), tyre, T(0, 0.95, 1.95))
        k.collide(-0.95, 0, -1.9, 0.95, 1.15, 1.9)
      } else {
        // cab at the front (-z), canvas-covered bed behind
        k.box('solid', body, 2.3, 1.7, 1.9, 0, 1.35, -2.1, false)
        k.box('solid', glass, 2.0, 0.6, 0.08, 0, 1.75, -3.06, false)
        k.box('solid', dark, 2.4, 0.5, 6.0, 0, 0.65, 0, false)
        k.box('planks', body.clone().multiplyScalar(0.85), 2.3, 0.6, 3.9, 0, 1.2, 0.95, false)
        k.add('solid', new THREE.CylinderGeometry(1.15, 1.15, 3.9, 6, 1, false, Math.PI / 2, Math.PI).rotateX(Math.PI / 2), k.color(undefined, 'sandbag'), new THREE.Matrix4().makeTranslation(0, 1.5, 0.95).multiply(new THREE.Matrix4().makeScale(1, 0.85, 1)))
        for (const [x, z] of [[-1.05, -2.1], [1.05, -2.1], [-1.05, 0.6], [1.05, 0.6], [-1.05, 1.9], [1.05, 1.9]]) wheel(x, z, 0.5)
        k.collide(-1.2, 0, -3.05, 1.2, 2.2, -1.15)
        k.collide(-1.2, 0, -1.15, 1.2, 2.5, 2.95)
      }
      break
    }
    case 'jump-pad': {
      const metal = k.color(undefined, 'metal')
      const glow = k.color(p.color, 'glow')
      k.add('solid', new THREE.CylinderGeometry(1.0, 1.15, 0.16, 8), metal, T(0, 0.08, 0))
      k.add('glow', new THREE.CylinderGeometry(0.8, 0.8, 0.04, 8), glow, T(0, 0.17, 0))
      k.add('solid', new THREE.CylinderGeometry(0.55, 0.55, 0.05, 8), metal.clone().multiplyScalar(0.7), T(0, 0.19, 0))
      // chevron toward where it throws you
      const from = k.world(0, 0, 0)
      const to = toMapWorld(p.to[0], p.to[1], p.to[2])
      const ang = Math.atan2(to.x - from.x, -(to.z - from.z))
      k.begin(p.at[0], y, p.at[1], (ang * 180) / Math.PI)
      for (const zz of [0.2, -0.15]) {
        const g = new THREE.ConeGeometry(0.28, 0.4, 3).rotateX(-Math.PI / 2)
        k.add('glow', g, glow, new THREE.Matrix4().makeTranslation(0, 0.23, zz).multiply(new THREE.Matrix4().makeScale(1, 0.15, 1)))
      }
      k.collide(-0.9, 0, -0.9, 0.9, 0.16, 0.9)
      k.pads.push({ pos: from.setY(from.y + 0.16), vel: launch(from, to), radius: 0.95 })
      break
    }
    case 'trap': {
      const [w, d] = p.size ?? [2, 2]
      const metal = k.color(undefined, 'metal')
      if (p.kind === 'spikes') {
        k.box('solid', k.color(undefined, 'concreteDark').multiplyScalar(0.6), w, 0.06, d, 0, 0.03, 0, false)
        const nx = Math.max(1, Math.round(w / 0.45)), nz = Math.max(1, Math.round(d / 0.45))
        for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
          k.add('solid', new THREE.ConeGeometry(0.11, 0.5, 4), metal, T(-w / 2 + (i + 0.5) * (w / nx), 0.3, -d / 2 + (j + 0.5) * (d / nz)), { jitter: 0.1 })
        }
        // warning stripes round the edge
        k.box('glow', k.color(undefined, 'accent').multiplyScalar(0.7), w + 0.2, 0.04, 0.12, 0, 0.02, -d / 2 - 0.06, false)
        k.box('glow', k.color(undefined, 'accent').multiplyScalar(0.7), w + 0.2, 0.04, 0.12, 0, 0.02, d / 2 + 0.06, false)
        k.traps.push({ box: k.volume(-w / 2, 0, -d / 2, w / 2, 0.6, d / 2), kind: 'spikes', cycle: [1, 0], flames: [] })
      } else {
        k.add('grate', new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), k.color(undefined, 'grate').multiplyScalar(0.6), T(0, 0.03, 0), { floor: true })
        k.box('glow', k.color(undefined, 'fire').multiplyScalar(0.5), w + 0.15, 0.05, 0.12, 0, 0.025, -d / 2 - 0.06, false)
        k.box('glow', k.color(undefined, 'fire').multiplyScalar(0.5), w + 0.15, 0.05, 0.12, 0, 0.025, d / 2 + 0.06, false)
        // the flames are their own mesh so they can go out
        const flames: THREE.BufferGeometry[] = []
        const fire = k.color(undefined, 'fire')
        const hot = k.color(undefined, 'accent')
        const nx = Math.max(2, Math.round(w / 0.6)), nz = Math.max(2, Math.round(d / 0.6))
        const tall = Math.min(2.2, Math.max(w, d) * 0.7)
        const before = k.geos.get('fire')?.length ?? 0
        for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
          const fh = tall * (0.6 + rnd() * 0.45)
          k.add('fire', new THREE.ConeGeometry(Math.min(0.24, w / nx * 0.6), fh, 5), rnd() > 0.4 ? fire : hot, T(-w / 2 + (i + 0.5) * (w / nx), fh / 2 + 0.05, -d / 2 + (j + 0.5) * (d / nz)), { jitter: 0.15 })
        }
        const list = k.geos.get('fire')!
        flames.push(...list.splice(before))
        k.traps.push({ box: k.volume(-w / 2, 0, -d / 2, w / 2, 2.2, d / 2), kind: 'fire', cycle: p.cycle ?? [2, 3], flames })
      }
      break
    }
    case 'ladder': {
      // ladder at local z = 0 on the face of a wall/platform to the north (-z); climbed from the south side
      const h = p.height
      const metal = k.color(p.color, 'accent').multiplyScalar(0.85)
      for (const x of [-0.28, 0.28]) k.box('solid', metal, 0.07, h + 0.9, 0.07, x, (h + 0.9) / 2, 0.04, false)
      const n = Math.round(h / 0.3)
      for (let i = 1; i <= n; i++) k.box('solid', metal, 0.56, 0.05, 0.05, 0, (i * h) / n - 0.1, 0.04, false)
      k.ladders.push({ box: k.volume(-0.5, 0, -0.1, 0.5, h + 0.15, 0.75), out: k.worldDir(0, -1), top: k.world(0, h, 0).y })
      break
    }
    case 'lamp': {
      const h = p.height ?? 3.2
      const metal = k.color(undefined, 'metal').multiplyScalar(0.7)
      k.box('solid', metal, 0.12, h, 0.12, 0, h / 2, 0, false)
      k.box('solid', metal, 0.12, 0.1, 0.8, 0, h, -0.35, false)
      k.box('glow', k.color(p.color, 'accent'), 0.3, 0.1, 0.3, 0, h - 0.1, -0.65, false)
      k.collide(-0.08, 0, -0.08, 0.08, h, 0.08)
      break
    }
    case 'model': {
      const spec = MODELS[p.model]
      const data = spec ? getModel(p.model) : undefined
      const fb = p.fallback
      if (fb) {
        // the fallback always builds: its collision, volumes and seeded randomness are the
        // gameplay, whether or not the model loaded; its triangles go when the model is there
        const m = k.mark()
        const dir = p.dir && !('dir' in fb && fb.dir) ? { dir: p.dir } : {}
        buildPiece(k, { ...fb, at: p.at, y: p.y, rot: p.rot, id: p.id, ...dir } as Piece, toMapWorld)
        if (data) k.dropSince(m)
        k.begin(p.at[0], y, p.at[1], p.rot ?? dirDeg ?? 0)
      }
      if (!spec || !data) break
      const s = placementScale(spec, data, fb, p.scale ?? 1)
      const local = new THREE.Matrix4().compose(
        _v.set(0, -(spec.sink ?? 0) * data.size.y * s.y, 0),
        new THREE.Quaternion().setFromAxisAngle(_n.set(0, 1, 0), (-((spec.yaw ?? 0) + (spec.spin ? spinOf(p.at) : 0)) * Math.PI) / 180),
        s,
      )
      k.models.push({ model: p.model, matrix: k.current().multiply(local), main: p.color ?? spec.main?.(fb) ?? null })
      if (!fb && p.collide !== 'none') {
        const half = data.size
        const b = new THREE.Box3()
        for (const x of [-half.x / 2, half.x / 2]) for (const yy of [0, half.y]) for (const z of [-half.z / 2, half.z / 2]) b.expandByPoint(_a.set(x, yy, z).applyMatrix4(local))
        k.collide(b.min.x, Math.max(0, b.min.y), b.min.z, b.max.x, b.max.y, b.max.z)
      }
      break
    }
  }
}

/** A stable angle (degrees) from a position, for models that should not all face one way */
function spinOf(at: [number, number]) {
  const h = Math.sin(at[0] * 12.9898 + at[1] * 78.233) * 43758.5453
  return (h - Math.floor(h)) * 360
}

/** Velocity that throws you from `a` to land at `b` (a lob that clears ~2.5 m over the higher end) */
export function launch(a: THREE.Vector3, b: THREE.Vector3, g = GRAVITY) {
  const apex = Math.max(a.y, b.y) + 2.5
  const vy = Math.sqrt(2 * g * (apex - a.y))
  const t = vy / g + Math.sqrt((2 * (apex - b.y)) / g)
  return new THREE.Vector3((b.x - a.x) / t, vy, (b.z - a.z) / t)
}

export type { XYZ }
