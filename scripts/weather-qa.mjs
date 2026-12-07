// QA for time of day and weather (src/env): every theme loads on Sommardal and Arena 1 without
// console errors, ?env= works and is not saved, the Esc menu's choice is saved and comes back,
// a map's own `env` is what Auto shows, storm lightning, ice in winter, fewer drops on touch
// devices, fps with and without rain/storm/snow, and (with BASE_URL) that the default look is
// the same as before (no weather module loaded, same pixels from a fixed camera).
//
//   npm run build && npx vite preview --port 5241 &
//   SCENE_URL=http://localhost:5241/?test=1 [BASE_URL=http://localhost:5242/?test=1] node scripts/weather-qa.mjs
//   env: OUT (qa/weather), PLAYWRIGHT_CORE, CHROME, FPS_SECONDS (4), SHOTS (1: a screenshot per theme and map)
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:5173/?test=1'
const BASE_URL = process.env.BASE_URL ?? ''
const OUT = path.resolve(process.env.OUT ?? 'qa/weather')
const FPS_SECONDS = Number(process.env.FPS_SECONDS ?? 4)
const SHOTS = process.env.SHOTS !== '0'
fs.mkdirSync(OUT, { recursive: true })

const THEMES = ['auto', 'day', 'dusk', 'night', 'cycle', 'winter', 'snow', 'rain', 'storm', 'night+rain', 'dusk+snow']
/** Fixed cameras in map-local metres (y over the ground where there is terrain) */
const VIEWS = {
  sommardal: { from: [-2, 9, 46], at: [-2, 2, 0], player: [-2, 38] },
  arena1: { from: [0, 13, 26], at: [0, 0, 0], player: [0, 14] },
  playground: { from: [0, 6, 14], at: [0, 1, 0], player: [0, 8] },
}

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

async function open(url, ctxOpts = {}, ctx = null) {
  const context = ctx ?? await browser.newContext({ viewport: { width: 1280, height: 800 }, ...ctxOpts })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
  page.on('console', (m) => { if (m.type() === 'error' && !/pointer lock|Failed to load resource/i.test(m.text())) errors.push(m.text()) })
  await page.goto(url, { timeout: 180000 })
  await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 180000 })
  const ev = (code) => page.evaluate(`(async () => {
    const G = window.__game, T = G.THREE, Wx = window.__weather
    const wait = (ms) => new Promise(r => setTimeout(r, ms))
    const frame = () => new Promise(r => requestAnimationFrame(() => r()))
    const frames = async (n) => { for (let i = 0; i < n; i++) await frame() }
    ${code}
  })()`)
  return { context, page, errors, ev }
}

/** Render the scene from a fixed camera: mean brightness (0–255) and, optionally, a PNG */
const RENDER = `
  const render = async (view, file) => {
    const id = G.maps.currentMap()
    const D = id === 'playground' ? null : await G.maps.debug()
    const A = D ? D.anchor : new T.Vector3(0, 0, 0)
    const gy = (x, z) => D?.map.terrain ? D.map.terrain.at(x, z) : 0
    // the player (and so the game camera the drops follow) near the picture's camera
    G.player.position.set(view.player[0] + A.x, gy(view.player[0], view.player[1]) + A.y, view.player[1] + A.z)
    G.player.velocity.set(0, 0, 0); G.cam.yaw = 0; G.cam.pitch = 0.2
    await frames(4)
    const cam = new T.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 1000)
    cam.position.set(view.from[0] + A.x, view.from[1] + gy(view.from[0], view.from[2]) + A.y, view.from[2] + A.z)
    cam.lookAt(view.at[0] + A.x, view.at[1] + gy(view.at[0], view.at[2]) + A.y, view.at[2] + A.z)
    cam.updateMatrixWorld()
    G.renderer.render(G.scene, cam)
    const c = G.renderer.domElement
    const url = file ? c.toDataURL('image/png') : null
    const s = document.createElement('canvas'); s.width = 160; s.height = 100
    const g = s.getContext('2d'); g.drawImage(c, 0, 0, 160, 100)
    const px = g.getImageData(0, 0, 160, 100).data
    let sum = 0; for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
    return { url, mean: +(sum / (px.length / 4)).toFixed(1), small: Array.from(px) }
  }`

const save = (url, name) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(url.split(',')[1], 'base64'))
const setEnv = (ev, text) => ev(`
  const ok = Wx.set(${JSON.stringify(text)})
  for (let i = 0; i < 600; i++) { await frame(); const st = await Wx.state(); if (${JSON.stringify(text)} === 'auto' || (st && (st.applied || ${JSON.stringify(text)} === 'clear'))) break }
  await frames(4)
  const st = await Wx.state()
  return { ok, choice: Wx.choice, applied: st?.applied ?? false, particles: st?.particles ?? 0, fog: G.scene.fog?.density, amb: +G.scene.children.find((o) => o.isAmbientLight).intensity.toFixed(2) }`)

// ---------- 1. fresh visit: nothing changes, nothing extra loads ----------
const A = await open(URL_)
{
  const r = await A.ev(`await frames(10); return { choice: Wx.choice, loaded: !!(await Wx.state()), chunks: performance.getEntriesByType('resource').filter((e) => /\\/weather-[^/]*\\.js/.test(e.name)).length,
    row: [...document.querySelectorAll('#game-menu .menu-env .menu-btn')].map((b) => b.textContent) }`)
  check('fresh visit: Auto, the weather code is not even downloaded', r.choice === 'auto' && !r.loaded && r.chunks === 0, r)
  check('Esc menu has the Time and Weather buttons', r.row.length === 2 && /^Time: Auto/.test(r.row[0]) && /^Weather: Auto/.test(r.row[1]), r.row)
}

// ---------- 2. before/after: the default look matches the published build ----------
if (BASE_URL) {
  const B = await open(BASE_URL)
  for (const id of ['playground', 'arena1']) {
    const pics = []
    for (const P of [B, A]) {
      pics.push(await P.ev(`${RENDER}; if (G.maps.currentMap() !== '${id}') { await G.maps.switchMap('${id}'); await wait(600) } await frames(6); return await render(${JSON.stringify(VIEWS[id])}, true)`))
    }
    let diff = 0
    for (let i = 0; i < pics[0].small.length; i++) if (i % 4 !== 3) diff += Math.abs(pics[0].small[i] - pics[1].small[i])
    const mad = +(diff / (pics[0].small.length * 0.75)).toFixed(2)
    save(pics[0].url, `before-${id}`); save(pics[1].url, `after-${id}-auto`)
    check(`before/after on ${id}: same picture on Auto (mean abs diff < 2 of 255)`, mad < 2, { before: pics[0].mean, after: pics[1].mean, mad })
  }
  await B.context.close()
}

// ---------- 3. every theme on Sommardal and Arena 1: loads, no errors, looks different ----------
const looks = {}
for (const id of ['sommardal', 'arena1']) {
  await A.ev(`await G.maps.switchMap('${id}'); await wait(800)`)
  looks[id] = {}
  for (const th of THEMES) {
    const s = await setEnv(A.ev, th)
    const pic = await A.ev(`${RENDER}; return await render(${JSON.stringify(VIEWS[id])}, ${SHOTS})`)
    if (pic.url) save(pic.url, `${id}-${th.replace('+', '-')}`)
    looks[id][th] = { ...s, mean: pic.mean }
    check(`${id} ${th}: applied, no console errors so far`, s.ok && (th === 'auto' ? !s.applied : s.applied) && A.errors.length === 0, { mean: pic.mean, fog: s.fog && +s.fog.toFixed(4), particles: s.particles, errors: A.errors.slice(0, 2) })
  }
  const L = looks[id]
  check(`${id}: night is darker than day, dusk in between`, L.night.mean < L.dusk.mean && L.dusk.mean < L.day.mean, { day: L.day.mean, dusk: L.dusk.mean, night: L.night.mean })
  check(`${id}: rain and storm bring fog and drops, storm darker than rain`, L.rain.fog > L.auto.fog && L.storm.mean < L.rain.mean && L.rain.particles > 0 && L.storm.particles > L.rain.particles, { auto: L.auto.fog, rain: L.rain.fog, storm: L.storm.fog })
  check(`${id}: winter is whiter than Auto, snowfall has flakes`, L.winter.mean > L.auto.mean && L.snow.particles > 0, { auto: L.auto.mean, winter: L.winter.mean, snow: L.snow.mean })
  check(`${id}: night + rain is darker than rain and than night`, L['night+rain'].mean < L.rain.mean && L['night+rain'].mean <= L.night.mean + 1, { rain: L.rain.mean, night: L.night.mean, both: L['night+rain'].mean })
}

// ---------- 4. storm: lightning is a short boost of the existing lights ----------
{
  await setEnv(A.ev, 'storm')
  const r = await A.ev(`const lights = () => G.scene.children.filter((o) => o.isLight).length
    const n0 = lights(), amb = () => G.scene.children.find((o) => o.isAmbientLight).intensity
    const a0 = amb(); const f0 = (await Wx.state()).flashes
    await Wx.strike(); let peak = 0
    for (let i = 0; i < 20; i++) { await frame(); peak = Math.max(peak, amb()) }
    for (let i = 0; i < 120 && amb() > a0 + 0.01; i++) await frame()
    return { lights: [n0, lights()], a0: +a0.toFixed(2), peak: +peak.toFixed(2), after: +amb().toFixed(2), flashes: (await Wx.state()).flashes - f0 }`)
  check('storm: a strike brightens the ambient light and fades back, no lights added', r.peak > r.a0 + 0.3 && Math.abs(r.after - r.a0) < 0.05 && r.lights[0] === r.lights[1] && r.flashes >= 1, r)
}

// ---------- 5. winter: Sommardal's river is still ice; back to Auto it flows ----------
{
  await A.ev(`await G.maps.switchMap('sommardal'); await wait(600)`)
  await setEnv(A.ev, 'winter')
  const ice = await A.ev(`const m = (await G.maps.debug()).map.waterMat; const t0 = m.uniforms.uTime.value; await frames(20); return { still: m.uniforms.uTime.value === t0, color: '#' + m.uniforms.uColor.value.getHexString() }`)
  await setEnv(A.ev, 'auto')
  const flow = await A.ev(`const m = (await G.maps.debug()).map.waterMat; const t0 = m.uniforms.uTime.value; await frames(20); return { flows: m.uniforms.uTime.value !== t0, color: '#' + m.uniforms.uColor.value.getHexString() }`)
  check('winter: the river freezes (still, icy colour) and thaws on Auto', ice.still && flow.flows && ice.color !== flow.color, { ice, flow })
}

// ---------- 6. a map's own env is what Auto shows ----------
{
  const r = await A.ev(`await G.maps.switchMap('arena1'); await wait(500)
    const a1 = structuredClone((await G.maps.debug()).map.def)
    a1.id = 'arena1-night'; a1.env = 'night+snow'
    await G.maps.loadDef(a1); await wait(300)
    for (let i = 0; i < 300 && !(await Wx.state()).applied; i++) await frame()
    await frames(4)
    const live = await Wx.state()
    const st = { resolved: { ...live.resolved }, applied: live.applied }
    const row = [...document.querySelectorAll('#game-menu .menu-env .menu-btn')].map((b) => b.textContent)
    await G.maps.switchMap('playground'); await wait(300); await frames(4)
    const back = await Wx.state()
    return { resolved: st.resolved, applied: st.applied, row, backApplied: back.applied, backFog: G.scene.fog.density }`)
  check("a map's env (night+snow) shows on Auto, the menu says so; the playground is plain again", r.resolved.time === 'night' && r.resolved.weather === 'snow' && r.applied && /Auto \(Night\)/.test(r.row[0]) && /Auto \(Snowfall\)/.test(r.row[1]) && !r.backApplied, r)
}

// ---------- 7. the menu's choice is saved; ?env= wins for the visit and is not saved ----------
{
  const r1 = await A.ev(`document.querySelector('#game-menu').classList.remove('hidden')
    const t = document.querySelector('#game-menu [data-env="time"]'); t.click(); await frames(2)
    const w = document.querySelector('#game-menu [data-env="weather"]'); w.click(); w.click(); await frames(2)
    return { choice: Wx.choice, stored: localStorage.getItem('gubbe-env'), text: [t.textContent, w.textContent], menuOpen: !document.querySelector('#game-menu').classList.contains('hidden') }`)
  check('menu: Time and Weather cycle (Day, Rain), stay in the menu, saved', r1.choice === 'day+rain' && r1.stored === 'day+rain' && r1.menuOpen && r1.text[0] === 'Time: Day' && r1.text[1] === 'Weather: Rain', r1)
  await A.page.reload({ timeout: 180000 })
  await A.page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 180000 })
  const r2 = await A.ev(`for (let i = 0; i < 300 && !(await Wx.state())?.applied; i++) await frame(); return { choice: Wx.choice, applied: (await Wx.state())?.applied }`)
  check('saved: after a reload the choice is back and applied', r2.choice === 'day+rain' && r2.applied, r2)
  const sep = URL_.includes('?') ? '&' : '?'
  await A.page.goto(URL_ + sep + 'env=night+storm', { timeout: 180000 })
  await A.page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 180000 })
  const r3 = await A.ev(`for (let i = 0; i < 300 && !(await Wx.state())?.applied; i++) await frame(); return { choice: Wx.choice, applied: (await Wx.state())?.applied, stored: localStorage.getItem('gubbe-env') }`)
  check('?env=night+storm: applied for this visit, the saved choice untouched', r3.choice === 'night+storm' && r3.applied && r3.stored === 'day+rain', r3)
  await A.page.goto(URL_ + sep + 'env=fog', { timeout: 180000 })
  await A.page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 180000 })
  const r4 = await A.ev(`return { choice: Wx.choice }`)
  check('?env=<unknown>: ignored (the saved choice), a warning not an error', r4.choice === 'day+rain', r4)
  await A.ev(`Wx.set('auto'); localStorage.removeItem('gubbe-env')`)
}

// ---------- 8. fps: Sommardal and Arena 1, without and with weather ----------
const fpsRows = []
{
  const fps = (label) => A.ev(`await frames(20); const t0 = performance.now(); let n = 0, worst = 0, last = t0
    while (performance.now() - t0 < ${FPS_SECONDS * 1000}) { await frame(); const now = performance.now(); worst = Math.max(worst, now - last); last = now; n++ }
    const s = (performance.now() - t0) / 1000
    return { label: '${label}', fps: +(n / s).toFixed(1), worstMs: Math.round(worst), calls: G.renderer.info.render.calls }`)
  for (const id of ['sommardal', 'arena1']) {
    await A.ev(`await G.maps.switchMap('${id}'); await wait(800); const D = await G.maps.debug(); const s = D.map.spawns.find((s) => s.team === 'a')
      G.player.position.copy(s.p); G.player.velocity.set(0, 0, 0); G.cam.pitch = 0.15; await frames(6)`)
    // the same theme twice, the first and last run: how much the machine's load moves the numbers
    for (const th of ['auto', 'rain', 'storm', 'snow', 'auto']) {
      await setEnv(A.ev, th)
      const r = await fps(`${id} ${th}`)
      fpsRows.push(r)
      console.log(`     fps ${r.label.padEnd(18)} ${String(r.fps).padStart(5)}  worst ${r.worstMs} ms  calls ${r.calls}`)
    }
  }
  await setEnv(A.ev, 'auto')
  const by = (l) => fpsRows.filter((r) => r.label === l)
  for (const id of ['sommardal', 'arena1']) {
    // the slower of the two Auto runs (before and after): on a loaded machine they differ by a lot
    const auto = Math.min(...by(`${id} auto`).map((r) => r.fps))
    const worst = Math.min(...['rain', 'storm', 'snow'].map((t) => by(`${id} ${t}`)[0].fps))
    const calls = ['rain', 'storm', 'snow'].map((t) => by(`${id} ${t}`)[0].calls - by(`${id} auto`)[0].calls)
    check(`fps on ${id}: weather keeps ≥ 70 % of Auto's fps, at most 2 extra draw calls`, worst >= auto * 0.7 && calls.every((c) => c <= 2), { auto, worst, extraCalls: calls })
  }
}

// ---------- 9. touch device: fewer drops ----------
{
  const M = await open(URL_ + (URL_.includes('?') ? '&' : '?') + 'env=rain', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const r = await M.ev(`for (let i = 0; i < 300 && !(await Wx.state())?.applied; i++) await frame(); await frames(10)
    return { coarse: matchMedia('(pointer: coarse)').matches, particles: (await Wx.state()).particles }`)
  const desktop = looks.arena1.rain.particles
  check('touch device (390 × 844): rain with about a third of the drops, no errors', r.coarse && r.particles > 0 && r.particles < desktop * 0.5 && M.errors.length === 0, { ...r, desktop, errors: M.errors.slice(0, 2) })
  if (SHOTS) await M.page.screenshot({ path: path.join(OUT, 'mobile-playground-rain.png') })
  await M.context.close()
}

check('no console errors in the whole run', A.errors.length === 0, A.errors.slice(0, 3))
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ looks, fps: fpsRows }, null, 2))
await browser.close()
console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
