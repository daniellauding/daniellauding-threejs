// QA for Longshot (src/maps/data/longshot.ts): loads it, both teams' spawns, walk to mid,
// the tower → tower sightline (raycast through both firing slits), walls, stairs, ramp,
// ladder, jump pad, water, pickups, horses, draw calls, back to the playground.
// Screenshots: top-down, each tower looking down the map, mid, ditch, ridge.
//
//   npm run dev && node scripts/longshot-qa.mjs   → qa/longshot/*.png (not committed)
//   env: SCENE_URL (default http://localhost:5173/?test=1), OUT, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:5173/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/longshot')
const DRAW_BUDGET = 150
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
const mapWarnings = []
page.on('console', (m) => { if (m.type() === 'warning' && /^Map [a-z0-9-]+:/.test(m.text())) mapWarnings.push(m.text()) })
await page.goto(URL_)
await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })

const ev = (code) => page.evaluate(`(async () => {
  const G = window.__game, T = G.THREE
  const wait = (ms) => new Promise(r => setTimeout(r, ms))
  const frame = () => new Promise(r => requestAnimationFrame(() => r()))
  const until = async (fn, ms = 4000) => { const t0 = performance.now(); while (!fn()) { if (performance.now() - t0 > ms) return false; await frame() } return true }
  const D = await G.maps.debug()
  const A = D.anchor
  const W = (x, y, z) => new T.Vector3(x + A.x, y + A.y, z + A.z)
  const L = (p) => [+(p.x - A.x).toFixed(2), +(p.y - A.y).toFixed(2), +(p.z - A.z).toFixed(2)]
  const face = (dx, dz) => { G.cam.yaw = Math.atan2(-dx, -dz); G.player.facingYaw = G.cam.yaw + Math.PI }
  const put = async (x, y, z, dx = 0, dz = -1) => {
    for (const k in G.keys) G.keys[k] = false
    G.player.position.copy(W(x, y, z)); G.player.velocity.set(0, 0, 0)
    face(dx, dz); G.cam.pitch = 0.3; G.cam.distance = G.cam.currentDistance = 5
    G.tps.motion.stamina = 1; G.tps.motion.exhausted = false
    await frame(); await frame(); await wait(150)
  }
  const walk = async (ms) => { G.keys.KeyW = true; await wait(ms); G.keys.KeyW = false; await wait(120) }
  ${code}
})()`)

let fails = 0
const results = {}
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

/** Render from a camera of our own (map-local metres) and save it */
async function render(name, cam) {
  const data = await page.evaluate(async (c) => {
    const G = window.__game, T = G.THREE
    const A = (await G.maps.debug()).anchor
    let camera
    if (c.ortho) {
      const h = c.ortho / 2, aspect = innerWidth / innerHeight
      camera = new T.OrthographicCamera(-h * aspect, h * aspect, h, -h, 0.1, 400)
      camera.position.set(A.x, 120, A.z)
      camera.up.set(0, 0, -1)
      camera.lookAt(A.x, 0, A.z)
    } else {
      camera = new T.PerspectiveCamera(c.fov ?? 55, innerWidth / innerHeight, 0.1, 1000)
      camera.position.set(c.from[0] + A.x, c.from[1] + A.y, c.from[2] + A.z)
      camera.lookAt(c.at[0] + A.x, c.at[1] + A.y, c.at[2] + A.z)
    }
    camera.updateMatrixWorld()
    const fog = G.scene.fog
    if (c.ortho) G.scene.fog = null
    G.renderer.render(G.scene, camera)
    G.scene.fog = fog
    const info = { calls: G.renderer.info.render.calls, triangles: G.renderer.info.render.triangles }
    return { url: G.renderer.domElement.toDataURL('image/png'), info }
  }, cam)
  const f = path.join(OUT, `${name}.png`)
  fs.writeFileSync(f, Buffer.from(data.url.split(',')[1], 'base64'))
  return { file: path.basename(f), ...data.info }
}

const base = await ev(`await wait(500); return { horses: G.tps.stable.horses.length, pickups: G.arsenal.pickups.list.length, map: G.maps.currentMap(),
  items: G.interactions.items.length, visible: G.scene.children.filter((o) => o.visible).length }`)

// ---------- load ----------
await ev(`await G.maps.switchMap('longshot')`)
const r = await ev(`await wait(600); return { map: G.maps.currentMap(), stats: D.map?.stats, pos: L(G.player.position),
  spawns: D.map.spawns.map((s) => [s.team, ...L(s.p)]), pickupsActive: G.arsenal.pickups.list.filter((p) => !p.off).length,
  pickupsMap: D.map.pickups.length, pickupsInside: G.arsenal.pickups.list.filter((p) => !p.off).every((p) => D.map.bounds.containsPoint(p.pos)),
  horses: G.tps.stable.horses.length, kinds: D.map.pickups.map((p) => p.kind + (p.weapon ? ':' + p.weapon : '')),
  bounds: [D.map.bounds.min.x, D.map.bounds.min.z, D.map.bounds.max.x, D.map.bounds.max.z] }`)
check('longshot: loads', r.map === 'longshot', { stats: r.stats })
check('longshot: spawned on a team A spawn', r.spawns.some((s) => s[0] === 'a' && Math.hypot(s[1] - r.pos[0], s[3] - r.pos[2]) < 0.6), { pos: r.pos })
// the far corners of the strip vs the world bound (95 m round the world's middle), with the player's 0.4 m margin
const b = r.bounds
const far = Math.max(...[[b[0] + 0.4, b[1] + 0.4], [b[2] - 0.4, b[1] + 0.4], [b[0] + 0.4, b[3] - 0.4], [b[2] - 0.4, b[3] - 0.4]].map(([x, z]) => Math.hypot(x, z)))
check('longshot: the whole walkable strip is inside WORLD_RADIUS (95 m)', far < 95, { farthest: +far.toFixed(2), bounds: b })
await page.screenshot({ path: path.join(OUT, 'spawn-a.png') })

// both teams: every spawn stands on the floor, not inside anything, facing down the map
const sp = await ev(`const out = []
  for (const s of D.map.spawns) { const l = L(s.p); await put(l[0], 0, l[2], s.team === 'b' ? 1 : -1, 0); await wait(250)
    out.push({ team: s.team, at: l, now: L(G.player.position), moved: +G.player.position.distanceTo(s.p).toFixed(2), zone: D.state.zone }) }
  return out`)
check('longshot: 3 spawns per team, each clear (no push-out)', sp.filter((s) => s.team === 'a').length === 3 && sp.filter((s) => s.team === 'b').length === 3 && sp.every((s) => s.moved < 0.05), sp)
check('longshot: spawns sit in their bases', sp.every((s) => s.zone === (s.team === 'a' ? 'A Base' : 'B Base')), sp.map((s) => s.zone))
await ev(`await put(-55.5, 0, -1, 1, 0); G.cam.pitch = 0.12; await wait(500)`)
await page.screenshot({ path: path.join(OUT, 'spawn-b.png') })

// draw calls in play: spawn, tower, mid, ridge, ditch
const dc = await ev(`const out = {}
  for (const [k, x, y, z, dx] of [['spawnB', -55.5, 0, -1, 1], ['towerB', -49, 4, 0, 1], ['mid', -6, 0, 4.4, 1], ['ridge', -33, 3.2, -8.9, 1], ['ditch', -30, 0, 7.2, 1], ['towerA', 49, 4, 0, -1]]) {
    await put(x, y, z, dx, 0); G.cam.pitch = 0.12; await wait(450); out[k] = G.renderer.info.render.calls }
  out.tris = G.renderer.info.render.triangles; return out`)
results.drawCalls = dc
check(`longshot: draw calls < ${DRAW_BUDGET} (game view)`, Math.max(...Object.entries(dc).filter(([k]) => k !== 'tris').map(([, v]) => v)) < DRAW_BUDGET, dc)

// walk from B's front to mid along the open lane (z = 4.4)
const wm = await ev(`await put(-44, 0, 4.4, 1, 0); G.keys.KeyW = true; const ok = await until(() => G.player.position.x - A.x > -4.5, 40000); G.keys.KeyW = false; await wait(200)
  return { ok, pos: L(G.player.position), zone: D.state.zone }`)
check('longshot: walks from base B to mid', wm.ok && wm.zone === 'Mid', wm)

// sightline: B tower's middle slit → A tower's middle slit, eye height, nothing in between
const sl = await ev(`const list = []; G.weapon.collectHitList(list)
  const from = W(-48.5, 5.5, 0), to = W(48.5, 5.5, 0), dir = to.clone().sub(from).normalize(), len = from.distanceTo(to)
  const hit = new T.Raycaster(from, dir, 0, len).intersectObjects(list, true)[0]
  const back = new T.Raycaster(to, dir.clone().negate(), 0, len).intersectObjects(list, true)[0]
  // and the slit is a slit: 0.6 m to the side of it is wall
  const side = new T.Raycaster(W(-48.5, 5.5, 1.0), new T.Vector3(1, 0, 0), 0, 5).intersectObjects(list, true)[0]
  const low = new T.Raycaster(W(-48.5, 4.6, 0), new T.Vector3(1, 0, 0), 0, 5).intersectObjects(list, true)[0]
  return { len: +len.toFixed(1), hit: hit ? L(hit.point) : null, back: back ? L(back.point) : null, side: side ? L(side.point) : null, low: low ? L(low.point) : null }`)
check('longshot: sightline tower B → tower A is clear (raycast through both slits)', !sl.hit && !sl.back, sl)
check('longshot: the slit is a slit (wall beside and below it)', sl.side && Math.abs(sl.side[0] + 47.3) < 0.1 && sl.low && Math.abs(sl.low[0] + 47.3) < 0.1, sl)

// walls: the tower's side from the valley, the parapet from on top, the north outer wall
const wl = await ev(`await put(-44.5, 0, -1, -1, 0); await walk(1600); const tower = L(G.player.position)
  await put(-49, 4, 3.6, 1, 0); await walk(1500); const parapet = L(G.player.position)
  await put(-34, 0, -3, 0, -1); await walk(1500); const ridgeFace = L(G.player.position)
  await put(30, 0, 9.5, 0, 1); await walk(1500); const south = L(G.player.position)
  return { tower, parapet, ridgeFace, south }`)
check('longshot: tower side, parapet, ridge face and outer wall stop him', wl.tower[0] > -47 + 0.3 && wl.parapet[0] < -47.3 - 0.3 && Math.abs(wl.parapet[1] - 4) < 0.05 &&
  wl.ridgeFace[2] > -6.4 && wl.south[2] < 11.4 - 0.3, wl)

// stairs up the B tower (from the spawn pocket, east)
const ts = await ev(`await put(-59, 0, 3, 1, 0); G.keys.KeyW = true; await until(() => G.player.position.x - A.x > -51, 15000); G.keys.KeyW = false; await wait(300); return { pos: L(G.player.position), zone: D.state.zone }`)
check('longshot: climbs the stairs onto tower B', Math.abs(ts.pos[1] - 4) < 0.05 && ts.zone === 'B Tower', ts)
await ev(`await put(-49, 4, 0, 1, 0); G.cam.pitch = 0.05; await wait(400)`)
await page.screenshot({ path: path.join(OUT, 'tower-b-game.png') })

// ladder up tower A's north face (mirror of B: x = 50, z = -5.05)
const ld = await ev(`await put(50, 0, -5.8, 0, 1); G.keys.KeyW = true; const on = await until(() => D.state.onLadder, 1500); await until(() => G.player.position.y - A.y > 3.9 && G.player.isGrounded && !D.state.onLadder, 6000); G.keys.KeyW = false; await wait(400); return { onLadder: on, pos: L(G.player.position) }`)
check('longshot: climbs the ladder onto tower A', ld.onLadder && Math.abs(ld.pos[1] - 4) < 0.1 && ld.pos[2] > -5, ld)

// stairs from base B up onto the ridge, and the valley ramp up to the ridge (A side)
const rs = await ev(`await put(-42.6, 0, -8.9, 1, 0); G.keys.KeyW = true; await until(() => G.player.position.x - A.x > -33, 15000); G.keys.KeyW = false; await wait(300); return { pos: L(G.player.position), zone: D.state.zone }`)
check('longshot: base stairs up onto the ridge', Math.abs(rs.pos[1] - 3.2) < 0.05 && rs.zone === 'Ridge', rs)
await page.screenshot({ path: path.join(OUT, 'ridge-game.png') })
const rr = await ev(`await put(12, 0, 0, 0, -1); G.keys.KeyW = true; await until(() => G.player.position.z - A.z < -7.5, 15000); G.keys.KeyW = false; await wait(300); return { pos: L(G.player.position), zone: D.state.zone }`)
check('longshot: valley ramp up onto the ridge', Math.abs(rr.pos[1] - 3.2) < 0.12 && rr.zone === 'Ridge', rr)

// jump pad B → the ridge
const jp = await ev(`const n0 = D.state.padLaunches; await put(-29, 0, -1.6, 0, -1); G.keys.KeyW = true; await until(() => D.state.padLaunches > n0, 2500); G.keys.KeyW = false
  const launched = D.state.padLaunches > n0; await wait(200); await until(() => G.player.isGrounded, 4000); await wait(300); return { launched, pos: L(G.player.position), zone: D.state.zone }`)
check('longshot: jump pad lands him on the ridge', jp.launched && Math.abs(jp.pos[1] - 3.2) < 0.12 && jp.zone === 'Ridge', jp)

// the ditch: water slows him, the underpass gets him through
const wt = await ev(`await put(-22, 0, 8.6, 1, 0); G.keys.KeyW = true; await wait(200); const a = G.player.position.clone(); await wait(800); const wet = G.player.position.distanceTo(a); const inWater = D.state.inWater
  G.keys.KeyW = false; await put(-38, 0, 8.6, 1, 0); G.keys.KeyW = true; await wait(200); const b = G.player.position.clone(); await wait(800); const dry = G.player.position.distanceTo(b); G.keys.KeyW = false
  await put(-10, 0, 8.6, 1, 0); G.keys.KeyW = true; const through = await until(() => G.player.position.x - A.x > 9, 40000); G.keys.KeyW = false
  return { inWater, wet: +wet.toFixed(2), dry: +dry.toFixed(2), through, pos: L(G.player.position) }`)
check('longshot: ditch water slows him', wt.inWater && wt.wet < wt.dry * 0.75, wt)
check('longshot: walks through the underpass', wt.through, wt)
await ev(`await put(-11, 0, 8.6, 1, 0); G.cam.pitch = 0.08; G.cam.distance = G.cam.currentDistance = 3.5; await wait(400)`)
await page.screenshot({ path: path.join(OUT, 'ditch-game.png') })

// pickups: the set, and the mid rocket launcher can be taken
const want = { 'weapon:rl': 1, 'weapon:mg': 2 }
const count = (k) => r.kinds.filter((x) => x === k).length
check('longshot: pickups placed, inside the map', r.pickupsActive === r.pickupsMap && r.pickupsInside, { active: r.pickupsActive, map: r.pickupsMap })
check('longshot: RL at mid, MG on both flanks, health and ammo along the routes', Object.entries(want).every(([k, n]) => count(k) === n) && count('health') === 5 && count('ammo:mg') === 2 && count('ammo:rl') === 0, r.kinds)
const pk = await ev(`await put(0, 0, 5, 0, -1); await walk(700); await wait(300)
  const rl = G.arsenal.pickups.list.find((p) => !p.off && p.weapon === 'rl' && p.kind === 'weapon'); return { taken: rl && !rl.root.visible }`)
check('longshot: the mid rocket launcher can be picked up', pk.taken, pk)
const pr = await ev(`await put(0, 3.2, -10, 1, 0); await walk(400); await wait(300)
  const mg = G.arsenal.pickups.list.filter((p) => !p.off && p.weapon === 'mg' && p.kind === 'weapon').map((p) => [L(p.pos), p.root.visible]); return mg`)
check('longshot: the ridge MG (on the bridge) can be picked up', pr.some(([p, vis]) => Math.abs(p[1] - 3.2) < 0.05 && !vis), pr)
check('longshot: two horses at each spawn', r.horses === base.horses + 4, { base: base.horses, now: r.horses })

// ---------- screenshots ----------
await ev(`await put(0, 0, 0, 1, 0); G.arsenal.health.reset?.(); await wait(300)`)
const shots = [
  await render('top', { ortho: 132 / (1280 / 800) }),
  await render('tower-b', { from: [-49.2, 5.6, 0], at: [48, 5, 0], fov: 50 }),
  await render('tower-a', { from: [49.2, 5.6, 0], at: [-48, 5, 0], fov: 50 }),
  await render('mid', { from: [-11, 2.4, 4.2], at: [0, 1.2, -1.2] }),
  await render('low-flank', { from: [-26, 1.5, 8.6], at: [0, 1, 8.6], fov: 60 }),
  await render('high-ridge', { from: [-34, 4.9, -8.9], at: [0, 3.6, -8.4], fov: 60 }),
  await render('overview', { from: [-66, 22, 26], at: [-8, 0, 0], fov: 55 }),
]
results.shots = shots
check('longshot: screenshots', shots.length === 7, shots.map((s) => [s.file, s.calls]))

// ---------- back to the playground ----------
await ev(`await G.maps.switchMap('playground')`)
const after = await ev(`await wait(600); return { horses: G.tps.stable.horses.length, pickups: G.arsenal.pickups.list.length, parked: G.arsenal.pickups.list.filter((p) => p.off).length,
  map: G.maps.currentMap(), items: G.interactions.items.length, visible: G.scene.children.filter((o) => o.visible).length, mapGroups: G.scene.children.filter((o) => o.name.startsWith('map-')).length }`)
check('back on the playground as before', after.map === 'playground' && after.horses === base.horses && after.pickups === base.pickups && after.parked === 0 && after.items === base.items && after.visible === base.visible && after.mapGroups === 0, { base, after })

// the format caps maps at 50 m (MAP_MAX_SIZE): Longshot is 120 × 24 on purpose, so that one warning is expected
const other = mapWarnings.filter((w) => !/^Map longshot:.*size must be within 50×50/.test(w) || /outside|legend|needs|tiles/.test(w))
check('longshot: validateMap finds nothing but the known size cap', other.length === 0, mapWarnings)
check('no page errors', errors.length === 0, errors.slice(0, 5))
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2))
console.log(fails ? `\n${fails} FAILED` : '\nall ok', '→', OUT)
await browser.close()
process.exit(fails ? 1 : 0)
