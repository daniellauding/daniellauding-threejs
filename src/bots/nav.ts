import * as THREE from 'three'
import type { BuiltMap } from '../maps/build'
import { clearOverGround } from '../maps/shared.ts'

/**
 * Navigation for bots on a map (navmesh-lite): a 1 m grid of standing spots
 * derived from the map's own collision boxes (floors, box tops, ramps' steps,
 * stairs, the underground's floor), joined where a body can walk from one to the
 * next (simulated in 12 cm steps exactly like the player's physics: step up
 * ≤ 0.4 m, nothing taller in the way, headroom), plus ladders (both ways), jump
 * pads (their arc) and drops. A* over it; bots move with the same box rules.
 */

const STEP = 0.4
const HEIGHT = 1.75
const RADIUS = 0.36
const GRID = 1
const SUB = 0.12
const GRAVITY = 20

export type EdgeKind = 'walk' | 'drop' | 'ladder' | 'pad'
export interface NavEdge { to: number; cost: number; kind: EdgeKind; pad?: number; ladder?: number; t?: number }
export interface NavNode { x: number; y: number; z: number; edges: NavEdge[]; good: boolean }

const _r = new THREE.Ray()
const _hit = new THREE.Vector3()

/** Boxes bucketed on a 2 m grid (xz), so a point asks only its neighbours */
class BoxIndex {
  private cells = new Map<number, number[]>()
  private stamp: Uint32Array
  private tick = 0
  readonly boxes: THREE.Box3[]
  constructor(boxes: THREE.Box3[]) {
    this.boxes = boxes
    this.stamp = new Uint32Array(boxes.length)
    boxes.forEach((b, i) => {
      for (let cx = Math.floor(b.min.x / 2); cx <= Math.floor(b.max.x / 2); cx++)
        for (let cz = Math.floor(b.min.z / 2); cz <= Math.floor(b.max.z / 2); cz++) {
          const k = (cx + 2048) * 4096 + (cz + 2048)
          let l = this.cells.get(k)
          if (!l) this.cells.set(k, (l = []))
          l.push(i)
        }
    })
  }
  /** Boxes whose cells touch the xz rectangle (each once) */
  query(x0: number, z0: number, x1: number, z1: number, out: THREE.Box3[]) {
    out.length = 0
    this.tick++
    for (let cx = Math.floor(x0 / 2); cx <= Math.floor(x1 / 2); cx++)
      for (let cz = Math.floor(z0 / 2); cz <= Math.floor(z1 / 2); cz++) {
        const l = this.cells.get((cx + 2048) * 4096 + (cz + 2048))
        if (!l) continue
        for (const i of l) if (this.stamp[i] !== this.tick) { this.stamp[i] = this.tick; out.push(this.boxes[i]) }
      }
    return out
  }
}

const near: THREE.Box3[] = []

export class MapNav {
  readonly nodes: NavNode[] = []
  readonly map: BuiltMap
  private idx: BoxIndex
  private cellNodes = new Map<number, number[]>()
  /** good spots per callout zone (wandering picks a zone first, so every named place gets visits) */
  private zoneNodes: number[][] = []
  /** stats for QA */
  readonly stats = { nodes: 0, edges: 0, good: 0, pads: 0, ladders: 0, ms: 0 }

  constructor(map: BuiltMap) {
    const t0 = performance.now()
    this.map = map
    this.idx = new BoxIndex(map.colliders)
    this.build()
    this.stats.ms = Math.round(performance.now() - t0)
  }

  // ---------- physics queries (same rules as src/maps/runtime.ts) ----------

  floor(x: number, y: number, z: number) {
    // the underground's floor, the terrain's ground, or flat (the map's own floorAt)
    const f = this.map.floorAt
    return f ? f(x, y, z) : this.map.centre.y
  }

  /** The highest thing he stands on at (x, z) coming from height y: a box top within a step up, or the floor */
  support(x: number, z: number, y: number) {
    let best = this.floor(x, y, z)
    const m = RADIUS * 0.5
    for (const b of this.idx.query(x - m, z - m, x + m, z + m, near)) {
      const top = b.max.y
      if (top > y + STEP || top <= best) continue
      if (x < b.min.x - m || x > b.max.x + m || z < b.min.z - m || z > b.max.z + m) continue
      best = top
    }
    return best
  }

  /** Something too tall to step onto overlaps his body at (x, y, z) */
  blocked(x: number, z: number, y: number, r = RADIUS) {
    for (const b of this.idx.query(x - r, z - r, x + r, z + r, near)) {
      if (b.max.y <= y + STEP || b.min.y >= y + HEIGHT) continue
      const cx = Math.min(Math.max(x, b.min.x), b.max.x)
      const cz = Math.min(Math.max(z, b.min.z), b.max.z)
      if ((x - cx) ** 2 + (z - cz) ** 2 < r * r) return true
    }
    return false
  }

  /** Nothing solid between two points (map boxes; eyes to chest) */
  los(a: THREE.Vector3, b: THREE.Vector3) {
    _r.origin.copy(a)
    _r.direction.subVectors(b, a)
    const len = _r.direction.length()
    if (len < 1e-3) return true
    _r.direction.divideScalar(len)
    for (const box of this.idx.query(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), near)) {
      if (!_r.intersectBox(box, _hit)) continue
      if (_hit.distanceTo(a) < len - 0.3) return false
    }
    // hills hide you too
    if (this.map.terrain && !clearOverGround(this.map.terrain, this.map.centre, a, b)) return false
    return true
  }

  // ---------- the graph ----------

  private key(i: number, j: number) {
    return (i + 2048) * 4096 + (j + 2048)
  }

  private cellOf(x: number, z: number) {
    return [Math.round((x - this.map.centre.x) / GRID), Math.round((z - this.map.centre.z) / GRID)]
  }

  private bad(x: number, y: number, z: number) {
    const m = this.map
    const probe = _hit.set(x, y + 0.15, z)
    for (const t of m.traps) if (t.box.containsPoint(probe)) return true
    for (const k of m.kill) if (k.containsPoint(probe)) return true
    for (const w of m.water) if (x > w.box.min.x && x < w.box.max.x && z > w.box.min.z && z < w.box.max.z && w.top - y > 0.9 && y < w.top) return true
    return false
  }

  private build() {
    const m = this.map
    const b = m.bounds
    const c = m.centre
    const i0 = Math.ceil((b.min.x - c.x + 0.6) / GRID), i1 = Math.floor((b.max.x - c.x - 0.6) / GRID)
    const j0 = Math.ceil((b.min.z - c.z + 0.6) / GRID), j1 = Math.floor((b.max.z - c.z - 0.6) / GRID)
    // standing spots: the floors and every box top at each grid point
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const x = c.x + i * GRID, z = c.z + j * GRID
      const levels: number[] = []
      const ground = this.floor(x, c.y, z)
      levels.push(ground)
      const lower = this.floor(x, c.y - 1, z)
      if (lower < ground - 0.5) levels.push(lower)
      const mm = RADIUS * 0.5
      for (const bx of this.idx.query(x - mm, z - mm, x + mm, z + mm, near)) {
        if (x < bx.min.x - mm || x > bx.max.x + mm || z < bx.min.z - mm || z > bx.max.z + mm) continue
        levels.push(bx.max.y)
      }
      levels.sort((p, q) => p - q)
      const ids: number[] = []
      let last = -Infinity
      for (const y of [...levels]) {
        if (y - last < 0.1) continue
        // it must actually hold him here (the top is the highest within a step of itself) and he must fit
        if (Math.abs(this.support(x, z, y) - y) > 0.02) continue
        if (this.blocked(x, z, y) || this.bad(x, y, z)) continue
        last = y
        ids.push(this.nodes.length)
        this.nodes.push({ x, y, z, edges: [], good: false })
      }
      if (ids.length) this.cellNodes.set(this.key(i, j), ids)
    }
    // walking edges to the 8 neighbours
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const from = this.cellNodes.get(this.key(i, j))
      if (!from) continue
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        if (!di && !dj) continue
        const to = this.cellNodes.get(this.key(i + di, j + dj))
        if (!to) continue
        for (const a of from) {
          const A = this.nodes[a]
          const end = this.walk(A.x, A.y, A.z, A.x + di * GRID, A.z + dj * GRID)
          if (!end) continue
          const bIdx = to.find((t) => Math.abs(this.nodes[t].y - end.y) < 0.15)
          if (bIdx === undefined) continue
          A.edges.push({ to: bIdx, cost: Math.hypot(di, dj) * GRID + (end.drop ? 1 : 0) + Math.max(0, end.y - A.y), kind: end.drop ? 'drop' : 'walk' })
        }
      }
    }
    // ladders: bottom ↔ top
    m.ladders.forEach((L, li) => {
      const cx = (L.box.min.x + L.box.max.x) / 2, cz = (L.box.min.z + L.box.max.z) / 2
      const bot = this.nearestTo(cx, L.box.min.y, cz, 1.3, 0.35)
      const top = this.nearestTo(cx + L.out.x * 0.9, L.top, cz + L.out.z * 0.9, 1.3, 0.35)
      if (bot < 0 || top < 0) return
      const cost = (L.top - L.box.min.y) * 1.5 + 1
      this.nodes[bot].edges.push({ to: top, cost, kind: 'ladder', ladder: li })
      this.nodes[top].edges.push({ to: bot, cost, kind: 'ladder', ladder: li })
      this.stats.ladders++
    })
    // jump pads: from the plate along the arc to where it lands
    m.pads.forEach((P, pi) => {
      const from = this.nearestTo(P.pos.x, P.pos.y, P.pos.z, 1.0, 0.35)
      if (from < 0) return
      let x = P.pos.x, y = P.pos.y, z = P.pos.z
      for (let t = 0.02; t < 4; t += 0.02) {
        const nx = P.pos.x + P.vel.x * t, nz = P.pos.z + P.vel.z * t
        const ny = P.pos.y + P.vel.y * t - (GRAVITY / 2) * t * t
        const vy = P.vel.y - GRAVITY * t
        if (vy < 0) {
          const s = this.support(nx, nz, y)
          if (ny <= s) {
            const land = this.nearestTo(nx, s, nz, 1.2, 0.35)
            if (land >= 0) {
              this.nodes[from].edges.push({ to: land, cost: Math.hypot(nx - P.pos.x, nz - P.pos.z) * 0.6 + 1, kind: 'pad', pad: pi, t })
              this.stats.pads++
            }
            break
          }
        }
        x = nx; y = ny; z = nz
      }
      void x; void z
    })
    // good spots: reachable from the spawns and back to them (no dead ends to wander into)
    const seeds = m.spawns.map((s) => this.nearestTo(s.p.x, s.p.y, s.p.z, 2, 0.5)).filter((i) => i >= 0)
    const fwd = this.reach(seeds, false)
    const back = this.reach(seeds, true)
    for (let i = 0; i < this.nodes.length; i++) this.nodes[i].good = fwd[i] && back[i]
    this.stats.nodes = this.nodes.length
    this.stats.edges = this.nodes.reduce((n, a) => n + a.edges.length, 0)
    this.stats.good = this.nodes.filter((a) => a.good).length
    this.zoneNodes = m.zones.map((zn) => {
      const out: number[] = []
      this.nodes.forEach((a, i) => { if (a.good && a.x > zn.box.min.x && a.x < zn.box.max.x && a.z > zn.box.min.z && a.z < zn.box.max.z) out.push(i) })
      return out
    }).filter((l) => l.length)
  }

  /** Walk from (x, y, z) toward (tx, tz) in short steps: where he ends up, or null if something is in the way */
  walk(x: number, y: number, z: number, tx: number, tz: number) {
    const n = Math.max(1, Math.ceil(Math.hypot(tx - x, tz - z) / SUB))
    let drop = false
    for (let k = 1; k <= n; k++) {
      const px = x + ((tx - x) * k) / n, pz = z + ((tz - z) * k) / n
      if (this.blocked(px, pz, y)) return null
      const s = this.support(px, pz, y)
      if (s < y - 0.6) drop = true
      if (s < y - 4.5) return null
      y = s
    }
    return { y, drop }
  }

  private reach(seeds: number[], reverse: boolean) {
    const seen = new Array<boolean>(this.nodes.length).fill(false)
    let rev: number[][] | null = null
    if (reverse) {
      rev = this.nodes.map(() => [])
      this.nodes.forEach((a, i) => { for (const e of a.edges) rev![e.to].push(i) })
    }
    const q = [...seeds]
    for (const s of seeds) seen[s] = true
    while (q.length) {
      const a = q.pop()!
      const next = rev ? rev[a] : this.nodes[a].edges.map((e) => e.to)
      for (const b of next) if (!seen[b]) { seen[b] = true; q.push(b) }
    }
    return seen
  }

  /** The node nearest to a point (within `r` m in xz and `dy` in height; -1 if none) */
  nearestTo(x: number, y: number, z: number, r = 2.5, dy = 1.2, goodOnly = false) {
    const [ci, cj] = this.cellOf(x, z)
    const R = Math.ceil(r / GRID)
    let best = -1, bd = Infinity
    for (let i = ci - R; i <= ci + R; i++) for (let j = cj - R; j <= cj + R; j++) {
      const l = this.cellNodes.get(this.key(i, j))
      if (!l) continue
      for (const k of l) {
        const n = this.nodes[k]
        if (goodOnly && !n.good) continue
        if (Math.abs(n.y - y) > dy) continue
        const d = Math.hypot(n.x - x, n.z - z) + Math.abs(n.y - y) * 2
        if (Math.hypot(n.x - x, n.z - z) <= r && d < bd) { bd = d; best = k }
      }
    }
    return best
  }

  nearest(p: THREE.Vector3, goodOnly = true) {
    for (const r of [1.5, 3, 6, 12]) {
      const k = this.nearestTo(p.x, p.y, p.z, r, r < 3 ? 1 : 3, goodOnly)
      if (k >= 0) return k
    }
    return -1
  }

  randomGood() {
    if (this.zoneNodes.length && Math.random() < 0.6) {
      const l = this.zoneNodes[Math.floor(Math.random() * this.zoneNodes.length)]
      return l[Math.floor(Math.random() * l.length)]
    }
    for (let k = 0; k < 40; k++) {
      const i = Math.floor(Math.random() * this.nodes.length)
      if (this.nodes[i].good) return i
    }
    return this.nodes.findIndex((n) => n.good)
  }

  /** A* from node a to node b: the nodes in order (a first), or null */
  path(a: number, b: number): number[] | null {
    if (a < 0 || b < 0) return null
    if (a === b) return [a]
    const N = this.nodes.length
    const g = new Float64Array(N).fill(Infinity)
    const came = new Int32Array(N).fill(-1)
    const closed = new Uint8Array(N)
    const goal = this.nodes[b]
    const h = (i: number) => { const n = this.nodes[i]; return Math.hypot(n.x - goal.x, n.z - goal.z) + Math.abs(n.y - goal.y) * 0.5 }
    // binary heap of [f, node]
    const heap: Array<[number, number]> = [[h(a), a]]
    g[a] = 0
    const push = (f: number, i: number) => {
      heap.push([f, i])
      let k = heap.length - 1
      while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p }
    }
    const pop = () => {
      const top = heap[0]
      const last = heap.pop()!
      if (heap.length) {
        heap[0] = last
        let k = 0
        for (;;) {
          const l = k * 2 + 1, r = l + 1
          let s = k
          if (l < heap.length && heap[l][0] < heap[s][0]) s = l
          if (r < heap.length && heap[r][0] < heap[s][0]) s = r
          if (s === k) break
          ;[heap[s], heap[k]] = [heap[k], heap[s]]
          k = s
        }
      }
      return top
    }
    let expanded = 0
    while (heap.length) {
      const [, i] = pop()
      if (closed[i]) continue
      if (i === b) break
      closed[i] = 1
      if (++expanded > Math.max(20000, N >> 1)) return null
      for (const e of this.nodes[i].edges) {
        const ng = g[i] + e.cost
        if (ng < g[e.to]) { g[e.to] = ng; came[e.to] = i; push(ng + h(e.to), e.to) }
      }
    }
    if (came[b] < 0) return null
    const out = [b]
    for (let i = b; came[i] >= 0; i = came[i]) out.push(came[i])
    return out.reverse()
  }

  edge(a: number, b: number) {
    return this.nodes[a]?.edges.find((e) => e.to === b) ?? null
  }

  // ---------- moving a body (bots): the player's box rules, simplified ----------

  /**
   * Move a body at `pos` by the horizontal velocity `v` for dt: slides along
   * walls, steps up ≤ 0.4 m, falls (vy, kept in `fall.v`) onto whatever is below.
   * Returns whether it stands on something
   */
  move(pos: THREE.Vector3, vx: number, vz: number, fall: { v: number }, dt: number) {
    const dist = Math.hypot(vx, vz) * dt
    const n = Math.max(1, Math.ceil(dist / SUB))
    let grounded = false
    for (let k = 0; k < n; k++) {
      pos.x += (vx * dt) / n
      pos.z += (vz * dt) / n
      this.pushOut(pos)
      const s = this.support(pos.x, pos.z, pos.y)
      if (fall.v <= 0 && s >= pos.y - 0.32) { pos.y = s; fall.v = 0; grounded = true }
    }
    if (!grounded) {
      fall.v -= GRAVITY * dt
      pos.y += fall.v * dt
      const s = this.support(pos.x, pos.z, pos.y - fall.v * dt)
      if (pos.y <= s) { pos.y = s; fall.v = 0; grounded = true }
    }
    const b = this.map.bounds
    pos.x = Math.min(Math.max(pos.x, b.min.x + 0.4), b.max.x - 0.4)
    pos.z = Math.min(Math.max(pos.z, b.min.z + 0.4), b.max.z - 0.4)
    return grounded
  }

  private pushOut(p: THREE.Vector3) {
    const r = RADIUS + 0.04
    for (const b of this.idx.query(p.x - r, p.z - r, p.x + r, p.z + r, near)) {
      if (b.max.y <= p.y + STEP || b.min.y >= p.y + HEIGHT) continue
      const cx = Math.min(Math.max(p.x, b.min.x), b.max.x)
      const cz = Math.min(Math.max(p.z, b.min.z), b.max.z)
      let nx = p.x - cx, nz = p.z - cz
      const d2 = nx * nx + nz * nz
      if (d2 >= r * r) continue
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2)
        p.x += (nx / d) * (r - d)
        p.z += (nz / d) * (r - d)
      } else {
        const l = p.x - b.min.x, rr = b.max.x - p.x, nn = p.z - b.min.z, s = b.max.z - p.z
        const mn = Math.min(l, rr, nn, s)
        nx = mn === l ? -1 : mn === rr ? 1 : 0
        nz = nx ? 0 : mn === nn ? -1 : 1
        p.x += nx * (mn + r)
        p.z += nz * (mn + r)
      }
    }
  }
}

const cache = new WeakMap<BuiltMap, MapNav>()
/** One graph per loaded map (built on first use, ≈ tens of ms) */
export function navFor(map: BuiltMap) {
  let n = cache.get(map)
  if (!n) cache.set(map, (n = new MapNav(map)))
  return n
}
