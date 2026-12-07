// QA for the map editor (editor.html, src/editor, MAPS.md → Editor): open it, load Arena 1,
// paint tiles, place a crate and a spawn, rotate, mirror, undo/redo, validate, export JSON,
// levels (Arena 1's underground), the CC0 model pieces,
// re-import it, the AI panel (not configured → fallback; paste → diff preview → accept → undo),
// "Play this map" (the game loads the draft and the player spawns on it), the phone view.
//
//   npm run dev && node scripts/editor-qa.mjs   → qa/editor/*.png (not committed)
//   env: EDITOR_URL (default http://localhost:5173), OUT, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const BASE = (process.env.EDITOR_URL ?? 'http://localhost:5173').replace(/\/$/, '')
const OUT = path.resolve(process.env.OUT ?? 'qa/editor')
fs.mkdirSync(OUT, { recursive: true })

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()) })
// HTTP errors other than the AI endpoint (which is absent under vite dev: that is the point of the fallback check)
page.on('response', (r) => { if (r.status() >= 400 && !/\/\.netlify\/functions\/map-ai/.test(r.url())) errors.push(`${r.status()} ${r.url()}`) })

await page.goto(`${BASE}/editor.html`)
await page.evaluate(() => localStorage.clear())
await page.reload()
await page.waitForFunction(() => window.__editor && window.__editor.doc.def.pieces.length > 0, null, { timeout: 60000 })

const E = (fn, arg) => page.evaluate(fn, arg)
/** map metres → page pixels in the top view */
const at = (x, z) => E(([x, z]) => {
  const t = window.__editor.top
  const r = t.canvas.getBoundingClientRect()
  const [sx, sy] = t.toScreen(x, z)
  return [r.left + sx, r.top + sy]
}, [x, z])
const clickMap = async (x, z, opts = {}) => { const [px, py] = await at(x, z); await page.mouse.click(px, py, opts) }
const frames = (n = 3) => page.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f) }), n)
const counts = () => E(() => { const d = window.__editor.doc.def; return { pieces: d.pieces.length, spawns: d.spawns.length, pickups: d.pickups?.length ?? 0 } })

// --- load Arena 1 from the menu
await page.selectOption('#map-select', 'arena1')
await page.waitForFunction(() => window.__editor.doc.def.id === 'arena1')
await frames(5)
const c0 = await counts()
check('Arena 1 loads from the built-in menu', c0.pieces > 80 && c0.spawns === 6, c0)
await page.waitForFunction(() => (window.__editorThumbs ?? 0) > 20, null, { timeout: 60000 }).catch(() => {})
check('catalogue thumbnails rendered from the kit', (await E(() => document.querySelectorAll('#catalogue img').length)) > 20)
check('3D preview built with the game builder', await E(() => (window.__editor.preview?.stats.triangles ?? 0) > 5000), await E(() => window.__editor.preview?.stats))
await page.screenshot({ path: path.join(OUT, '01-arena1-split.png') })

// --- paint tiles (B, snow, a 2x2 brush stroke)
await page.keyboard.press('KeyB')
await page.click('.swatch[title="Paint snow"]')
const [p0x, p0y] = await at(-9, 9), [p1x, p1y] = await at(-3, 9)
await page.mouse.move(p0x, p0y)
await page.mouse.down()
await page.mouse.move(p1x, p1y, { steps: 8 })
await page.mouse.up()
const snow = await E(() => { const t = window.__editor.doc.def.tiles; const ch = Object.entries(t.legend).find(([, s]) => s === 'snow')?.[0]; return ch ? t.rows.join('').split(ch).length - 1 : 0 })
check('painting puts snow tiles on the floor layer', snow >= 3, { snow })
await page.keyboard.press('KeyV')

// --- place a crate and a spawn from the catalogue
await page.click('.item[data-key="crate"]')
await clickMap(6, 6)
await page.click('.item[data-key="spawn-ffa"]')
await clickMap(-10, 15)
await page.keyboard.press('Escape')
const c1 = await counts()
const last = await E(() => { const d = window.__editor.doc.def; return { crate: d.pieces.at(-1), spawn: d.spawns.at(-1) } })
check('placed a crate (snapped)', c1.pieces === c0.pieces + 1 && last.crate.type === 'crate' && last.crate.at[0] === 6 && last.crate.at[1] === 6, last.crate)
check('placed an FFA spawn', c1.spawns === c0.spawns + 1 && last.spawn.team === 'ffa', last.spawn)

// --- select the crate, rotate it, move it with an arrow key
await clickMap(6, 6)
const selected = await E(() => window.__editor.doc.sel)
check('clicking the crate selects it', selected.length === 1 && selected[0].kind === 'piece' && selected[0].i === c1.pieces - 1, selected)
await page.keyboard.press('KeyR')
check('R rotates 90°', (await E(() => window.__editor.doc.def.pieces.at(-1).rot)) === 90)
await page.keyboard.press('ArrowRight')
check('arrow nudges one grid step', (await E(() => window.__editor.doc.def.pieces.at(-1).at[0])) === 6.5)
check('properties panel shows the crate', await E(() => document.querySelector('#pane-props h3')?.textContent.includes('crate')))

// --- mirror east ↔ west
await page.keyboard.press('KeyM')
await page.click('[data-mirror="x"]')
const mir = await E(() => window.__editor.doc.def.pieces.at(-1))
check('mirror X adds the copy across x = 0', mir.type === 'crate' && mir.at[0] === -6.5 && mir.at[1] === 6 && mir.rot === 270, mir)
await page.screenshot({ path: path.join(OUT, '02-painted-placed-mirrored.png') })

// --- undo / redo
const before = await counts()
await page.keyboard.press('Control+z')
const undone = await counts()
await page.keyboard.press('Control+y')
const redone = await counts()
check('undo removes the mirrored copy, redo brings it back', undone.pieces === before.pieces - 1 && redone.pieces === before.pieces, { before, undone, redone })
for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z')
check('undo walks back to the plain placement (no mirror, no nudge, no rot)', await E(() => { const p = window.__editor.doc.def.pieces.at(-1); return p.type === 'crate' && p.at[0] === 6 && !p.rot }))
for (let i = 0; i < 4; i++) await page.keyboard.press('Control+y')

// --- validation: a spawn on top of another is flagged, then undone
await page.click('[data-tab="problems"]')
const okBefore = await E(() => window.__editor.issues().filter((i) => /overlap/.test(i.msg)).length)
await page.click('.item[data-key="spawn-a"]')
const firstA = await E(() => window.__editor.doc.def.spawns.find((s) => s.team === 'a').at)
await clickMap(firstA[0], firstA[1])
await page.keyboard.press('Escape')
await frames(3)
const overl = await E(() => [...document.querySelectorAll('#pane-problems li')].map((l) => l.textContent))
check('validation lists overlapping spawns', overl.some((t) => /overlap/.test(t)) && okBefore === 0, overl.slice(0, 6))
await page.screenshot({ path: path.join(OUT, '03-problems.png') })
await page.keyboard.press('Control+z')
await frames(2)
check('validateMap() has no errors on the edited Arena 1', await E(() => window.__editor.issues().filter((i) => i.level === 'error').length) === 0, await E(() => window.__editor.issues().map((i) => i.msg)))

// --- export JSON, load another map, re-import the file
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="save"]')])
const file = path.join(OUT, 'exported-arena1.json')
await dl.saveAs(file)
const exported = JSON.parse(fs.readFileSync(file, 'utf8'))
const current = await E(() => window.__editor.doc.def)
check('Save JSON downloads the map as it is', JSON.stringify(exported) === JSON.stringify(current), { pieces: exported.pieces.length })
await page.selectOption('#map-select', 'outpost')
await page.waitForFunction(() => window.__editor.doc.def.id === 'outpost')
await page.setInputFiles('#file', file)
await page.waitForFunction(() => window.__editor.doc.def.id === 'arena1')
check('Open… re-imports the exported JSON exactly', JSON.stringify(await E(() => window.__editor.doc.def)) === JSON.stringify(exported))

// --- Copy as TS
await context.grantPermissions(['clipboard-read', 'clipboard-write'])
await page.click('[data-action="copy-ts"]')
const ts = await E(() => navigator.clipboard.readText()).catch(() => '')
check('Copy as TS gives a MapDef module', /import type \{ MapDef \} from '..\/format'/.test(ts) && /export default/.test(ts), ts.slice(0, 80))

// --- AI panel: not configured here → fallback message; paste → diff preview → accept → undo
await page.click('[data-tab="ai"]')
await page.fill('.ai-input', 'add a crate in mid')
await page.click('#pane-ai .btn.primary')
await page.waitForFunction(() => /AI är inte påslagen än/.test(document.querySelector('.ai-status')?.textContent ?? ''), null, { timeout: 20000 }).catch(() => {})
check('AI not configured → "AI är inte påslagen än" + copy-prompt fallback', await E(() => /AI är inte påslagen än/.test(document.querySelector('.ai-status').textContent) && !!document.querySelector('[data-action="copy-prompt"]')))
const prompt = await E(async () => { document.querySelector('[data-action="copy-prompt"]').click(); await new Promise((r) => setTimeout(r, 200)); return navigator.clipboard.readText() }).catch(() => '')
check('Copy AI prompt has the format and the map JSON', prompt.includes('MAP FORMAT') && prompt.includes('"id": "arena1"'), prompt.length)
const proposal = await E(() => {
  const d = structuredClone(window.__editor.doc.def)
  d.pieces.push({ type: 'crate', at: [3, 2], id: 'ai-crate' })
  d.pieces[0].at = [d.pieces[0].at[0] + 0, d.pieces[0].at[1] + 1] // moved
  d.pickups.pop() // removed
  return JSON.stringify(d)
})
const piecesBeforeAi = (await counts()).pieces
await page.fill('.ai-paste', '```json\n' + proposal + '\n```')
await page.click('text=Preview pasted JSON')
const diff = await E(() => window.__editor.ui.diff?.diff.counts)
check('pasted answer previews as a diff (1 added, 1 moved, 1 removed)', diff && diff.added === 1 && diff.moved === 1 && diff.removed === 1, diff)
await frames(4)
await page.screenshot({ path: path.join(OUT, '04-ai-diff-preview.png') })
check('nothing changes before Accept', (await counts()).pieces === piecesBeforeAi)
await page.click('[data-action="ai-accept"]')
check('Accept applies the proposal', (await counts()).pieces === piecesBeforeAi + 1 && await E(() => window.__editor.ui.diff === null))
await page.keyboard.press('Control+z')
check('Accept is undoable', (await counts()).pieces === piecesBeforeAi)

// --- levels: Arena 1 has an underground (format v2): Ground / Below ground; placing below sits on its floor
const lv = await E(() => ({ shown: !document.getElementById('level-wrap').hidden, options: [...document.querySelectorAll('#level option')].map((o) => o.textContent) }))
check('level selector on a map with an underground: All, Ground, Below ground', lv.shown && lv.options.length === 3 && /Below ground/.test(lv.options[2]), lv)
await page.selectOption('#level', '-1')
const dimmed = await E(() => window.__editor.ui.level)
await page.click('.item[data-key="crate"]')
await clickMap(8, 0)
await page.keyboard.press('Escape')
const under = await E(() => window.__editor.doc.def.pieces.at(-1))
check('placing on Below ground puts it on the underground floor (y = -depth)', dimmed === -1 && under.type === 'crate' && under.y === -3.2, under)
await frames(3)
await page.screenshot({ path: path.join(OUT, '04b-below-ground.png') })
check('only things below ground are selectable there (the stair well, not the deck above)', await E(() => {
  const t = window.__editor.top
  const d = window.__editor.doc.def
  const well = d.pieces.findIndex((p) => p.id === 'well-b')
  const r = t.hitTest(d.pieces[well].at)
  return r && r.kind === 'piece' && d.pieces[r.i].y !== undefined && d.pieces[r.i].y <= -1.6
}))
await page.keyboard.press('Control+z')
await page.selectOption('#level', '')
await page.selectOption('#map-select', 'outpost')
await page.waitForFunction(() => window.__editor.doc.def.id === 'outpost')
await frames(2)
check('no level selector on a map without an underground', await E(() => document.getElementById('level-wrap').hidden))

// --- the CC0 model pieces are in the catalogue and place as model pieces (with their kit fallback)
const modelItems = await E(() => [...document.querySelectorAll('.item[data-key^="model-"]')].map((e) => e.dataset.key))
check('catalogue lists the CC0 model pieces', modelItems.length >= 14 && modelItems.includes('model-sandbags') && modelItems.includes('model-suv'), modelItems)
const nBefore = (await counts()).pieces
await page.click('.item[data-key="model-sandbags"]')
await clickMap(2, 6)
await page.keyboard.press('Escape')
const mp = await E(() => window.__editor.doc.def.pieces.at(-1))
check('placing a model piece: type model, its fallback kit piece kept', (await counts()).pieces === nBefore + 1 && mp.type === 'model' && mp.model === 'sandbags' && mp.fallback?.type === 'sandbags' && mp.at[0] === 2, mp)
await page.waitForFunction(() => (window.__editor.preview?.stats.meshes ?? 0) > 0, null, { timeout: 20000 }).catch(() => {})
check('validateMap() has no errors with the model piece', await E(() => window.__editor.issues().filter((i) => i.level === 'error').length) === 0, await E(() => window.__editor.issues().map((i) => i.msg)))
await page.keyboard.press('Control+z')

// --- 2D only and 3D only views
await page.keyboard.press('Digit3')
await frames(6)
await page.screenshot({ path: path.join(OUT, '05-3d.png') })
await page.keyboard.press('Digit1')
await frames(3)
await page.screenshot({ path: path.join(OUT, '06-2d.png') })
await page.keyboard.press('Digit2')

// --- Play this map: the game opens on the draft, the player spawns on a map spawn
const def = await E(() => { const d = structuredClone(window.__editor.doc.def); d.id = 'editor-draft'; d.name = 'Editor draft'; return d })
await E((d) => window.__editor.doc.replace(d, 'load'), def)
const [popup] = await Promise.all([context.waitForEvent('page'), page.click('[data-action="play"]')])
await popup.waitForURL(/map=custom/, { timeout: 15000 }).catch(() => {})
check('Play opens the game with ?map=custom', /\?map=custom/.test(popup.url()), popup.url())
await popup.close()
const game = await context.newPage()
game.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(`game: ${e.message}`) })
await game.goto(`${BASE}/?map=custom&test=1`)
await game.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
await game.waitForFunction(() => window.__game.maps.currentMap() === 'editor-draft', null, { timeout: 30000 }).catch(() => {})
const spawned = await game.evaluate(async () => {
  const G = window.__game
  const D = await G.maps.debug()
  const p = G.player.position
  const local = [p.x - D.anchor.x, p.y - D.anchor.y, p.z - D.anchor.z]
  const spawns = D.map?.def.spawns ?? []
  const near = Math.min(...spawns.map((s) => Math.hypot(s.at[0] - local[0], s.at[1] - local[2])))
  return { map: G.maps.currentMap(), local: local.map((v) => +v.toFixed(2)), near: +near.toFixed(2) }
})
check('the game loads the editor map and the player spawns on one of its spawns', spawned.map === 'editor-draft' && spawned.near < 1.5, spawned)
await new Promise((r) => setTimeout(r, 1500))
await game.screenshot({ path: path.join(OUT, '07-played-in-game.png') })
await game.close()

// --- phone: read-only preview with a note
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
phone.on('pageerror', (e) => errors.push(`phone: ${e.message}`))
await phone.goto(`${BASE}/editor.html?map=outpost`)
await phone.waitForFunction(() => window.__editor && window.__editor.doc.def.id === 'outpost', null, { timeout: 60000 })
await new Promise((r) => setTimeout(r, 800))
const mob = await phone.evaluate(() => ({ readOnly: window.__editor.ui.readOnly, note: !document.getElementById('mobile-note').hidden, left: getComputedStyle(document.querySelector('.left')).display, overflow: document.documentElement.scrollWidth > innerWidth }))
check('phone: read-only preview with a note, no editing panels, no sideways scroll', mob.readOnly && mob.note && mob.left === 'none' && !mob.overflow, mob)
await phone.screenshot({ path: path.join(OUT, '08-phone.png') })
await phone.close()

check('no page errors', errors.length === 0, errors.slice(0, 5))
await browser.close()
console.log(fails ? `\n${fails} check(s) failed` : '\nall editor checks passed')
process.exit(fails ? 1 : 0)
