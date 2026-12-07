// QA for Sommardal (src/maps/data/sommardal.ts): the large terrain map (format v2 `terrain`,
// `extent: 'large'`). Loads it, spawns on the ground, walks over the hills, climbs a sniper
// hill and its hunting stand, the village tower's ladder, the sightline from the stand over the
// valley, crosses the bridge, wades the ford and swims the river, drives a jeep and a quad,
// bots on the map, fps against Longshot in the same browser, and back to the playground.
// Screenshots: overview from the air, a top-down plan, the village at eye level, the view from
// a sniper stand, the jeep on the road.
//
//   npm run dev && node scripts/sommardal-qa.mjs   → qa/sommardal/*.png (not committed)
//   env: SCENE_URL (default http://localhost:5173/?test=1), OUT, PLAYWRIGHT_CORE, CHROME, FPS_SECONDS (5)
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:5173/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/sommardal')
const FPS_SECONDS = Number(process.env.FPS_SECONDS ?? 5)
// the hill view sees the whole valley: with the sniper pickups and the four vehicle ramps it is ~150
const DRAW_BUDGET = 165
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
  const frames = async (n) => { for (let i = 0; i < n; i++) await frame() }
  const D = G.maps.currentMap() === 'playground' ? null : await G.maps.debug()
  const A = D ? D.anchor : new T.Vector3(0, 0, -62)
  const W = (x, y, z) => new T.Vector3(x + A.x, y + A.y, z + A.z)
  const L = (p) => [+(p.x - A.x).toFixed(2), +(p.y - A.y).toFixed(2), +(p.z - A.z).toFixed(2)]
  const ground = (x, z) => D.map.terrain.at(x, z)
  const face = (dx, dz) => { G.cam.yaw = Math.atan2(-dx, -dz); G.player.facingYaw = G.cam.yaw + Math.PI }
  const put = async (x, y, z, dx = 0, dz = -1) => {
    for (const k in G.keys) G.keys[k] = false
    G.player.position.copy(W(x, y ?? ground(x, z), z)); G.player.velocity.set(0, 0, 0)
    face(dx, dz); G.cam.pitch = 0.25; G.cam.distance = G.cam.currentDistance = 5
    G.tps.motion.stamina = 1; G.tps.motion.exhausted = false
    await frames(4)
  }
  /** hold W (camera-forward) for up to \`seconds\` of game time (≤ 0.1 s a frame), or until fn() */
  const walk = async (seconds, fn = () => false, key = 'KeyW') => {
    G.keys[key] = true; let t = 0, last = performance.now()
    while (!fn() && t < seconds) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now }
    G.keys[key] = false; await frames(3); return fn()
  }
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
      camera = new T.OrthographicCamera(-h * aspect, h * aspect, h, -h, 0.1, 600)
      camera.position.set(A.x, 200, A.z)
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
const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`), timeout: 60000 }).catch(() => console.log(`     (screenshot ${name} timed out)`))

/** Frames drawn in `seconds` of wall time where the player stands (the game's own loop), plus the draw calls */
const fps = (label) => ev(`await frames(20); const t0 = performance.now(); let n = 0, worst = 0, last = t0
  while (performance.now() - t0 < ${FPS_SECONDS * 1000}) { await frame(); const now = performance.now(); worst = Math.max(worst, now - last); last = now; n++ }
  const s = (performance.now() - t0) / 1000
  return { label: '${label}', fps: +(n / s).toFixed(1), worstMs: Math.round(worst), calls: G.renderer.info.render.calls, triangles: G.renderer.info.render.triangles }`)

const base = await ev(`await wait(500); return { horses: G.tps.stable.horses.length, pickups: G.arsenal.pickups.list.length, map: G.maps.currentMap(),
  items: G.interactions.items.length, visible: G.scene.children.filter((o) => o.visible).length, sky: G.scene.children.find((o) => o.geometry?.type === 'SphereGeometry' && o.geometry.parameters.radius === 400)?.position.toArray() }`)

// ---------- fps on Longshot first, same browser and window (the reference) ----------
await ev(`await G.maps.switchMap('longshot'); await wait(800)`)
await ev(`const s = D.map.spawns.find((s) => s.team === 'a'); const l = L(s.p); await put(l[0], l[1], l[2], -1, 0); G.cam.pitch = 0.15`)
results.fpsLongshot = await fps('longshot spawn A, looking down the map')

// ---------- load ----------
const t0 = Date.now()
await ev(`await G.maps.switchMap('sommardal')`)
const loadMs = Date.now() - t0
const r = await ev(`await wait(600); return { map: G.maps.currentMap(), stats: D.map?.stats, pos: L(G.player.position), large: D.map.large,
  anchor: [A.x, A.y, A.z], size: D.map.def.size, ground: ground(L(G.player.position)[0], L(G.player.position)[2]),
  spawns: D.map.spawns.map((s) => [s.team, ...L(s.p)]), pickupsActive: G.arsenal.pickups.list.filter((p) => !p.off).length, pickupsMap: D.map.pickups.length,
  vehicles: G.tps.stable.horses.filter((h) => h.horse.ride).map((h) => h.horse.ride.kind), horses: G.tps.stable.horses.filter((h) => !h.horse.ride).length,
  bounds: [D.map.bounds.min.x, D.map.bounds.min.z, D.map.bounds.max.x, D.map.bounds.max.z],
  sky: G.scene.children.find((o) => o.geometry?.type === 'SphereGeometry' && o.geometry.parameters.radius === 400)?.position.toArray(),
  meshes: D.map.group.children.length, terrainChunks: D.map.group.children.filter((o) => o.name === 'map-terrain').length }`)
check('sommardal: loads', r.map === 'sommardal', { loadMs, stats: r.stats, meshes: r.meshes, chunks: r.terrainChunks })
check('sommardal: a large map (200 × 200 m, at its own spot outside the playground circle)', r.large && r.size[0] === 200 && r.size[1] === 200 && Math.hypot(r.bounds[2], r.bounds[3]) > 95 + 20 && r.anchor[2] === -240, { anchor: r.anchor, bounds: r.bounds })
check('sommardal: clearly bigger than Longshot (120 × 24 m)', r.size[0] * r.size[1] > 120 * 24 * 10, { area: r.size[0] * r.size[1], longshot: 120 * 24 })
check('sommardal: spawned on a team A spawn, standing on the ground', r.spawns.some((s) => s[0] === 'a' && Math.hypot(s[1] - r.pos[0], s[3] - r.pos[2]) < 0.6) && Math.abs(r.pos[1] - r.ground) < 0.05, { pos: r.pos, ground: r.ground })
check('sommardal: both teams have spawns (6 + 6), on their own side', r.spawns.filter((s) => s[0] === 'a' && s[3] > 80).length === 6 && r.spawns.filter((s) => s[0] === 'b' && s[3] < -80).length === 6)
check('sommardal: pickups placed', r.pickupsActive >= r.pickupsMap && r.pickupsMap >= 8, { active: r.pickupsActive, map: r.pickupsMap })
check('sommardal: 4 jeeps, 2 quads and 2 horses stand on the map', r.vehicles.filter((k) => k === 'jeep').length === 4 && r.vehicles.filter((k) => k === 'quad').length === 2 && r.horses === 2 + base.horses, { vehicles: r.vehicles, horses: r.horses })
check('sommardal: the sky dome goes with the map', r.sky && Math.abs(r.sky[2] - r.anchor[2]) < 1, r.sky)
check('sommardal: no map warnings (validateMap)', mapWarnings.length === 0, mapWarnings)
await shot('spawn-a')

// ---------- walking on the terrain ----------
const w1 = await ev(`await put(0, undefined, 76, 0, -1); const p0 = L(G.player.position)
  let off = 0, airborne = 0, n = 0
  G.keys.KeyW = true; let t = 0, last = performance.now()
  while (t < 3) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now
    const l = L(G.player.position); off = Math.max(off, Math.abs(l[1] - ground(l[0], l[2]))); n++; if (!G.player.isGrounded) airborne++ }
  G.keys.KeyW = false; await frames(3)
  const p1 = L(G.player.position); return { p0, p1, moved: +Math.hypot(p1[0] - p0[0], p1[2] - p0[2]).toFixed(1), maxOff: +off.toFixed(3), airborne, n }`)
check('terrain: walking north from base A follows the ground (feet on it, not floating)', w1.moved > 8 && w1.maxOff < 0.12, w1)
check('terrain: down and up the rolling ground he stays grounded (no hopping)', w1.airborne <= Math.max(2, w1.n * 0.1), w1)

// the crosshair meets the hills (aim ray against the terrain)
const aim = await ev(`await put(40, undefined, 76, 1, -1); G.cam.pitch = -0.05; await frames(6)
  const a = L(G.tps.motion.aimPoint); return { aim: a, ground: +ground(a[0], a[2]).toFixed(2), dist: +G.tps.motion.aimPoint.distanceTo(G.camera.position).toFixed(1) }`)
check('terrain: the crosshair lands on the hillside (aim ray hits the ground, not y = 0)', Math.abs(aim.aim[1] - aim.ground) < 0.6 && aim.dist < 120, aim)

// ---------- the sniper hill (Kullen): walk up from the valley, climb the stand ----------
const up = await ev(`await put(36, undefined, 36, 1, 0.8); const y0 = L(G.player.position)[1]
  const ok = await walk(16, () => L(G.player.position)[1] > 13)
  const p = L(G.player.position); return { ok, y0, at: p, zone: D.state.zone }`)
check('Kullen: walking up from the valley reaches the hilltop (> 13 m)', up.ok, up)
const stand = await ev(`const s = D.map.def.pieces.find((p) => p.id === 'stand-kullen'); const ld = D.map.def.pieces.find((p) => p.id === 'stand-ladder-kullen')
  await put(ld.at[0], undefined, ld.at[1] + 0.9, 0, -1); const y0 = L(G.player.position)[1]
  const top = ground(s.at[0], s.at[1]) + 4
  const ok = await walk(8, () => L(G.player.position)[1] > top - 0.1)
  await walk(1.2, () => false); await frames(10)
  const p = L(G.player.position); return { ok, y0: +y0.toFixed(2), top: +top.toFixed(2), at: p, onDeck: Math.abs(p[1] - top) < 0.2 && Math.abs(p[0] - s.at[0]) < 1.4 && Math.abs(p[2] - s.at[1]) < 1.4 }`)
check('Kullen: the hunting stand’s ladder takes you up onto its deck (4 m over the hilltop)', stand.ok && stand.onDeck, stand)
// sightline from the stand over the valley to the village green and the tower (the shot's own raycast: map meshes, terrain)
const sight = await ev(`const s = D.map.def.pieces.find((p) => p.id === 'stand-kullen'); const eye = W(s.at[0], ground(s.at[0], s.at[1]) + 4 + 1.6, s.at[1] - 1.0)
  const ray = new T.Raycaster(); const out = {}
  for (const [name, x, z, h] of [['village green', -9, 8, 1.2], ['tower deck', 8, 9, 8.2], ['bridge', 0, -18, 2.4], ['spawn B', 0, -88, 1.4]]) {
    const to = W(x, ground(x, z) + h, z); if (name === 'tower deck') to.y = A.y + ground(8, 9) + 8.2
    const d = to.clone().sub(eye); const len = d.length(); ray.set(eye, d.normalize()); ray.far = len
    const hit = ray.intersectObjects(D.map.hitMeshes, false)[0]
    out[name] = { dist: +len.toFixed(1), clear: !hit || hit.distance > len - 1.5, hit: hit ? hit.object.name : null }
  }
  return out`)
check('Kullen: from the stand you see the village green, the tower and the bridge (clear lines, within the railgun’s 120 m)', ['village green', 'tower deck', 'bridge'].every((k) => sight[k].clear && sight[k].dist < 120), sight)
check('Kullen: team B\u2019s spawn is out of the railgun\u2019s reach from A\u2019s sniper stand (> 120 m)', sight['spawn B'].dist > 120, sight['spawn B'])
results.standView = await render('view-from-kullen-stand', { from: [61, 16.55 + 5.6, 57], at: [-9, 1, 8], fov: 50 })
// the same from the game's own camera, in first-person height on the deck
await ev(`G.cam.pitch = 0.05; face(-1, -0.75); await frames(20)`)
await shot('sniper-kullen-ingame')

// the village tower (Tornet): ladder up to the 7 m deck
const tower = await ev(`await put(8, undefined, 11.6, 0, -1); const top = ground(8, 9) + 7
  const ok = await walk(8, () => L(G.player.position)[1] > top - 0.1); await walk(1, () => false); await frames(8)
  const p = L(G.player.position); return { ok, top: +top.toFixed(2), at: p, onDeck: Math.abs(p[1] - top) < 0.2 }`)
check('Tornet: the village tower’s ladder reaches its 7 m deck', tower.ok && tower.onDeck, tower)

// ---------- the bridge, the ford, the deep river ----------
const bridge = await ev(`await put(0, undefined, -6, 0, -1); let maxY = -9, wet = false
  G.keys.KeyW = true; let t = 0, last = performance.now()
  while (t < 8 && L(G.player.position)[2] > -42) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now
    const l = L(G.player.position); if (Math.abs(l[2] + 24) < 4) maxY = Math.max(maxY, l[1]); if (D.state.inWater) wet = true }
  G.keys.KeyW = false; await frames(3); return { at: L(G.player.position), midY: +maxY.toFixed(2), wet }`)
check('Bron: walking north over the road bridge crosses the river dry, on its deck (1.3 m)', bridge.at[2] < -38 && Math.abs(bridge.midY - 1.3) < 0.15 && !bridge.wet, bridge)
const ford = await ev(`await put(-64, undefined, -20, 0, -1); let wet = false, swim = false
  G.keys.KeyW = true; let t = 0, last = performance.now()
  while (t < 10 && L(G.player.position)[2] > -46) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now
    if (D.state.inWater) wet = true; if (D.state.swimming) swim = true }
  G.keys.KeyW = false; await frames(3); return { at: L(G.player.position), wet, swim }`)
check('Vadet: the ford is waded (in the water, not swimming) and crossed', ford.wet && !ford.swim && ford.at[2] < -44, ford)
const deep = await ev(`await put(30, undefined, -37, 0, 1); await frames(30); return { inWater: D.state.inWater, swimming: D.state.swimming, at: L(G.player.position) }`)
check('Ån: in the deep river you swim', deep.inWater && deep.swimming, deep)

// ---------- vehicles: get in (G), drive, get out ----------
/** Get in the vehicle of that kind on that side (G), drive along the waypoints (map-local) for `secs` of game time */
const drive = async (kind, side, route, secs) => ev(`
  const v = G.tps.stable.horses.find((h) => h.horse.ride && h.horse.ride.kind === '${kind}' && L(h.home)[2] * ${side} > 0)
  const home = L(v.home); await put(home[0] + 2.2, undefined, home[2], -1, 0); await frames(10)
  const near = G.interactions.nearestItem && G.interactions.nearestItem.config.name
  G.handleInteraction(); await frames(4)
  const mounted = G.tps.mount.mounted && G.tps.mount.horse === v.horse
  const route = ${JSON.stringify(route)}; let wp = 0
  const p0 = L(G.player.position)
  let maxSpeed = 0, off = 0, path = 0, prev = p0
  G.keys.KeyW = true; let t = 0, last = performance.now()
  while (t < ${secs}) {
    const l = L(G.player.position)
    if (wp < route.length - 1 && Math.hypot(route[wp][0] - l[0], route[wp][1] - l[2]) < 7) wp++
    face(route[wp][0] - l[0], route[wp][1] - l[2])
    await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now
    const q = L(G.player.position); path += Math.hypot(q[0] - prev[0], q[2] - prev[2]); prev = q
    maxSpeed = Math.max(maxSpeed, Math.hypot(G.player.velocity.x, G.player.velocity.z)); off = Math.max(off, Math.abs(q[1] - ground(q[0], q[2]))) }
  G.keys.KeyW = false
  const p1 = L(G.player.position); const vehAt = L(v.horse.root.position)
  return { near, mounted, p0, p1, moved: +path.toFixed(1), maxSpeed: +maxSpeed.toFixed(1), maxOff: +off.toFixed(2), vehAt, waypoint: wp }`)
const jeep = await drive('jeep', 1, [[0, 80], [2, 50], [4, 22]], 5)
check('jeep: G gets you in ("Jeep" is the nearest thing)', jeep.near === 'Jeep' && jeep.mounted, jeep)
check('jeep: drives up the road (> 40 m in 5 s, faster than running) on the ground, the jeep with you', jeep.moved > 40 && jeep.maxSpeed > 12 && jeep.maxOff < 0.15 && Math.hypot(jeep.vehAt[0] - jeep.p1[0], jeep.vehAt[2] - jeep.p1[2]) < 0.5, jeep)
await ev(`face(0, -1); G.cam.pitch = 0.18; G.cam.distance = G.cam.currentDistance = 7; await frames(20)`)
await shot('jeep-driving')
const out = await ev(`const v = G.tps.stable.ridden; G.handleInteraction(); await frames(10)
  return { mounted: G.tps.mount.mounted, apart: +G.player.position.distanceTo(v.horse.root.position).toFixed(2), stays: L(v.horse.root.position) }`)
check('jeep: G again gets you out beside it; it stays where you left it', !out.mounted && out.apart > 1 && out.apart < 3, out)
const quad = await drive('quad', -1, [[-10, -84], [-36, -70], [-56, -56]], 4)
check('quad: get in and drive (> 30 m in 4 s)', quad.mounted && quad.moved > 30 && quad.maxOff < 0.15, quad)
await ev(`G.handleInteraction(); await frames(6)`)

// ---------- bots on the map: navigation over the terrain ----------
const bots = await ev(`const B = await G.bots(); B.command('clear'); B.debug.peaceful = true; B.command('4'); const t0 = performance.now(); B.simulate(0)
  const navMs = Math.round(performance.now() - t0); const nav = B.navGraph
  const box = D.map.bounds; const s0 = { ...B.stats }
  const track = B.simulate(40, 1 / 30, 0.5)
  let outside = 0, under = 0, travelled = []
  for (const tr of track) { let tot = 0; for (let k = 1; k < tr.length; k++) tot += Math.hypot(tr[k][0] - tr[k - 1][0], tr[k][2] - tr[k - 1][2])
    travelled.push(Math.round(tot)); for (const [x, y, z] of tr) { if (x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z) outside++; if (y - A.y < ground(x - A.x, z - A.z) - 0.3) under++ } }
  // a long path: base A → Utsikten (over the river)
  const a = nav.nearest(W(0, ground(0, 86), 86)), b = nav.nearest(W(-62, ground(-62, -60), -60)); const path = nav.path(a, b)
  const s1 = B.stats; B.command('clear')
  return { navMs, nav: nav.stats, travelled, outside, under, unsticks: s1.unsticks - s0.unsticks, longPath: path ? path.length : 0 }`)
check('bots: the navigation graph covers the valley', bots.nav.good > 15000, { navMs: bots.navMs, nav: bots.nav })
check('bots: a path from base A over the river to Utsikten', bots.longPath > 100, { longPath: bots.longPath })
check('bots: 4 bots walk the map for 40 s, on the ground, inside it, never rescued', bots.outside === 0 && bots.under === 0 && bots.unsticks === 0 && bots.travelled.every((d) => d > 40), bots)

// ---------- fps on Sommardal (same window as Longshot above) ----------
await ev(`const s = D.map.spawns.find((s) => s.team === 'a'); const l = L(s.p); await put(l[0], undefined, l[2], 0, -1); G.cam.pitch = 0.15`)
results.fpsSpawn = await fps('sommardal spawn A, looking north over the valley')
await ev(`await put(-2, undefined, 30, 0, -1); G.cam.pitch = 0.12`)
results.fpsVillage = await fps('sommardal village, looking north')
await ev(`await put(61, 16.6, 57, -1, -0.75); G.cam.pitch = 0.1`)
results.fpsHill = await fps('sommardal Kullen, over the whole valley')
console.log('fps:', JSON.stringify([results.fpsLongshot, results.fpsSpawn, results.fpsVillage, results.fpsHill]))
check(`draw calls in play under the budget (${DRAW_BUDGET})`, [results.fpsSpawn, results.fpsVillage, results.fpsHill].every((f) => f.calls < DRAW_BUDGET), [results.fpsSpawn.calls, results.fpsVillage.calls, results.fpsHill.calls])
check('fps: Sommardal is not far below Longshot (≥ 60 % of its fps in the same browser)', [results.fpsSpawn, results.fpsVillage, results.fpsHill].every((f) => f.fps >= results.fpsLongshot.fps * 0.6), { longshot: results.fpsLongshot.fps, sommardal: [results.fpsSpawn.fps, results.fpsVillage.fps, results.fpsHill.fps] })

// ---------- screenshots ----------
results.views = [
  await render('overview-air', { from: [70, 95, 150], at: [-5, 0, -10], fov: 55 }),
  await render('overview-air-north', { from: [-60, 80, -150], at: [10, 0, 10], fov: 55 }),
  await render('plan-top', { ortho: 215 }),
  await render('village-eye', { from: [-2, 2.6, 34], at: [-2, 2.2, -10], fov: 60 }),
  await render('village-green', { from: [-24, 2.4, 14], at: [6, 2, 2], fov: 60 }),
  await render('river-bridge', { from: [-22, 5, -6], at: [4, 0, -28], fov: 60 }),
  await render('station-rail', { from: [-36, 4, 52], at: [10, 1, 26], fov: 60 }),
  await render('from-tower', { from: [8, 8.6, 8], at: [-40, 0, -40], fov: 60 }),
]
console.log('views:', JSON.stringify(results.views))
await ev(`await put(-2, undefined, 30, 0, -1); G.cam.pitch = 0.08; await frames(20)`)
await shot('village-ingame')

// ---------- back to the playground ----------
await ev(`await G.maps.switchMap('playground'); await wait(500)`)
const back = await ev(`return { map: G.maps.currentMap(), horses: G.tps.stable.horses.length, pickups: G.arsenal.pickups.list.length,
  items: G.interactions.items.length, visible: G.scene.children.filter((o) => o.visible).length, pos: G.player.position.toArray(),
  sky: G.scene.children.find((o) => o.geometry?.type === 'SphereGeometry' && o.geometry.parameters.radius === 400)?.position.toArray(), anchor: (await G.maps.debug()).anchor.toArray() }`)
check('back on the playground: horses, pickups, items, scene, sky and anchor as before', back.map === 'playground' && back.horses === base.horses && back.pickups === base.pickups
  && back.items === base.items && back.visible === base.visible && JSON.stringify(back.sky) === JSON.stringify(base.sky) && back.anchor[2] === -62, { back, base })
check('no page errors', errors.length === 0, errors)

// ---------- the editor: Sommardal in the built-in list, it builds in the 3D preview ----------
{
  const ed = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const edErrors = []
  ed.on('pageerror', (e) => edErrors.push(e.message))
  await ed.goto(URL_.replace(/\/?\?.*$/, '') + '/editor.html')
  await ed.evaluate(() => localStorage.clear())
  await ed.reload()
  await ed.waitForFunction(() => window.__editor && window.__editor.doc.def.pieces.length > 0, null, { timeout: 60000 })
  const listed = await ed.evaluate(() => [...document.querySelectorAll('#map-select option')].map((o) => o.value))
  await ed.selectOption('#map-select', 'sommardal')
  await ed.waitForFunction(() => window.__editor.doc.def.id === 'sommardal', null, { timeout: 60000 })
  await ed.keyboard.press('2') // split view: grid + 3D preview
  await ed.evaluate(() => new Promise((r) => setTimeout(r, 2500)))
  const e = await ed.evaluate(() => ({ pieces: window.__editor.doc.def.pieces.length, size: window.__editor.doc.def.size,
    errors: window.__editor.issues().filter((i) => i.level === 'error').map((i) => i.msg) }))
  check('editor: Sommardal is in the built-in list, loads (200 × 200) with no errors', listed.includes('sommardal') && e.pieces > 300 && e.size[0] === 200 && e.errors.length === 0, { ...e, errors: e.errors.slice(0, 5) })
  await ed.screenshot({ path: path.join(OUT, 'editor-split.png') })
  check('editor: no page errors', edErrors.length === 0, edErrors)
  await ed.close()
}

await browser.close()
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2))
console.log(fails ? `\n${fails} check(s) failed` : `\nall ok → ${OUT}`)
process.exit(fails ? 1 : 0)
