import './editor.css'
import type { MapDef, Surface, SkyPreset, XZ, Piece } from '../maps/format'
import { MAPS } from '../maps/index'
import { PALETTE, SURFACES } from '../maps/palette'
import { Doc, readAutosave } from './doc'
import { ui, shown, type Tool, type ViewMode } from './state'
import { CATALOGUE, SURFACE_LIST, SKY_LIST, newMap, type Entry } from './catalogue'
import { renderThumbs } from './thumbs'
import { TopView, isTyping } from './topview'
import { Preview3D } from './preview3d'
import { renderProps } from './props'
import { checkMap, type Issue } from './validate'
import { AiPanel } from './ai'
import { download, parseMap, toTs, play, copyText } from './io'
import {
  KINDS, list, get, center, setCenter, rotateRefs, mirrorItem, mirrorIsSelf, isRectKind,
  type Ref, type MirrorAxis, type Item,
} from './model'

/**
 * Map editor (editor.html): view, adjust and create maps for the game. See
 * MAPS.md → Editor. The map is plain MapDef data; the views are the top-down
 * grid (editing) and a 3D preview made by the game's own builder.
 */

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T
const $$ = <T extends HTMLElement = HTMLElement>(sel: string) => [...document.querySelectorAll(sel)] as T[]

try { localStorage.setItem('gubbe-editor:seen', '1') } catch { /* the Esc-menu link just stays hidden */ }

const phone = matchMedia('(max-width: 899px)').matches
ui.readOnly = phone
if (phone) $('#mobile-note').hidden = false

const doc = new Doc(newMap())
const top = new TopView($<HTMLCanvasElement>('#top'), doc, {
  status: (t) => { $('#status').textContent = t },
  placed: () => { /* stay in place mode: click again for another; Esc or V to stop */ },
})
let preview: Preview3D | null = null
try { preview = new Preview3D($<HTMLCanvasElement>('#three')) } catch (err) { console.warn('No WebGL for the 3D preview', err) }
const ai = new AiPanel($('#pane-ai'), doc, () => refresh('ai'))

// ------------------------------------------------------------------ toast
let toastTimer = 0
function toast(text: string) {
  const t = $('#toast')
  t.textContent = text
  t.classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => t.classList.remove('on'), 2200)
}

// ------------------------------------------------------------------ refresh
let rebuildTimer = 0
let lastRebuild = 0
function rebuild3d() {
  if (!preview) return
  const def = shown(doc.def)
  preview.update(def)
  preview.select(def, ui.diff ? [] : doc.sel)
  lastRebuild = performance.now()
  updateStats()
  runChecks()
}

function refresh(why: string) {
  top.invalidate()
  const live = why === 'live' || why === 'move' || why === 'paint'
  // the 3D view follows drags a few times a second, everything else right away
  clearTimeout(rebuildTimer)
  if (live) rebuildTimer = window.setTimeout(rebuild3d, Math.max(0, 250 - (performance.now() - lastRebuild)))
  else rebuild3d()
  if (live) return
  if (why === 'load' || why === 'ai') { top.fit(); preview?.frame(shown(doc.def)) }
  if (why !== 'select') renderLevels()
  renderProps($('#pane-props'), doc, actions)
  $<HTMLButtonElement>('[data-action="undo"]').disabled = !doc.canUndo
  $<HTMLButtonElement>('[data-action="redo"]').disabled = !doc.canRedo
  if (!preview) runChecks()
}
doc.on(refresh)

function updateStats() {
  const def = doc.def
  const s = preview?.stats
  $('#stats').textContent = `${def.name} · ${def.size[0]}×${def.size[1]} m · ${def.pieces.length} pieces${s ? ` · ${s.triangles.toLocaleString()} tris · ${s.meshes} meshes · ${s.colliders} boxes` : ''}${doc.sel.length ? ` · ${doc.sel.length} selected` : ''}`
}

// ------------------------------------------------------------------ problems
let issues: Issue[] = []
function runChecks() {
  const def = shown(doc.def)
  issues = checkMap(def, preview?.colliders ?? [])
  const pane = $('#pane-problems')
  pane.replaceChildren()
  const errors = issues.filter((i) => i.level === 'error').length
  const warns = issues.length - errors
  const count = $('#problem-count')
  count.textContent = issues.length ? String(issues.length) : ''
  count.className = `count${errors ? ' bad' : warns ? ' warn' : ''}`
  const h = document.createElement('h3')
  h.textContent = 'Problems'
  pane.append(h)
  const p = document.createElement('p')
  p.className = issues.length ? 'muted' : 'ok-line'
  p.textContent = issues.length ? `${errors} error${errors === 1 ? '' : 's'} (validateMap) · ${warns} warning${warns === 1 ? '' : 's'} (editor checks). Click one to select it.` : 'No problems: validateMap() and the editor checks pass.'
  pane.append(p)
  const ul = document.createElement('ul')
  ul.className = 'issues'
  for (const i of issues) {
    const li = document.createElement('li')
    li.className = i.level === 'error' ? 'err' : 'warn'
    li.textContent = i.msg
    if (i.ref && !ui.diff) {
      li.dataset.ref = `${i.ref.kind}:${i.ref.i}`
      li.tabIndex = 0
      const go = () => { if (get(doc.def, i.ref!)) doc.select([i.ref!]) }
      li.onclick = go
      li.onkeydown = (e) => { if (e.key === 'Enter') go() }
    }
    ul.append(li)
  }
  pane.append(ul)
}

// ------------------------------------------------------------------ actions
function mutateSel(fn: (d: MapDef, refs: Ref[]) => Ref[] | void, why = 'edit') {
  if (ui.readOnly || ui.diff || !doc.sel.length) return
  let next: Ref[] | undefined
  doc.commit((d) => { next = fn(d, doc.sel) ?? undefined }, why)
  if (next) doc.select(next)
}

const actions = {
  rotate(deg: number) {
    mutateSel((d, refs) => { rotateRefs(d, refs, deg, ui.snap ? ui.step : null) }, 'rotate')
  },
  duplicate() {
    mutateSel((d, refs) => {
      const off = Math.max(1, ui.step * 2)
      return refs.map((r) => {
        const copy = structuredClone(get(d, r)) as Item & Record<string, unknown>
        if (typeof copy.id === 'string') copy.id = `${copy.id}-copy`
        const l = list(d, r.kind, true)
        l.push(copy)
        const ref = { kind: r.kind, i: l.length - 1 }
        const c = center(d, ref)
        setCenter(d, ref, [c[0] + off, c[1] + off])
        if ((copy as unknown as Piece).type === 'jump-pad') { const to = copy.to as number[]; copy.to = [to[0] + off, to[1], to[2] + off] }
        return ref
      })
    }, 'duplicate')
  },
  remove() {
    mutateSel((d, refs) => {
      for (const kind of KINDS) {
        const idx = refs.filter((r) => r.kind === kind).map((r) => r.i).sort((a, b) => b - a)
        const l = list(d, kind)
        for (const i of idx) l.splice(i, 1)
      }
      return []
    }, 'delete')
  },
  mirror() {
    openMirror()
  },
  nudge(dx: number, dz: number) {
    mutateSel((d, refs) => {
      for (const r of refs) {
        const c = center(d, r)
        setCenter(d, r, [c[0] + dx, c[1] + dz])
        const it = get(d, r) as Piece
        if (r.kind === 'piece' && it.type === 'jump-pad') it.to = [it.to[0] + dx, it.to[1], it.to[2] + dz]
      }
    }, 'move')
  },
}

/** Mirror the selection (or the whole map) across x = 0, z = 0 or both, adding the copies */
function applyMirror(axis: MirrorAxis, scope: 'selection' | 'map', swapTeams: boolean) {
  if (ui.readOnly || ui.diff) return 0
  const refs = scope === 'selection' && doc.sel.length ? doc.sel.slice() : KINDS.flatMap((kind) => list(doc.def, kind).map((_, i) => ({ kind, i })))
  const added: Ref[] = []
  doc.commit((d) => {
    const copies = refs.map((r) => ({ r, c: mirrorItem(d, r, axis, swapTeams) }))
    for (const { r, c } of copies) {
      if (!c || mirrorIsSelf(d, r, c)) continue
      const l = list(d, r.kind, true)
      l.push(c)
      added.push({ kind: r.kind, i: l.length - 1 })
    }
  }, 'mirror')
  doc.select(added)
  toast(added.length ? `Mirrored ${added.length} thing${added.length > 1 ? 's' : ''} (${axis === 'x' ? 'east ↔ west' : axis === 'z' ? 'north ↔ south' : 'both'})` : 'Nothing to mirror (all on the axis)')
  return added.length
}

// ------------------------------------------------------------------ tools and views
function setTool(t: Tool, entry: Entry | null = null) {
  if (ui.readOnly) return
  ui.tool = t
  ui.placing = t === 'place' ? entry : null
  for (const b of $$('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === t))
  for (const it of $$('.item')) it.classList.toggle('on', !!entry && it.dataset.key === entry.key)
  $('#paint-panel').hidden = t !== 'paint'
  top.invalidate()
  $('#status').textContent = t === 'place' && entry ? `Placing ${entry.name}${entry.rect ? ': drag a rectangle' : ': click the map'} · Alt = free · Esc to stop` : t === 'paint' ? 'Paint: click/drag; right-click or Alt erases' : ''
}

function setView(v: ViewMode) {
  ui.view = v
  $('#views').dataset.view = v
  for (const b of $$('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === v))
  if (preview) preview.visible = v !== '2d' || phone
  try { localStorage.setItem('gubbe-editor:view', v) } catch { /* fine */ }
}

function setSnap(on: boolean) {
  ui.snap = on
  $('[data-action="snap"]').setAttribute('aria-pressed', String(on))
}

// ------------------------------------------------------------------ catalogue and paint palette
const thumbs = new Map<string, string>()
function renderCatalogue() {
  const q = $<HTMLInputElement>('#search').value.trim().toLowerCase()
  const root = $('#catalogue')
  root.replaceChildren()
  const groups = [...new Set(CATALOGUE.map((e) => e.group))]
  for (const g of groups) {
    const items = CATALOGUE.filter((e) => e.group === g && (!q || `${e.name} ${e.tags} ${e.group}`.toLowerCase().includes(q)))
    if (!items.length) continue
    const title = document.createElement('div')
    title.className = 'group-title'
    title.textContent = g
    const grid = document.createElement('div')
    grid.className = 'grid'
    for (const e of items) {
      const b = document.createElement('button')
      b.className = `item${ui.placing?.key === e.key ? ' on' : ''}`
      b.dataset.key = e.key
      b.title = `${e.name}: click, then click the map`
      const url = thumbs.get(e.key)
      if (url) { const img = document.createElement('img'); img.src = url; img.alt = ''; b.append(img) }
      else { const gl = document.createElement('span'); gl.className = 'glyph'; gl.textContent = glyph(e); if (!e.piece) gl.style.color = glyphColor(e); b.append(gl) }
      b.append(document.createTextNode(e.name))
      b.onclick = () => setTool(ui.placing?.key === e.key ? 'select' : 'place', ui.placing?.key === e.key ? null : e)
      grid.append(b)
    }
    root.append(title, grid)
  }
}
function glyph(e: Entry) {
  if (e.kind === 'spawn') return e.key.endsWith('ffa') ? 'F' : e.key.slice(-1).toUpperCase()
  if (e.kind === 'pickup') return e.key === 'health' ? '+' : e.key.startsWith('ammo') ? 'a' : e.key.slice(-2).toUpperCase()
  if (e.kind === 'horse') return 'H'
  if (e.kind === 'water') return '≈'
  if (e.kind === 'kill') return '✕'
  if (e.kind === 'zone') return '▭'
  return e.name[0]
}
function glyphColor(e: Entry) {
  return e.key === 'spawn-a' ? PALETTE.teamA : e.key === 'spawn-b' ? PALETTE.teamB : e.kind === 'pickup' ? (e.key === 'health' ? '#4fd17a' : e.key.startsWith('weapon') ? PALETTE.accent : '#b9c2c8') : e.kind === 'water' ? PALETTE.water : e.kind === 'kill' ? '#ff6b6b' : '#ddd'
}

function renderPaint() {
  const root = $('#paint-panel')
  root.replaceChildren()
  const t = document.createElement('div')
  t.className = 'group-title'
  t.textContent = 'Floor tiles'
  const sw = document.createElement('div')
  sw.className = 'swatches'
  const make = (s: Surface | null) => {
    const b = document.createElement('button')
    b.className = `swatch${ui.paint === s ? ' on' : ''}${s ? '' : ' erase'}`
    b.textContent = s ?? 'erase'
    b.title = s ? `Paint ${s}` : 'Erase (back to the ground)'
    if (s) b.style.background = PALETTE[SURFACES[s].color]
    b.onclick = () => { ui.paint = s; renderPaint() }
    sw.append(b)
  }
  for (const s of SURFACE_LIST) make(s)
  make(null)
  const brush = document.createElement('div')
  brush.className = 'brush'
  brush.append('Brush')
  for (const n of [1, 2, 3]) {
    const b = document.createElement('button')
    b.className = 'btn'
    b.textContent = `${n}×${n}`
    b.setAttribute('aria-pressed', String(ui.brush === n))
    b.onclick = () => { ui.brush = n; renderPaint() }
    brush.append(b)
  }
  root.append(t, sw, brush)
}

// ------------------------------------------------------------------ levels (shown only when the format has them)
function renderLevels() {
  const def = doc.def as MapDef & { levels?: unknown[] }
  const levels = new Set<number>()
  for (const kind of KINDS) for (const it of list(def, kind)) { const l = (it as { level?: unknown }).level; if (typeof l === 'number') levels.add(l) }
  if (Array.isArray(def.levels)) def.levels.forEach((l, i) => levels.add(typeof (l as { level?: unknown })?.level === 'number' ? (l as { level: number }).level : i))
  const wrap = $('#level-wrap')
  wrap.hidden = levels.size === 0
  if (!levels.size) { ui.level = null; return }
  levels.add(0)
  const sel = $<HTMLSelectElement>('#level')
  sel.replaceChildren()
  const all = document.createElement('option')
  all.value = ''
  all.textContent = 'All levels'
  sel.append(all)
  for (const l of [...levels].sort((a, b) => b - a)) {
    const o = document.createElement('option')
    o.value = String(l)
    o.textContent = l === 0 ? 'Level 0 (ground)' : l < 0 ? `Level ${l} (under)` : `Level ${l}`
    sel.append(o)
  }
  sel.value = ui.level === null ? '' : String(ui.level)
}

// ------------------------------------------------------------------ dialogs
const dlg = $<HTMLDialogElement>('#dlg')
function dialog(title: string, body: (root: HTMLElement) => void) {
  dlg.replaceChildren()
  dlg.onkeydown = null
  const h = document.createElement('h2')
  h.textContent = title
  dlg.append(h)
  body(dlg)
  dlg.showModal()
}

function openMirror() {
  if (ui.readOnly || ui.diff) return
  dialog('Mirror', (root) => {
    const p = document.createElement('p')
    p.className = 'muted'
    p.textContent = doc.sel.length ? `Adds mirrored copies of the ${doc.sel.length} selected thing${doc.sel.length > 1 ? 's' : ''}.` : 'Nothing selected: mirrors the whole map (things on the axis are not doubled).'
    const swap = document.createElement('label')
    swap.className = 'chip'
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.checked = true
    swap.append(cb, ' swap teams (spawns A ↔ B, team colours) on the copy')
    const grid = document.createElement('div')
    grid.className = 'mirror-grid'
    const b = (label: string, axis: MirrorAxis, key: string) => {
      const x = document.createElement('button')
      x.className = 'btn'
      x.dataset.mirror = axis
      x.innerHTML = `${label} <kbd>${key}</kbd>`
      x.onclick = () => { dlg.close(); applyMirror(axis, doc.sel.length ? 'selection' : 'map', cb.checked) }
      grid.append(x)
    }
    b('North ↔ South (Z)', 'z', '1')
    b('East ↔ West (X)', 'x', '2')
    b('Both (point)', 'both', '3')
    const close = document.createElement('button')
    close.className = 'btn'
    close.textContent = 'Cancel'
    close.onclick = () => dlg.close()
    root.append(p, grid, swap, document.createElement('br'), close)
    root.onkeydown = (e) => { const m = { Digit1: 'z', Digit2: 'x', Digit3: 'both' }[e.code] as MirrorAxis | undefined; if (m) { e.preventDefault(); dlg.close(); applyMirror(m, doc.sel.length ? 'selection' : 'map', cb.checked) } }
  })
}

function openNew() {
  dialog('New map', (root) => {
    const form = document.createElement('div')
    form.className = 'form'
    const row = (label: string, ...inputs: HTMLElement[]) => { const l = document.createElement('label'); l.className = 'field'; const s = document.createElement('span'); s.className = 'field-label'; s.textContent = label; const box = document.createElement('span'); box.className = 'field-inputs'; box.append(...inputs); l.append(s, box); form.append(l) }
    const input = (type: string, value: string) => { const i = document.createElement('input'); i.type = type; i.value = value; return i }
    const select = (opts: string[], value: string) => { const s = document.createElement('select'); for (const o of opts) { const op = document.createElement('option'); op.value = o; op.textContent = o; s.append(op) } s.value = value; return s }
    const name = input('text', 'My map'), w = input('number', '40'), d = input('number', '40')
    w.step = d.step = '2'
    const sky = select(SKY_LIST, 'noon'), ground = select(SURFACE_LIST, 'concrete'), outside = select(['hills', 'none', ...SURFACE_LIST], 'hills')
    const ta = input('color', PALETTE.teamA), tb = input('color', PALETTE.teamB)
    row('Name', name); row('Size (m)', w, d); row('Sky', sky); row('Ground', ground); row('Outside', outside); row('Team colours', ta, tb)
    const note = document.createElement('p')
    note.className = 'muted'
    note.textContent = 'Starts with outer walls and one spawn per team. The current map stays in the undo history.'
    const go = document.createElement('button')
    go.className = 'btn primary'
    go.textContent = 'Create'
    go.dataset.action = 'create'
    go.onclick = () => {
      const size: [number, number] = [Math.min(50, Math.max(8, +w.value || 40)), Math.min(50, Math.max(8, +d.value || 40))]
      const palette: Record<string, string> = {}
      if (ta.value !== PALETTE.teamA) palette.teamA = ta.value
      if (tb.value !== PALETTE.teamB) palette.teamB = tb.value
      const id = name.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'new-map'
      doc.replace(newMap({ id, name: name.value || 'New map', size, sky: sky.value as SkyPreset, surface: ground.value as Surface, outside: outside.value as Surface, palette }), 'load')
      dlg.close()
      toast('New map')
    }
    const cancel = document.createElement('button')
    cancel.className = 'btn'
    cancel.textContent = 'Cancel'
    cancel.onclick = () => dlg.close()
    const btns = document.createElement('div')
    btns.className = 'btn-row'
    btns.append(go, cancel)
    root.append(form, note, btns)
  })
}

function openHelp() {
  dialog('Shortcuts', (root) => {
    const keys: Array<[string, string]> = [
      ['V', 'select / move (drag empty space: box select, Shift adds)'], ['B', 'paint floor tiles (right-click erases)'],
      ['R / Shift+R', 'rotate 90° clockwise / back'], ['[ / ]', 'rotate 15° (free angles: type rot in Properties)'],
      ['M', 'mirror (1 north↔south, 2 east↔west, 3 both)'], ['G', 'grid snap on/off; hold Alt while placing or dragging for free'],
      ['Del', 'delete'], ['Ctrl+D', 'duplicate'], ['Ctrl+Z / Ctrl+Y', 'undo / redo'], ['Ctrl+A', 'select all'],
      ['Arrows', 'nudge one grid step (Shift: 4)'], ['F', 'fit the map'], ['1 / 2 / 3', '2D / split / 3D'],
      ['Space+drag, middle or right drag', 'pan; wheel zooms'], ['Esc', 'stop placing, reject an AI preview, clear selection'], ['Ctrl+S', 'save JSON'],
    ]
    const grid = document.createElement('div')
    grid.className = 'keys'
    for (const [k, t] of keys) { const a = document.createElement('kbd'); a.textContent = k; const b = document.createElement('span'); b.textContent = t; grid.append(a, b) }
    const close = document.createElement('button')
    close.className = 'btn'
    close.textContent = 'Close'
    close.onclick = () => dlg.close()
    root.append(grid, close)
  })
}

// ------------------------------------------------------------------ map loading
async function loadBuiltIn(id: string, first = false) {
  const entry = MAPS.find((m) => m.id === id)
  if (!entry || id === 'playground') return false
  try {
    const def = structuredClone(await entry.load())
    if (first) doc.reset(def)
    else doc.replace(def, 'load')
    return true
  } catch (err) {
    toast(`Could not load ${entry.name}`)
    console.error(err)
    return false
  }
}

function fillMapSelect() {
  const s = $<HTMLSelectElement>('#map-select')
  s.replaceChildren()
  const head = document.createElement('option')
  head.value = ''
  head.textContent = 'Load built-in…'
  s.append(head)
  for (const m of MAPS) {
    const o = document.createElement('option')
    o.value = m.id
    o.textContent = m.id === 'playground' ? `${m.name} (not a map file)` : m.name
    o.disabled = m.id === 'playground'
    s.append(o)
  }
  s.onchange = async () => { const v = s.value; s.value = ''; if (v) { if (await loadBuiltIn(v)) toast(`Loaded ${MAPS.find((m) => m.id === v)?.name}`) } }
}

// ------------------------------------------------------------------ wiring
function wire() {
  document.addEventListener('click', async (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-action],[data-tool],[data-view],[data-tab]')
    if (!t) return
    if (t.dataset.tool) setTool(t.dataset.tool as Tool)
    if (t.dataset.view) setView(t.dataset.view as ViewMode)
    if (t.dataset.tab) setTab(t.dataset.tab)
    switch (t.dataset.action) {
      case 'new': openNew(); break
      case 'open': $<HTMLInputElement>('#file').click(); break
      case 'save': download(doc.def); toast('Saved JSON'); break
      case 'copy-ts': toast((await copyText(toTs(doc.def))) ? 'Copied as TS: paste into src/maps/data/' : 'Could not copy'); break
      case 'play': play(doc.def); break
      case 'rotate': actions.rotate(90); break
      case 'mirror': openMirror(); break
      case 'snap': setSnap(!ui.snap); break
      case 'undo': doc.undo(); break
      case 'redo': doc.redo(); break
      case 'fit': top.fit(); break
      case 'help': openHelp(); break
    }
  })
  $<HTMLInputElement>('#file').onchange = async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0]
    if (!f) return
    try {
      doc.replace(parseMap(await f.text()), 'load')
      toast(`Opened ${f.name}`)
    } catch (err) {
      toast((err as Error).message)
    }
    ;(e.target as HTMLInputElement).value = ''
  }
  $<HTMLSelectElement>('#step').onchange = (e) => { ui.step = +(e.target as HTMLSelectElement).value; top.invalidate() }
  $<HTMLSelectElement>('#level').onchange = (e) => { const v = (e.target as HTMLSelectElement).value; ui.level = v === '' ? null : +v; top.invalidate() }
  $<HTMLInputElement>('#search').oninput = renderCatalogue
  for (const c of $$<HTMLInputElement>('[data-layer]')) c.onchange = () => { ui.layers[c.dataset.layer as keyof typeof ui.layers] = c.checked; top.invalidate() }

  window.addEventListener('keydown', (e) => {
    if (dlg.open || isTyping(e)) return
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    if (mod && k === 's') { e.preventDefault(); download(doc.def); toast('Saved JSON'); return }
    if (ui.readOnly) return
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); doc.undo(); return }
    if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); doc.redo(); return }
    if (mod && k === 'd') { e.preventDefault(); actions.duplicate(); return }
    if (mod && k === 'a') { e.preventDefault(); doc.select(KINDS.filter((x) => x !== 'zone').flatMap((kind) => list(doc.def, kind).map((_, i) => ({ kind, i })))); return }
    if (mod) return
    switch (e.code) {
      case 'KeyV': setTool('select'); break
      case 'KeyB': setTool('paint'); break
      case 'KeyR': actions.rotate(e.shiftKey ? -90 : 90); break
      case 'BracketLeft': actions.rotate(-15); break
      case 'BracketRight': actions.rotate(15); break
      case 'KeyM': openMirror(); break
      case 'KeyG': setSnap(!ui.snap); toast(ui.snap ? `Snap on (${ui.step} m)` : 'Snap off'); break
      case 'KeyF': top.fit(); break
      case 'Digit1': setView('2d'); break
      case 'Digit2': setView('split'); break
      case 'Digit3': setView('3d'); break
      case 'Delete': case 'Backspace': e.preventDefault(); actions.remove(); break
      case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
        if (!doc.sel.length) return
        e.preventDefault()
        const s = ui.step * (e.shiftKey ? 4 : 1)
        const d: XZ = e.code === 'ArrowLeft' ? [-s, 0] : e.code === 'ArrowRight' ? [s, 0] : e.code === 'ArrowUp' ? [0, -s] : [0, s]
        actions.nudge(d[0], d[1])
        break
      }
      case 'Escape':
        if (ui.tool !== 'select') setTool('select')
        else if (ui.diff) ai.reject()
        else doc.select([])
        break
      default:
        if (e.key === '?') openHelp()
    }
  })
}

function setTab(name: string) {
  for (const t of $$('[data-tab]')) t.setAttribute('aria-selected', String(t.dataset.tab === name))
  for (const p of $$('[data-pane]')) p.classList.toggle('on', p.dataset.pane === name)
}

// ------------------------------------------------------------------ boot
async function boot() {
  fillMapSelect()
  renderCatalogue()
  renderPaint()
  wire()
  setTab('props')
  let view: ViewMode = 'split'
  try { view = (localStorage.getItem('gubbe-editor:view') as ViewMode) || 'split' } catch { /* default */ }
  setView(view)
  setSnap(true)
  setTool('select')
  const want = new URLSearchParams(location.search).get('map')
  const saved = readAutosave()
  let ok = false
  if (want && want !== 'autosave') ok = await loadBuiltIn(want, true)
  if (!ok && saved && !want) {
    try { doc.reset(parseMap(JSON.stringify(saved))); ok = true; toast('Restored your last session (autosave)') } catch { /* broken autosave */ }
  }
  if (!ok) ok = await loadBuiltIn('arena1', true)
  if (!ok) doc.reset(newMap())
  // thumbnails from the real kit, after the first paint
  setTimeout(() => void renderThumbs(CATALOGUE, (key, url) => {
    thumbs.set(key, url)
    const b = document.querySelector(`.item[data-key="${key}"]`)
    const g = b?.querySelector('.glyph')
    if (g) { const img = document.createElement('img'); img.src = url; img.alt = ''; g.replaceWith(img) }
  }).then(() => { (window as unknown as { __editorThumbs?: number }).__editorThumbs = thumbs.size }), 300)
  ;(window as unknown as { __editor: unknown }).__editor = {
    doc, ui, top, preview, actions, applyMirror, setTool, setView, loadBuiltIn, issues: () => issues, ai, catalogue: CATALOGUE,
    isRectKind, refresh,
  }
}
void boot()
