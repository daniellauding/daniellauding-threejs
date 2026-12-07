import type { MapDef, Piece, PieceType, PaletteKey, PickupSpot, Surface, XZ } from '../maps/format'
import { PALETTE, SURFACES, mapPalette } from '../maps/palette'
import type { Doc } from './doc'
import { ui, shown } from './state'
import { tileChar } from './catalogue'
import { changeOf } from './diff'
import {
  KINDS, list, get, center, setCenter, shapeOf, shapeToMap, shapeContains, sameRef, pieceAngle, levelOf, putOnLevel, depthOf, BELOW,
  type Ref, type Kind, type Shape, type Item,
} from './model'

/**
 * The main editing view: the map from above, north up, on a metre grid. Draws
 * the floor tiles, every piece's real footprint (measured from the kit), the
 * markers and volumes, and handles select / move / box-select / paint / place.
 */

const TYPE_COLOR: Partial<Record<PieceType, PaletteKey>> = {
  crate: 'wood', barrel: 'rust', tree: 'leaf', rock: 'rock', bush: 'leafDark', vehicle: 'vehicle', sandbags: 'sandbag',
  lamp: 'metal', ladder: 'accent', trap: 'fire', 'jump-pad': 'glow', roof: 'roof', shack: 'wood', bridge: 'wood', railing: 'metal',
}
const TEAM_COLOR = { a: PALETTE.teamA, b: PALETTE.teamB, ffa: '#e8e8e8' }
const CHANGE_COLOR = { added: '#46d17a', moved: '#f2c14e', changed: '#f2c14e', removed: '#ff5c5c' }

type Drag =
  | { mode: 'pan'; sx: number; sy: number; ox: number; oy: number }
  | { mode: 'move'; start: XZ; centres: XZ[]; refs: Ref[]; moved: boolean; padTo: Array<number[] | null> }
  | { mode: 'box'; start: XZ; now: XZ; add: boolean }
  | { mode: 'paint'; erase: boolean }
  | { mode: 'rect'; start: XZ; now: XZ }
  | { mode: 'target'; ref: Ref }

export interface TopViewHooks {
  status: (text: string) => void
  /** After placing something (the app may switch tools) */
  placed: (r: Ref) => void
}

export class TopView {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private doc: Doc
  private hooks: TopViewHooks
  /** pixels per metre and the screen position of map (0, 0) */
  scale = 14
  ox = 0
  oy = 0
  private drag: Drag | null = null
  private dirty = true
  private space = false
  private cursor: XZ = [0, 0]

  constructor(canvas: HTMLCanvasElement, doc: Doc, hooks: TopViewHooks) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    this.doc = doc
    this.hooks = hooks
    new ResizeObserver(() => this.resize()).observe(canvas)
    canvas.addEventListener('pointerdown', (e) => this.down(e))
    canvas.addEventListener('pointermove', (e) => this.move(e))
    canvas.addEventListener('pointerup', (e) => this.up(e))
    canvas.addEventListener('pointercancel', (e) => this.up(e))
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false })
    window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !isTyping(e)) this.space = true })
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') this.space = false })
    const loop = () => {
      if (this.dirty) { this.dirty = false; this.draw() }
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  }

  invalidate() {
    this.dirty = true
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect()
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const first = this.canvas.width === 300 && this.canvas.height === 150
    this.canvas.width = Math.max(1, Math.round(r.width * dpr))
    this.canvas.height = Math.max(1, Math.round(r.height * dpr))
    if (first || !this.ox) this.fit()
    this.dirty = true
  }

  /** Whole map in view */
  fit() {
    const def = shown(this.doc.def)
    const r = this.canvas.getBoundingClientRect()
    if (!r.width || !r.height) return
    this.scale = Math.min(r.width / (def.size[0] + 6), r.height / (def.size[1] + 6))
    this.ox = r.width / 2
    this.oy = r.height / 2
    this.dirty = true
  }

  // ------------------------------------------------------------ coordinates
  toMap(px: number, py: number): XZ {
    return [(px - this.ox) / this.scale, (py - this.oy) / this.scale]
  }
  toScreen(x: number, z: number): [number, number] {
    return [this.ox + x * this.scale, this.oy + z * this.scale]
  }
  private eventMap(e: PointerEvent | WheelEvent): XZ {
    const r = this.canvas.getBoundingClientRect()
    return this.toMap(e.clientX - r.left, e.clientY - r.top)
  }
  snap(p: XZ, free = false): XZ {
    if (!ui.snap || free) return [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]
    const s = ui.step
    return [Math.round(p[0] / s) * s, Math.round(p[1] / s) * s]
  }

  // ------------------------------------------------------------ hit testing
  private visible(def: MapDef, r: Ref) {
    if (r.kind === 'piece' && !ui.layers.pieces) return false
    if ((r.kind === 'spawn' || r.kind === 'pickup' || r.kind === 'horse') && !ui.layers.markers) return false
    if (r.kind === 'zone' && !ui.layers.zones) return false
    return inLevel(def, r)
  }

  hitTest(p: XZ): Ref | null {
    const def = this.doc.def
    const pad = 4 / this.scale
    // markers first (they are small and sit on top of things)
    for (const kind of ['spawn', 'pickup', 'horse'] as Kind[]) {
      const l = list(def, kind)
      for (let i = l.length - 1; i >= 0; i--) {
        const r = { kind, i }
        if (!this.visible(def, r)) continue
        const s = shapeOf(def, r)!
        if (shapeContains(s, p[0], p[1], pad)) return r
      }
    }
    // pieces: the highest, then the smallest under the cursor
    const hits = list(def, 'piece').map((_, i) => ({ kind: 'piece' as Kind, i }))
      .filter((r) => this.visible(def, r))
      .map((r) => ({ r, s: shapeOf(def, r)! }))
      .filter(({ s }) => shapeContains(s, p[0], p[1], pad))
      .sort((a, b) => b.s.y1 - a.s.y1 || a.s.w * a.s.d - b.s.w * b.s.d)
    if (hits.length) {
      // a big floor tile at y 0 should not hide a piece standing on it
      const solid = hits.find(({ r }) => (get(def, r) as Piece).type !== 'floor')
      return (solid ?? hits[0]).r
    }
    // water and kill volumes by their inside, zones only by their edge or label
    for (const kind of ['water', 'kill'] as Kind[]) {
      const l = list(def, kind)
      for (let i = l.length - 1; i >= 0; i--) if (this.visible(def, { kind, i }) && shapeContains(shapeOf(def, { kind, i })!, p[0], p[1])) return { kind, i }
    }
    const zs = list(def, 'zone')
    for (let i = zs.length - 1; i >= 0; i--) {
      const r = { kind: 'zone' as Kind, i }
      if (!this.visible(def, r)) continue
      const s = shapeOf(def, r)!
      const inner = { ...s, w: Math.max(0, s.w - 2 * pad - 0.3), d: Math.max(0, s.d - 2 * pad - 0.3) }
      const onLabel = Math.abs(p[0] - (s.cx - s.w / 2 + 1.2)) < 1.4 && Math.abs(p[1] - (s.cz - s.d / 2 + 0.6)) < 0.6
      if ((shapeContains(s, p[0], p[1], pad) && !shapeContains(inner, p[0], p[1])) || onLabel) return r
    }
    return null
  }

  // ------------------------------------------------------------ pointer
  private down(e: PointerEvent) {
    this.canvas.setPointerCapture(e.pointerId)
    const p = this.eventMap(e)
    const def = this.doc.def
    if (e.button === 1 || this.space || (e.button === 2 && ui.tool !== 'paint') || ui.readOnly || ui.diff) {
      this.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: this.ox, oy: this.oy }
      return
    }
    if (ui.tool === 'paint') {
      this.doc.begin()
      this.drag = { mode: 'paint', erase: e.button === 2 || e.altKey || ui.paint === null }
      this.paintAt(p, this.drag.erase)
      return
    }
    if (ui.tool === 'place' && ui.placing) {
      const entry = ui.placing
      if (entry.rect) {
        const s = this.snap(p, e.altKey)
        this.drag = { mode: 'rect', start: s, now: s }
        return
      }
      const at = this.snap(p, e.altKey)
      let ref: Ref | null = null
      this.doc.commit((d) => {
        const l = list(d, entry.kind, true)
        const item = entry.make(at) as Item
        if (ui.level !== null) putOnLevel(d, entry.kind, item, ui.level)
        l.push(item)
        ref = { kind: entry.kind, i: l.length - 1 }
      }, 'place')
      if (ref) { this.doc.select([ref]); this.hooks.placed(ref) }
      return
    }
    // select tool: a single jump pad's landing spot can be dragged
    if (this.doc.sel.length === 1 && this.doc.sel[0].kind === 'piece') {
      const pc = get(def, this.doc.sel[0]) as Piece | undefined
      if (pc?.type === 'jump-pad' && Math.hypot(p[0] - pc.to[0], p[1] - pc.to[2]) < 8 / this.scale + 0.4) {
        this.doc.begin()
        this.drag = { mode: 'target', ref: this.doc.sel[0] }
        return
      }
    }
    const hit = this.hitTest(p)
    if (hit) {
      let sel = this.doc.sel
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        sel = sel.some((r) => sameRef(r, hit)) ? sel.filter((r) => !sameRef(r, hit)) : [...sel, hit]
        this.doc.select(sel)
        if (!sel.some((r) => sameRef(r, hit))) return
      } else if (!sel.some((r) => sameRef(r, hit))) {
        sel = [hit]
        this.doc.select(sel)
      }
      const refs = this.doc.sel.slice()
      // moving a jump pad on its own carries its landing spot along
      const padTo = refs.map((r) => (r.kind === 'piece' && (get(def, r) as Piece).type === 'jump-pad' ? [...(get(def, r) as Piece & { to: number[] }).to] : null))
      this.drag = { mode: 'move', start: p, centres: refs.map((r) => center(def, r)), refs, moved: false, padTo }
      this.doc.begin()
    } else {
      this.drag = { mode: 'box', start: p, now: p, add: e.shiftKey }
    }
  }

  private move(e: PointerEvent) {
    const p = this.eventMap(e)
    this.cursor = p
    const d = this.drag
    if (!d) {
      const hover = ui.tool === 'select' ? this.hitTest(p) : null
      if (JSON.stringify(hover) !== JSON.stringify(ui.hover)) { ui.hover = hover; this.dirty = true }
      this.canvas.style.cursor = this.space ? 'grab' : ui.tool === 'paint' ? 'crosshair' : ui.tool === 'place' ? 'copy' : hover ? 'move' : 'default'
      this.status(p)
      if (ui.tool !== 'select') this.dirty = true
      return
    }
    if (d.mode === 'pan') {
      this.ox = d.ox + (e.clientX - d.sx)
      this.oy = d.oy + (e.clientY - d.sy)
    } else if (d.mode === 'move') {
      const def = this.doc.def
      const raw: XZ = [d.centres[0][0] + p[0] - d.start[0], d.centres[0][1] + p[1] - d.start[1]]
      const lead = this.snap(raw, e.altKey)
      const dx = lead[0] - d.centres[0][0], dz = lead[1] - d.centres[0][1]
      if (!d.moved && Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) * this.scale < 3) return
      d.moved = true
      d.refs.forEach((r, k) => {
        setCenter(def, r, [d.centres[k][0] + dx, d.centres[k][1] + dz])
        const to = d.padTo[k]
        if (to) (get(def, r) as Piece & { to: number[] }).to = [round(to[0] + dx), to[1], round(to[2] + dz)]
      })
      this.doc.live('move')
    } else if (d.mode === 'box' || d.mode === 'rect') {
      d.now = d.mode === 'rect' ? this.snap(p, e.altKey) : p
    } else if (d.mode === 'paint') {
      this.paintAt(p, d.erase)
    } else if (d.mode === 'target') {
      const pc = get(this.doc.def, d.ref) as Piece & { to: number[] }
      const s = this.snap(p, e.altKey)
      pc.to = [s[0], pc.to[1], s[1]]
      this.doc.live('move')
    }
    this.status(p)
    this.dirty = true
  }

  private up(e: PointerEvent) {
    const d = this.drag
    this.drag = null
    if (!d) return
    if (d.mode === 'move') {
      if (d.moved) this.doc.end('move')
      else { this.doc.end(); if (!(e.shiftKey || e.metaKey || e.ctrlKey)) { const hit = this.hitTest(this.eventMap(e)); if (hit) this.doc.select([hit]) } }
    } else if (d.mode === 'paint' || d.mode === 'target') {
      this.doc.end(d.mode)
    } else if (d.mode === 'box') {
      const def = this.doc.def
      const x0 = Math.min(d.start[0], d.now[0]), x1 = Math.max(d.start[0], d.now[0])
      const z0 = Math.min(d.start[1], d.now[1]), z1 = Math.max(d.start[1], d.now[1])
      const tiny = (x1 - x0) * this.scale < 3 && (z1 - z0) * this.scale < 3
      const inside: Ref[] = tiny ? [] : KINDS.flatMap((kind) => list(def, kind).map((_, i) => ({ kind, i })))
        .filter((r) => r.kind !== 'zone' && this.visible(def, r))
        .filter((r) => { const c = center(def, r); return c[0] >= x0 && c[0] <= x1 && c[1] >= z0 && c[1] <= z1 })
      this.doc.select(d.add ? [...this.doc.sel, ...inside.filter((r) => !this.doc.sel.some((s) => sameRef(s, r)))] : inside)
    } else if (d.mode === 'rect' && ui.placing) {
      const entry = ui.placing
      const a = d.start, b = d.now
      const w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1])
      let ref: Ref | null = null
      this.doc.commit((def) => {
        const item = entry.make([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) as Item & { rect: number[] }
        if (w > 0.2 && h > 0.2) item.rect = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
        if (ui.level !== null) putOnLevel(def, entry.kind, item, ui.level)
        const l = list(def, entry.kind, true)
        l.push(item)
        ref = { kind: entry.kind, i: l.length - 1 }
      }, 'place')
      if (ref) { this.doc.select([ref]); this.hooks.placed(ref) }
    }
    this.dirty = true
  }

  private wheel(e: WheelEvent) {
    e.preventDefault()
    const r = this.canvas.getBoundingClientRect()
    const px = e.clientX - r.left, py = e.clientY - r.top
    const before = this.toMap(px, py)
    const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
    this.scale = Math.min(120, Math.max(3, this.scale * k))
    this.ox = px - before[0] * this.scale
    this.oy = py - before[1] * this.scale
    this.dirty = true
  }

  zoomBy(k: number) {
    const r = this.canvas.getBoundingClientRect()
    const before = this.toMap(r.width / 2, r.height / 2)
    this.scale = Math.min(120, Math.max(3, this.scale * k))
    this.ox = r.width / 2 - before[0] * this.scale
    this.oy = r.height / 2 - before[1] * this.scale
    this.dirty = true
  }

  private status(p: XZ) {
    const def = this.doc.def
    let t = `x ${p[0].toFixed(1)}  z ${p[1].toFixed(1)}`
    const cell = tileAt(def, p)
    if (cell) t += `  ·  tile ${cell.surface ?? 'ground'}`
    const h = ui.hover
    if (h) t += `  ·  ${describe(def, h)}`
    this.hooks.status(t)
  }

  // ------------------------------------------------------------ tiles
  /** Paint (or erase) the cells under the brush; makes the tile layer if the map has none */
  paintAt(p: XZ, erase: boolean) {
    const def = this.doc.def
    const surface = erase ? null : ui.paint
    if (!def.tiles) {
      if (!surface) return
      const cell = 2
      const cols = Math.max(1, Math.round(def.size[0] / cell)), rows = Math.max(1, Math.round(def.size[1] / cell))
      def.tiles = { cell, legend: {}, rows: Array.from({ length: rows }, () => '.'.repeat(cols)) }
    }
    const t = def.tiles
    const cell = t.cell ?? 2
    const rows = t.rows.length, cols = t.rows[0]?.length ?? 0
    const ci = Math.floor(p[0] / cell + cols / 2), cj = Math.floor(p[1] / cell + rows / 2)
    const ch = surface ? tileChar(def, surface) : '.'
    if (surface) t.legend[ch] = surface
    const b = ui.brush - 1
    let changed = false
    for (let j = cj - Math.floor(b / 2); j <= cj + Math.ceil(b / 2); j++) {
      if (j < 0 || j >= rows) continue
      const row = t.rows[j].split('')
      for (let i = ci - Math.floor(b / 2); i <= ci + Math.ceil(b / 2); i++) {
        if (i < 0 || i >= cols || row[i] === ch) continue
        row[i] = ch
        changed = true
      }
      t.rows[j] = row.join('')
    }
    if (changed) this.doc.live('paint')
  }

  // ------------------------------------------------------------ drawing
  draw() {
    const { ctx, canvas } = this
    const dpr = canvas.width / Math.max(1, canvas.getBoundingClientRect().width)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#101017'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const def = shown(this.doc.def)
    const pal = mapPalette(def)
    const [W, D] = def.size
    const s = this.scale

    // ground and tiles
    const [gx, gy] = this.toScreen(-W / 2, -D / 2)
    ctx.fillStyle = shade(pal[SURFACES[def.ground.surface]?.color ?? 'concrete'], 0.55)
    ctx.fillRect(gx, gy, W * s, D * s)
    if (def.tiles && ui.layers.tiles) {
      const cell = def.tiles.cell ?? 2
      const rows = def.tiles.rows, cols = rows[0]?.length ?? 0
      rows.forEach((row, j) => {
        for (let i = 0; i < row.length; i++) {
          const surf = def.tiles!.legend[row[i]] as Surface | undefined
          if (!surf) continue
          const [x, y] = this.toScreen((i - cols / 2) * cell, (j - rows.length / 2) * cell)
          ctx.fillStyle = shade(pal[SURFACES[surf]?.color ?? 'concrete'], 0.62)
          ctx.fillRect(x, y, cell * s + 0.5, cell * s + 0.5)
        }
      })
    }

    // grid: fine steps when zoomed in, 2 m lines, the axes (mirror lines)
    this.grid(ui.step, 'rgba(255,255,255,0.035)', ui.step * s >= 7)
    this.grid(2, 'rgba(255,255,255,0.08)', true)
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    const [ax0, ay0] = this.toScreen(0, -D / 2), [ax1, ay1] = this.toScreen(0, D / 2)
    ctx.moveTo(ax0, ay0); ctx.lineTo(ax1, ay1)
    const [bx0, by0] = this.toScreen(-W / 2, 0), [bx1, by1] = this.toScreen(W / 2, 0)
    ctx.moveTo(bx0, by0); ctx.lineTo(bx1, by1)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'
    ctx.lineWidth = 1.5
    ctx.strokeRect(gx, gy, W * s, D * s)
    ctx.lineWidth = 1

    const diff = ui.diff?.diff
    const selected = (r: Ref) => !ui.diff && this.doc.sel.some((x) => sameRef(x, r))

    // volumes under everything
    list(def, 'water').forEach((_, i) => this.volume(def, { kind: 'water', i }, 'rgba(47,135,166,0.55)', 'rgba(120,200,230,0.9)', selected({ kind: 'water', i })))
    list(def, 'kill').forEach((_, i) => this.volume(def, { kind: 'kill', i }, 'rgba(200,40,40,0.28)', 'rgba(255,90,90,0.9)', selected({ kind: 'kill', i }), true))

    this.underground(def)

    // pieces, lowest first
    if (ui.layers.pieces) {
      const order = list(def, 'piece').map((_, i) => ({ r: { kind: 'piece' as Kind, i }, s: shapeOf(def, { kind: 'piece', i })! }))
        .sort((a, b) => a.s.y1 - b.s.y1)
      for (const { r, s: sh } of order) this.piece(def, r, sh, pal, selected(r))
      // the AI's added/changed pieces on top of everything, so a crate under a deck still shows
      if (diff) for (const { r, s: sh } of order) {
        const ch = changeOf(diff, r)?.change
        if (!ch) continue
        this.outline({ ...sh, w: sh.w + 6 / this.scale, d: sh.d + 6 / this.scale }, 'rgba(0,0,0,0.6)', 4)
        this.outline({ ...sh, w: sh.w + 6 / this.scale, d: sh.d + 6 / this.scale }, CHANGE_COLOR[ch], 2.5)
      }
    }

    if (ui.layers.zones) list(def, 'zone').forEach((z, i) => this.zone(def, { kind: 'zone', i }, (z as { name: string }).name, selected({ kind: 'zone', i })))

    // markers
    if (ui.layers.markers) {
      for (const kind of ['horse', 'pickup', 'spawn'] as Kind[]) list(def, kind).forEach((_, i) => {
        const r = { kind, i }
        this.marker(def, r, selected(r), diff ? changeOf(diff, r)?.change : undefined)
      })
    }

    // the AI's changes: removed things as red ghosts, moves as arrows
    if (ui.diff && diff) {
      const prev = this.doc.def
      for (const e of diff.entries) {
        if (e.change === 'removed' && e.prev !== undefined) {
          const sh = shapeOf(prev, { kind: e.kind, i: e.prev })
          if (sh) { this.outline(sh, CHANGE_COLOR.removed, 2, [5, 3]); this.cross(sh.cx, sh.cz, CHANGE_COLOR.removed) }
        }
        if (e.change === 'moved' && e.from && e.to) this.arrow(e.from, e.to, CHANGE_COLOR.moved)
        if (e.change !== 'removed' && e.next !== undefined && (e.kind === 'water' || e.kind === 'kill' || e.kind === 'zone')) {
          const sh = shapeOf(def, { kind: e.kind, i: e.next })
          if (sh) this.outline(sh, CHANGE_COLOR[e.change], 2)
        }
      }
    }

    // hover, drag feedback
    if (ui.hover && !ui.diff && !this.drag && this.visible(def, ui.hover)) {
      const sh = shapeOf(def, ui.hover)
      if (sh) this.outline(sh, 'rgba(255,255,255,0.6)', 1)
    }
    const d = this.drag
    if (d?.mode === 'box') {
      const [x0, y0] = this.toScreen(d.start[0], d.start[1]), [x1, y1] = this.toScreen(d.now[0], d.now[1])
      ctx.fillStyle = 'rgba(88,225,255,0.08)'
      ctx.strokeStyle = 'rgba(88,225,255,0.8)'
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0)
    }
    if (d?.mode === 'rect') {
      const [x0, y0] = this.toScreen(d.start[0], d.start[1]), [x1, y1] = this.toScreen(d.now[0], d.now[1])
      ctx.strokeStyle = '#58e1ff'
      ctx.setLineDash([4, 3])
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0)
      ctx.setLineDash([])
    }
    // what the brush or the next placement covers
    if (!this.drag && !ui.diff && ui.tool === 'paint' && def.size) {
      const cell = def.tiles?.cell ?? 2
      const rows = def.tiles?.rows.length ?? Math.round(D / cell), cols = def.tiles?.rows[0]?.length ?? Math.round(W / cell)
      const ci = Math.floor(this.cursor[0] / cell + cols / 2), cj = Math.floor(this.cursor[1] / cell + rows / 2)
      const b = ui.brush - 1
      const [x, y] = this.toScreen((ci - Math.floor(b / 2) - cols / 2) * cell, (cj - Math.floor(b / 2) - rows / 2) * cell)
      ctx.strokeStyle = ui.paint ? '#fff' : '#ff8a8a'
      ctx.strokeRect(x, y, cell * ui.brush * s, cell * ui.brush * s)
    }
    if (!this.drag && !ui.diff && ui.tool === 'place' && ui.placing && !ui.placing.rect) {
      const [x, y] = this.toScreen(...this.snap(this.cursor))
      ctx.strokeStyle = '#58e1ff'
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke()
    }
  }

  private grid(step: number, color: string, show: boolean) {
    if (!show) return
    const { ctx } = this
    const def = shown(this.doc.def)
    const [W, D] = def.size
    ctx.strokeStyle = color
    ctx.beginPath()
    for (let x = -W / 2; x <= W / 2 + 1e-6; x += step) { const [a, b] = this.toScreen(x, -D / 2), [, c] = this.toScreen(x, D / 2); ctx.moveTo(Math.round(a) + 0.5, b); ctx.lineTo(Math.round(a) + 0.5, c) }
    for (let z = -D / 2; z <= D / 2 + 1e-6; z += step) { const [a, b] = this.toScreen(-W / 2, z), [c] = this.toScreen(W / 2, z); ctx.moveTo(a, Math.round(b) + 0.5); ctx.lineTo(c, Math.round(b) + 0.5) }
    ctx.stroke()
  }

  private path(sh: Shape) {
    const { ctx } = this
    ctx.beginPath()
    if (sh.round) {
      const [x, y] = this.toScreen(...shapeToMap(sh, 0, 0))
      ctx.ellipse(x, y, Math.max(2, (sh.w / 2) * this.scale), Math.max(2, (sh.d / 2) * this.scale), (sh.ang * Math.PI) / 180, 0, Math.PI * 2)
      return
    }
    const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => this.toScreen(...shapeToMap(sh, (i * sh.w) / 2, (j * sh.d) / 2)))
    ctx.moveTo(pts[0][0], pts[0][1])
    for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1])
    ctx.closePath()
  }

  private outline(sh: Shape, color: string, width: number, dash: number[] = []) {
    const { ctx } = this
    this.path(sh)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.setLineDash(dash)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.lineWidth = 1
  }

  private piece(def: MapDef, r: Ref, sh: Shape, pal: Record<PaletteKey, string>, sel: boolean) {
    const { ctx } = this
    const p = get(def, r) as Piece
    const dim = !inLevel(def, r)
    const key: PaletteKey = (p as { surface?: Surface }).surface ? SURFACES[(p as { surface: Surface }).surface].color : TYPE_COLOR[p.type] ?? 'concrete'
    const base = p.color?.startsWith('#') ? p.color : pal[(p.color as PaletteKey) ?? key] ?? pal[key]
    // higher things lighter, so stacked levels read from above
    const lift = Math.min(0.35, Math.max(0, sh.y1) * 0.045)
    ctx.globalAlpha = dim ? 0.25 : p.type === 'floor' && (p.y ?? 0) < 0.05 ? 0.75 : p.type === 'trap' ? 0.7 : 0.95
    this.path(sh)
    ctx.fillStyle = mix(base, '#ffffff', lift)
    ctx.fill()
    ctx.globalAlpha = dim ? 0.3 : 1
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'
    ctx.stroke()
    // which way it goes up / faces
    if (['ramp', 'stairs', 'ladder', 'vehicle'].includes(p.type) && this.scale > 6) {
      const tip = shapeToMap(sh, 0, -sh.d * 0.32), tail = shapeToMap(sh, 0, sh.d * 0.25)
      this.arrow(tail, tip, 'rgba(0,0,0,0.6)', 1.5)
    }
    if (p.type === 'jump-pad') {
      const target: XZ = [p.to[0], p.to[2]]
      this.arrow(p.at, target, sel ? '#58e1ff' : 'rgba(88,225,255,0.65)', 1.5, [4, 3])
      const [tx, ty] = this.toScreen(...target)
      ctx.strokeStyle = sel ? '#58e1ff' : 'rgba(88,225,255,0.65)'
      ctx.beginPath(); ctx.arc(tx, ty, sel ? 7 : 4, 0, Math.PI * 2); ctx.stroke()
    }
    if (this.scale >= 16 && sh.w * this.scale > 34) {
      const [x, y] = this.toScreen(sh.cx, sh.cz)
      ctx.fillStyle = 'rgba(0,0,0,0.65)'
      ctx.font = '10px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(p.id ?? p.type, x, y)
    }
    ctx.globalAlpha = 1
    if (sel) this.outline(sh, '#58e1ff', 2)
  }

  /**
   * Format v2: the rooms below ground. Their outline always (dashed); open rooms (holes in
   * the ground: stair wells) a little darker. Editing below ground, the rooms are the floor
   * and the ground round them is dimmed.
   */
  private underground(def: MapDef) {
    const ug = def.underground
    if (!ug?.rooms?.length) return
    const { ctx } = this
    const below = ui.level === BELOW
    const depth = depthOf(def)
    if (below) {
      const [W, D] = def.size
      const [gx, gy] = this.toScreen(-W / 2, -D / 2)
      ctx.fillStyle = 'rgba(8,8,12,0.6)'
      ctx.fillRect(gx, gy, W * this.scale, D * this.scale)
    }
    for (const room of ug.rooms) {
      const [x0, z0, x1, z1] = room.rect
      const [ax, ay] = this.toScreen(Math.min(x0, x1), Math.min(z0, z1))
      const w = Math.abs(x1 - x0) * this.scale, h = Math.abs(z1 - z0) * this.scale
      ctx.fillStyle = below ? 'rgba(120,120,135,0.55)' : room.open ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0)'
      ctx.fillRect(ax, ay, w, h)
      ctx.strokeStyle = 'rgba(255,200,120,0.75)'
      ctx.setLineDash(room.open ? [] : [5, 4])
      ctx.strokeRect(ax, ay, w, h)
      ctx.setLineDash([])
      if (room.id && w > 40) {
        ctx.font = '600 10px system-ui, sans-serif'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'
        ctx.fillStyle = 'rgba(255,200,120,0.85)'
        ctx.fillText(`${room.id}${room.open ? '' : ` · −${depth} m`}`, ax + 3, ay + 3)
      }
    }
  }

  private volume(def: MapDef, r: Ref, fill: string, stroke: string, sel: boolean, hatch = false) {
    const { ctx } = this
    const sh = shapeOf(def, r)!
    ctx.globalAlpha = inLevel(def, r) ? 1 : 0.3
    this.path(sh)
    ctx.fillStyle = fill
    ctx.fill()
    if (hatch) {
      ctx.save(); this.path(sh); ctx.clip()
      ctx.strokeStyle = 'rgba(255,90,90,0.4)'
      const [x0, y0] = this.toScreen(sh.cx - sh.w / 2, sh.cz - sh.d / 2)
      const span = (sh.w + sh.d) * this.scale
      ctx.beginPath()
      for (let k = 0; k < span; k += 8) { ctx.moveTo(x0 + k, y0); ctx.lineTo(x0 + k - sh.d * this.scale, y0 + sh.d * this.scale) }
      ctx.stroke(); ctx.restore()
    }
    ctx.strokeStyle = stroke
    ctx.stroke()
    ctx.globalAlpha = 1
    if (sel) this.outline(sh, '#58e1ff', 2)
  }

  private zone(def: MapDef, r: Ref, name: string, sel: boolean) {
    const { ctx } = this
    const sh = shapeOf(def, r)!
    this.outline(sh, sel ? '#58e1ff' : 'rgba(255,255,255,0.35)', sel ? 2 : 1, [6, 4])
    const [x, y] = this.toScreen(sh.cx - sh.w / 2, sh.cz - sh.d / 2)
    ctx.font = '600 10px system-ui, sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillStyle = sel ? '#58e1ff' : 'rgba(255,255,255,0.7)'
    ctx.fillText(name, x + 4, y + 3)
  }

  private marker(def: MapDef, r: Ref, sel: boolean, change?: string) {
    const { ctx } = this
    const it = get(def, r)!
    if (!inLevel(def, r)) ctx.globalAlpha = 0.3
    const at = (it as { at: XZ }).at
    const [x, y] = this.toScreen(at[0], at[1])
    const rad = Math.max(5, 0.45 * this.scale)
    if (r.kind === 'spawn') {
      const sp = it as { team: 'a' | 'b' | 'ffa'; yaw: number }
      const yaw = (sp.yaw * Math.PI) / 180
      ctx.fillStyle = TEAM_COLOR[sp.team] ?? '#fff'
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill()
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(yaw) * rad * 1.9, y - Math.cos(yaw) * rad * 1.9); ctx.stroke()
      ctx.lineWidth = 1
      this.label(sp.team === 'ffa' ? 'F' : sp.team.toUpperCase(), x, y, '#111')
    } else if (r.kind === 'pickup') {
      const pk = it as PickupSpot
      const col = pk.kind === 'health' ? '#4fd17a' : pk.kind === 'weapon' ? PALETTE.accent : '#b9c2c8'
      ctx.fillStyle = col
      ctx.beginPath(); ctx.moveTo(x, y - rad); ctx.lineTo(x + rad, y); ctx.lineTo(x, y + rad); ctx.lineTo(x - rad, y); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = '#000'; ctx.stroke()
      this.label(pk.kind === 'health' ? '+' : pk.kind === 'weapon' ? (pk.weapon ?? '?').toUpperCase()[0] : (pk.weapon ?? '?')[0], x, y, '#111')
    } else {
      ctx.fillStyle = '#8b5a33'
      ctx.beginPath(); ctx.ellipse(x, y, rad * 1.4, rad * 0.8, ((it as { yaw?: number }).yaw ?? 0) * Math.PI / 180 + Math.PI / 2, 0, Math.PI * 2); ctx.fill()
      ctx.strokeStyle = '#000'; ctx.stroke()
      this.label('H', x, y, '#fff')
    }
    ctx.globalAlpha = 1
    if (change) { ctx.strokeStyle = CHANGE_COLOR[change as keyof typeof CHANGE_COLOR]; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, rad + 4, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1 }
    if (sel) { ctx.strokeStyle = '#58e1ff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, rad + 3, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1 }
  }

  private label(t: string, x: number, y: number, color: string) {
    if (this.scale < 8) return
    const { ctx } = this
    ctx.fillStyle = color
    ctx.font = `700 ${Math.max(8, Math.min(12, this.scale * 0.5))}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(t, x, y + 0.5)
  }

  private arrow(a: XZ, b: XZ, color: string, width = 2, dash: number[] = []) {
    const { ctx } = this
    const [x0, y0] = this.toScreen(...a), [x1, y1] = this.toScreen(...b)
    const ang = Math.atan2(y1 - y0, x1 - x0)
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = width
    ctx.setLineDash(dash)
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke()
    ctx.setLineDash([])
    const h = 6
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x1 - h * Math.cos(ang - 0.45), y1 - h * Math.sin(ang - 0.45))
    ctx.lineTo(x1 - h * Math.cos(ang + 0.45), y1 - h * Math.sin(ang + 0.45))
    ctx.closePath(); ctx.fill()
    ctx.lineWidth = 1
  }

  private cross(x: number, z: number, color: string) {
    const { ctx } = this
    const [sx, sy] = this.toScreen(x, z)
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(sx - 5, sy - 5); ctx.lineTo(sx + 5, sy + 5); ctx.moveTo(sx + 5, sy - 5); ctx.lineTo(sx - 5, sy + 5); ctx.stroke()
    ctx.lineWidth = 1
  }
}

// ---------------------------------------------------------------- helpers

const round = (v: number) => Math.round(v * 1000) / 1000

export function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}

/** On the level being edited (all levels: everything; zones are on every level). See levelOf in model.ts */
export function inLevel(def: MapDef, r: Ref) {
  const it = get(def, r)
  if (ui.level === null || !it) return true
  const l = levelOf(def, r.kind, it)
  return l === null || l === ui.level
}

export function describe(def: MapDef, r: Ref): string {
  const it = get(def, r) as unknown as Record<string, unknown> | undefined
  if (!it) return ''
  if (r.kind === 'piece') return `${it.id ? it.id + ' · ' : ''}${it.type}${it.variant ? ' ' + it.variant : ''}${it.kind ? ' ' + it.kind : ''}${pieceAngle(it as unknown as Piece) ? ` · ${pieceAngle(it as unknown as Piece)}°` : ''}${it.y ? ` · y ${it.y}` : ''}`
  if (r.kind === 'spawn') return `spawn ${String(it.team).toUpperCase()} · ${it.yaw}°`
  if (r.kind === 'pickup') return `${it.kind}${it.weapon ? ' ' + it.weapon : ''}${it.y ? ` · y ${it.y}` : ''}`
  if (r.kind === 'zone') return `zone ${it.name}`
  return r.kind
}

function tileAt(def: MapDef, p: XZ): { surface: Surface | null } | null {
  const t = def.tiles
  if (!t) return null
  const cell = t.cell ?? 2
  const rows = t.rows.length, cols = t.rows[0]?.length ?? 0
  const i = Math.floor(p[0] / cell + cols / 2), j = Math.floor(p[1] / cell + rows / 2)
  if (i < 0 || j < 0 || i >= cols || j >= rows) return null
  return { surface: (t.legend[t.rows[j][i]] as Surface) ?? null }
}

function hex(c: string): [number, number, number] {
  const n = parseInt(c.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function mix(a: string, b: string, t: number) {
  const x = hex(a), y = hex(b)
  return `rgb(${x.map((v, k) => Math.round(v + (y[k] - v) * t)).join(',')})`
}
function shade(c: string, k: number) {
  return `rgb(${hex(c).map((v) => Math.round(v * k)).join(',')})`
}
