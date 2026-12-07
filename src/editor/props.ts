import type { MapDef, Piece } from '../maps/format'
import { PALETTE } from '../maps/palette'
import { MODELS } from '../maps/assets/catalog'
import { SURFACE_LIST, SKY_LIST, DIR_LIST } from './catalogue'
import type { Doc } from './doc'
import { get, clampSize, type Ref } from './model'
import { describe } from './topview'

/**
 * The properties panel: a form for the selected thing (fields per piece type,
 * plus any other field it carries, so newer format fields still show), the map's
 * own settings when nothing is selected, and group actions for a multi-selection.
 */

type FieldType = 'num' | 'xz' | 'xyz' | 'rect' | 'select' | 'bool' | 'text' | 'dirs' | 'color' | 'pair'
interface Field { key: string; type: FieldType; label?: string; options?: string[]; step?: number; hint?: string }

const f = (key: string, type: FieldType, extra: Partial<Field> = {}): Field => ({ key, type, ...extra })
const SURF = f('surface', 'select', { options: ['', ...SURFACE_LIST] })
const COMMON_PIECE: Field[] = [f('id', 'text', { hint: 'stable name' }), f('at', 'xz'), f('y', 'num', { step: 0.1, hint: 'base height' }), f('rot', 'num', { step: 15, hint: '° clockwise' }), f('color', 'color')]
const DIRF = f('dir', 'select', { options: ['', ...DIR_LIST] })

const PIECE_FIELDS: Record<string, Field[]> = {
  block: [f('size', 'xyz', { hint: 'w h d' }), SURF],
  floor: [f('size', 'xz'), SURF],
  wall: [f('len', 'num'), f('height', 'num'), f('thick', 'num', { step: 0.05 }), f('variant', 'select', { options: ['', 'plain', 'window', 'door', 'half'] }), SURF],
  ramp: [DIRF, f('size', 'xz', { hint: 'width run' }), f('height', 'num', { step: 0.1 }), SURF],
  stairs: [DIRF, f('size', 'xz', { hint: 'width run' }), f('height', 'num', { step: 0.1 }), SURF],
  pillar: [f('height', 'num'), f('size', 'num', { step: 0.1 }), f('round', 'bool')],
  platform: [f('size', 'xz'), f('height', 'num', { step: 0.1 }), f('under', 'select', { options: ['', 'solid', 'legs', 'open'] }), SURF],
  bridge: [f('len', 'num'), f('width', 'num'), f('height', 'num', { step: 0.1 }), SURF],
  railing: [f('len', 'num'), f('height', 'num', { step: 0.1 })],
  crate: [f('size', 'num', { step: 0.1 })],
  barrel: [f('explosive', 'bool')],
  sandbags: [f('len', 'num')],
  roof: [f('size', 'xz'), f('kind', 'select', { options: ['', 'flat', 'gable', 'shed'] }), f('rise', 'num', { step: 0.1 })],
  tunnel: [f('len', 'num'), f('width', 'num'), f('height', 'num', { step: 0.1 })],
  shack: [f('size', 'xz'), f('height', 'num', { step: 0.1 }), f('door', 'select', { options: ['', ...DIR_LIST] }), f('windows', 'dirs')],
  tree: [f('kind', 'select', { options: ['', 'pine', 'round', 'dead'] }), f('height', 'num', { step: 0.5 })],
  rock: [f('size', 'num', { step: 0.1 }), f('seed', 'num', { step: 1 })],
  bush: [f('size', 'num', { step: 0.1 })],
  vehicle: [DIRF, f('kind', 'select', { options: ['', 'jeep', 'truck'] })],
  'jump-pad': [f('to', 'xyz', { hint: 'landing x y z (map metres)' })],
  trap: [f('kind', 'select', { options: ['spikes', 'fire'] }), f('size', 'xz'), f('cycle', 'pair', { hint: 'on s, off s' })],
  ladder: [DIRF, f('height', 'num', { step: 0.1 })],
  lamp: [f('height', 'num', { step: 0.1 })],
  // a CC0 model over a kit piece (`fallback`: its collision, and what shows if the model does not load)
  model: [f('model', 'select', { options: Object.keys(MODELS) }), DIRF, f('scale', 'num', { step: 0.1 }), f('collide', 'select', { options: ['', 'box', 'none'] })],
}

const KIND_FIELDS: Record<string, Field[]> = {
  spawn: [f('team', 'select', { options: ['a', 'b', 'ffa'] }), f('at', 'xz'), f('y', 'num', { step: 0.1 }), f('yaw', 'num', { step: 15, hint: '° facing, clockwise from north' })],
  pickup: [f('kind', 'select', { options: ['weapon', 'ammo', 'health'] }), f('weapon', 'select', { options: ['', 'mg', 'rl', 'gr', 'sn'] }), f('at', 'xz'), f('y', 'num', { step: 0.1 }), f('amount', 'num'), f('respawn', 'num', { hint: 's' })],
  horse: [f('at', 'xz'), f('yaw', 'num', { step: 15 })],
  water: [f('rect', 'rect', { hint: 'x0 z0 x1 z1' }), f('top', 'num', { step: 0.05 }), f('bottom', 'num', { step: 0.1 })],
  kill: [f('rect', 'rect'), f('y0', 'num', { step: 0.1 }), f('y1', 'num', { step: 0.1 })],
  zone: [f('name', 'text'), f('rect', 'rect')],
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}

export interface PropsActions {
  rotate: (deg: number) => void
  duplicate: () => void
  remove: () => void
  mirror: () => void
}

export function renderProps(root: HTMLElement, doc: Doc, actions: PropsActions) {
  root.replaceChildren()
  const def = doc.def
  if (doc.sel.length === 0) return renderMap(root, doc)
  if (doc.sel.length > 1) {
    const counts: Record<string, number> = {}
    for (const r of doc.sel) counts[r.kind] = (counts[r.kind] ?? 0) + 1
    root.append(el('h3', '', `${doc.sel.length} selected`), el('p', 'muted', Object.entries(counts).map(([k, n]) => `${n} ${k}${n > 1 ? 's' : ''}`).join(' · ')))
    const row = el('div', 'btn-row')
    const b = (t: string, fn: () => void, title = '') => { const x = el('button', 'btn', t); x.title = title; x.onclick = fn; row.append(x) }
    b('⟲ 90°', () => actions.rotate(-90), 'Shift+R')
    b('⟳ 90°', () => actions.rotate(90), 'R')
    b('Duplicate', actions.duplicate, 'Ctrl+D')
    b('Mirror…', actions.mirror, 'M')
    b('Delete', actions.remove, 'Del')
    root.append(row)
    // one height for all
    const y = numberInput('', 0.1)
    y.placeholder = 'y for all'
    y.onchange = () => doc.commit((d) => { for (const r of doc.sel) { const it = get(d, r) as { y?: number } | undefined; if (it && r.kind !== 'water' && r.kind !== 'kill' && r.kind !== 'zone') { if (y.value === '' || +y.value === 0) delete it.y; else it.y = +y.value } } }, 'props')
    root.append(labelled('Base height', y))
    return
  }
  const r = doc.sel[0]
  const it = get(def, r) as unknown as Record<string, unknown> | undefined
  if (!it) return
  root.append(el('h3', '', describe(def, r)))
  const fields = r.kind === 'piece' ? [...COMMON_PIECE, ...(PIECE_FIELDS[(it as unknown as Piece).type] ?? [])] : KIND_FIELDS[r.kind] ?? []
  const known = new Set(['type', ...fields.map((x) => x.key)])
  if (r.kind === 'piece') root.append(el('p', 'muted', `type ${String(it.type)}`))
  const form = el('div', 'form')
  for (const fl of fields) form.append(field(fl, it, (v) => setField(doc, r, fl.key, v)))
  // anything else on it (a newer format field, e.g. level)
  for (const k of Object.keys(it)) {
    if (known.has(k)) continue
    form.append(field(f(k, typeof it[k] === 'number' ? 'num' : 'text'), it, (v) => setField(doc, r, k, v), true))
  }
  root.append(form)
  const row = el('div', 'btn-row')
  const b = (t: string, fn: () => void, title = '') => { const x = el('button', 'btn', t); x.title = title; x.onclick = fn; row.append(x) }
  b('⟲ 90°', () => actions.rotate(-90), 'Shift+R')
  b('⟳ 90°', () => actions.rotate(90), 'R')
  b('Duplicate', actions.duplicate, 'Ctrl+D')
  b('Delete', actions.remove, 'Del')
  root.append(row)
}

function setField(doc: Doc, r: Ref, key: string, v: unknown) {
  doc.commit((d) => {
    const it = get(d, r) as unknown as Record<string, unknown> | undefined
    if (!it) return
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0 && key !== 'windows')) delete it[key]
    else it[key] = v
    // rot and dir are one thing: a typed rot wins
    if (key === 'rot' && v !== undefined && 'dir' in it) delete it.dir
    if (key === 'dir' && v) delete it.rot
  }, 'props')
}

function numberInput(value: unknown, step = 0.5) {
  const i = el('input')
  i.type = 'number'
  i.step = String(step)
  i.value = typeof value === 'number' ? String(value) : ''
  return i
}

function labelled(label: string, ...inputs: HTMLElement[]) {
  const l = el('label', 'field')
  const s = el('span', 'field-label', label)
  const box = el('span', 'field-inputs')
  box.append(...inputs)
  l.append(s, box)
  return l
}

function field(fl: Field, it: Record<string, unknown>, set: (v: unknown) => void, extra = false): HTMLElement {
  const v = it[fl.key]
  const label = fl.label ?? fl.key
  let node: HTMLElement
  switch (fl.type) {
    case 'num': {
      const i = numberInput(v, fl.step)
      i.onchange = () => set(i.value === '' ? undefined : +i.value)
      node = labelled(label, i)
      break
    }
    case 'xz': case 'xyz': case 'rect': case 'pair': {
      const n = fl.type === 'xyz' ? 3 : fl.type === 'rect' ? 4 : 2
      const arr = Array.isArray(v) ? (v as number[]) : []
      const ins = Array.from({ length: n }, (_, k) => numberInput(arr[k], fl.step ?? 0.5))
      for (const i of ins) i.onchange = () => {
        if (ins.every((x) => x.value === '')) return set(undefined)
        set(ins.map((x) => +(x.value || 0)))
      }
      node = labelled(label, ...ins)
      break
    }
    case 'select': {
      const s = el('select')
      for (const o of fl.options ?? []) { const op = el('option', '', o || '—'); op.value = o; s.append(op) }
      s.value = typeof v === 'string' ? v : ''
      s.onchange = () => set(s.value || undefined)
      node = labelled(label, s)
      break
    }
    case 'bool': {
      const c = el('input')
      c.type = 'checkbox'
      c.checked = !!v
      c.onchange = () => set(c.checked || undefined)
      node = labelled(label, c)
      break
    }
    case 'dirs': {
      const have = new Set(Array.isArray(v) ? (v as string[]) : [])
      const boxes = DIR_LIST.map((d) => {
        const w = el('label', 'chip')
        const c = el('input')
        c.type = 'checkbox'
        c.checked = have.has(d)
        c.onchange = () => set(DIR_LIST.filter((x, k) => (k === DIR_LIST.indexOf(d) ? c.checked : have.has(x))))
        w.append(c, document.createTextNode(d))
        return w
      })
      node = labelled(label, ...boxes)
      break
    }
    case 'color': {
      const s = el('select')
      for (const o of ['', ...Object.keys(PALETTE), 'custom…']) { const op = el('option', '', o || '—'); op.value = o; s.append(op) }
      const pick = el('input')
      pick.type = 'color'
      const str = typeof v === 'string' ? v : ''
      if (str.startsWith('#')) { s.value = 'custom…'; pick.value = str } else { s.value = str; pick.value = PALETTE[str as keyof typeof PALETTE] ?? '#888888' }
      pick.hidden = s.value !== 'custom…'
      s.onchange = () => { if (s.value === 'custom…') { pick.hidden = false; set(pick.value) } else set(s.value || undefined) }
      pick.onchange = () => set(pick.value)
      node = labelled(label, s, pick)
      break
    }
    default: {
      const i = el('input')
      i.type = 'text'
      i.value = extra && typeof v !== 'string' ? JSON.stringify(v) : (v as string) ?? ''
      i.onchange = () => {
        if (!extra) return set(i.value || undefined)
        try { set(i.value === '' ? undefined : JSON.parse(i.value)) } catch { set(i.value) }
      }
      node = labelled(label, i)
    }
  }
  if (fl.hint) node.title = fl.hint
  return node
}

/** Nothing selected: the map's own settings */
function renderMap(root: HTMLElement, doc: Doc) {
  const def = doc.def as MapDef & Record<string, unknown>
  root.append(el('h3', '', 'Map'))
  const form = el('div', 'form')
  const setTop = (mut: (d: MapDef) => void) => doc.commit(mut, 'props')
  const text = (label: string, value: string, fn: (v: string) => void) => { const i = el('input'); i.type = 'text'; i.value = value; i.onchange = () => fn(i.value); return labelled(label, i) }
  form.append(text('id', def.id, (v) => setTop((d) => { d.id = v.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32) || 'map' })))
  form.append(text('name', def.name, (v) => setTop((d) => { d.name = v })))
  form.append(text('description', def.description ?? '', (v) => setTop((d) => { if (v) d.description = v; else delete d.description })))
  const sw = numberInput(def.size[0], 2), sd = numberInput(def.size[1], 2)
  const setSize = () => setTop((d) => { d.size = clampSize(+sw.value || 40, +sd.value || 40, 4, d.extent === 'large') })
  sw.onchange = setSize; sd.onchange = setSize
  form.append(labelled('size', sw, sd))
  const sel = (label: string, options: string[], value: string, fn: (v: string) => void) => {
    const s = el('select')
    for (const o of options) { const op = el('option', '', o); op.value = o; s.append(op) }
    s.value = value
    s.onchange = () => fn(s.value)
    return labelled(label, s)
  }
  form.append(sel('sky', SKY_LIST, def.atmosphere.sky, (v) => setTop((d) => { d.atmosphere = { ...d.atmosphere, sky: v as MapDef['atmosphere']['sky'] } })))
  const fog = numberInput(def.atmosphere.fog, 0.001)
  fog.placeholder = 'preset'
  fog.onchange = () => setTop((d) => { if (fog.value === '') delete d.atmosphere.fog; else d.atmosphere.fog = +fog.value })
  form.append(labelled('fog', fog))
  form.append(sel('ground', SURFACE_LIST, def.ground.surface, (v) => setTop((d) => { d.ground = { ...d.ground, surface: v as MapDef['ground']['surface'] } })))
  form.append(sel('outside', ['hills', 'none', ...SURFACE_LIST], def.ground.outside ?? 'hills', (v) => setTop((d) => { d.ground = { ...d.ground, outside: v as NonNullable<MapDef['ground']['outside']> } })))
  for (const key of ['teamA', 'teamB', 'accent'] as const) {
    const c = el('input')
    c.type = 'color'
    c.value = def.palette?.[key] ?? PALETTE[key]
    c.onchange = () => setTop((d) => { d.palette = { ...(d.palette ?? {}), [key]: c.value } })
    form.append(labelled(key, c))
  }
  root.append(form)
  const t = def.tiles
  const info = el('p', 'muted', t ? `Tiles: ${t.rows[0]?.length ?? 0} × ${t.rows.length} cells of ${t.cell ?? 2} m, ${Object.keys(t.legend).length} surfaces` : 'No floor tiles yet: paint with B.')
  root.append(info)
  if (t) {
    const clear = el('button', 'btn', 'Clear tiles')
    clear.onclick = () => setTop((d) => { delete d.tiles })
    root.append(clear)
  }
  root.append(el('p', 'muted', `${def.pieces.length} pieces · ${def.spawns.length} spawns · ${def.pickups?.length ?? 0} pickups · ${def.horses?.length ?? 0} horses`))
}
