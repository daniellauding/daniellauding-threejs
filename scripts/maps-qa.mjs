// QA for the map kit (src/maps, MAPS.md): load each map, spawn, walk, walls, stairs,
// ramp, ladder, jump pad, water (slows; deep water floats and lets you out), traps
// (kill → respawn at a map spawn), pickups, horses, draw calls, then back to the
// playground exactly as it was. Screenshots: 4 angles + top-down per map.
//
//   npm run dev && node scripts/maps-qa.mjs   → qa/maps/*.png (not committed)
//   env: SCENE_URL (default http://localhost:5173/?test=1), OUT, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:5173/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/maps')
const DRAW_BUDGET = 150
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
// src/maps/build.ts warns "Map <id>: [problems]" when a map fails validateMap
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
  // map-local metres → world; walk direction → camera yaw (W walks that way)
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

/** Render from a camera of our own and save it (the game loop does not move it) */
async function render(name, cam) {
  const data = await page.evaluate((c) => {
    const G = window.__game, T = G.THREE
    let camera
    if (c.ortho) {
      const h = c.ortho / 2, aspect = innerWidth / innerHeight
      camera = new T.OrthographicCamera(-h * aspect, h * aspect, h, -h, 0.1, 400)
      camera.position.set(c.at[0], 120, c.at[2])
      camera.up.set(0, 0, -1)
      camera.lookAt(c.at[0], 0, c.at[2])
    } else {
      camera = new T.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 1000)
      camera.position.set(...c.from)
      camera.lookAt(...c.at)
    }
    camera.updateMatrixWorld()
    // straight down from far up: no fog, so the plan reads
    const fog = G.scene.fog
    if (c.ortho) G.scene.fog = null
    G.renderer.render(G.scene, camera)
    G.scene.fog = fog
    const info = { calls: G.renderer.info.render.calls, triangles: G.renderer.info.render.triangles }
    return { url: G.renderer.domElement.toDataURL('image/png'), info }
  }, cam)
  const f = path.join(OUT, `${name}.png`)
  fs.writeFileSync(f, Buffer.from(data.url.split(',')[1], 'base64'))
  return { file: f, ...data.info }
}

// ---------- playground baseline ----------
const base = await ev(`await wait(500); return {
  calls: G.renderer.info.render.calls, collidables: 0, pickups: G.arsenal.pickups.list.length,
  horses: G.tps.stable.horses.length, map: G.maps.currentMap(), items: G.interactions.items.length,
  visible: G.scene.children.filter((o) => o.visible).length }`)
check('starts on the playground', base.map === 'playground', base)

// ---------- each map ----------
async function loadMap(id, via) {
  if (via === 'chat') {
    await page.keyboard.press('Enter')
    await page.keyboard.type(`/map ${id}`)
    await page.keyboard.press('Enter')
    await page.waitForFunction((m) => window.__game.maps.currentMap() === m, id, { timeout: 30000 })
  } else {
    await ev(`await G.maps.switchMap('${id}')`)
  }
  return ev(`await wait(600); return { map: G.maps.currentMap(), name: D.map?.def.name, stats: D.map?.stats, pos: L(G.player.position),
    spawns: D.map.spawns.map((s) => L(s.p)), pickupsActive: G.arsenal.pickups.list.filter((p) => !p.off).length,
    pickupsMap: D.map.pickups.length, pickupsInside: G.arsenal.pickups.list.filter((p) => !p.off).every((p) => D.map.bounds.containsPoint(p.pos)),
    horses: G.tps.stable.horses.length }`)
}

async function views(id, size) {
  const A = await ev(`return [A.x, A.y, A.z]`)
  const h = size / 2
  const at = [A[0], 1, A[2]]
  const shots = []
  for (const [label, sx, sz] of [['ne', 1, -1], ['se', 1, 1], ['sw', -1, 1], ['nw', -1, -1]]) {
    shots.push(await render(`${id}-angle-${label}`, { from: [A[0] + sx * h * 1.05, size * 0.42, A[2] + sz * h * 1.05], at }))
  }
  shots.push(await render(`${id}-top`, { ortho: size * 1.08, at: [A[0], 0, A[2]] }))
  return shots
}

// ===== Arena 1 =====
{
  const r = await loadMap('arena1', 'chat')
  check('arena1: /map arena1 in chat loads it', r.map === 'arena1', { name: r.name, stats: r.stats })
  check('arena1: spawned on a team spawn', r.spawns.some((s) => Math.hypot(s[0] - r.pos[0], s[2] - r.pos[2]) < 0.6), { pos: r.pos })
  check('arena1: pickups placed, inside, playground ones parked', r.pickupsActive === r.pickupsMap && r.pickupsInside, r)
  await page.screenshot({ path: path.join(OUT, 'arena1-spawn.png') })

  // draw calls: from the spawn and looking across mid from the deck
  const dc = await ev(`await wait(300); const a = G.renderer.info.render.calls;
    await put(0, 3.1, 1.5, 0, -1); G.cam.pitch = 0.15; await wait(500); const b = G.renderer.info.render.calls;
    await put(-12, 0, 0, 1, 0); await wait(500); const c = G.renderer.info.render.calls; return { spawn: a, deck: b, westLane: c, tris: G.renderer.info.render.triangles }`)
  results.arena1 = dc
  check(`arena1: draw calls < ${DRAW_BUDGET} (game view)`, Math.max(dc.spawn, dc.deck, dc.westLane) < DRAW_BUDGET, dc)

  // walk
  const w = await ev(`await put(-6, 0, 10, 0, -1); const p0 = G.player.position.clone(); await walk(900); return { moved: +G.player.position.distanceTo(p0).toFixed(2) }`)
  check('arena1: walks', w.moved > 2, w)

  // wall: B front wall at z = -12 (plain segment at x = -3), walking north into it
  const wall = await ev(`await put(-3, 0, -9.5, 0, -1); await walk(1600); return { pos: L(G.player.position) }`)
  check('arena1: the base wall stops him (no walking through)', wall.pos[2] > -12 + 0.2 + 0.3, wall)
  // window: shots hit the wall but there is a hole at window height (raycast through it)
  const win = await ev(`const r = new T.Raycaster(W(-5, 1.5, -8), new T.Vector3(0, 0, -1), 0, 20); const solid = new T.Raycaster(W(-3, 1.5, -8), new T.Vector3(0, 0, -1), 0, 20)
    const list = []; G.weapon.collectHitList(list)
    const a = r.intersectObjects(list, true)[0], b = solid.intersectObjects(list, true)[0]
    return { windowHit: a ? L(a.point) : null, wallHit: b ? L(b.point) : null }`)
  check('arena1: shots hit walls, pass through windows', win.wallHit && Math.abs(win.wallHit[2] + 11.8) < 0.1 && (!win.windowHit || win.windowHit[2] < -12.3), win)

  // stairs up to the catwalk (east, B end: bottom at z = -11, top 2.4 at z = -6)
  const st = await ev(`await put(15.5, 0, -11.3, 0, 1); await walk(1800); await wait(300); return { pos: L(G.player.position), grounded: G.player.isGrounded }`)
  check('arena1: climbs the stairs onto the catwalk', Math.abs(st.pos[1] - 2.4) < 0.05 && st.pos[2] > -6.5, st)
  await page.screenshot({ path: path.join(OUT, 'arena1-catwalk.png') })

  // ramp up to the deck (west ramp: bottom x = -11, top x = -5 at 3.1)
  const rp = await ev(`await put(-12.2, 0, 0, 1, 0); G.keys.KeyW = true; await until(() => G.player.position.x - A.x > -4.6, 5000); G.keys.KeyW = false; await wait(300); return { pos: L(G.player.position) }`)
  check('arena1: walks up the ramp onto the deck', Math.abs(rp.pos[1] - 3.1) < 0.12 && rp.pos[0] > -5, rp)
  await page.screenshot({ path: path.join(OUT, 'arena1-deck.png') })

  // ladder up the B ledge (south face z = -16, top 2.4)
  const ld = await ev(`await put(-11, 0, -15.3, 0, -1); G.keys.KeyW = true; const on = await until(() => D.state.onLadder, 1500); await until(() => G.player.position.y - A.y > 2.3 && G.player.isGrounded && !D.state.onLadder, 5000); G.keys.KeyW = false; await wait(400); return { onLadder: on, pos: L(G.player.position) }`)
  check('arena1: climbs the ladder onto the ledge', ld.onLadder && Math.abs(ld.pos[1] - 2.4) < 0.1 && ld.pos[2] < -16, ld)

  // jump pad B → the deck
  const jp = await ev(`const n0 = D.state.padLaunches; await put(5, 0, -11.3, 0, 1); G.keys.KeyW = true; await until(() => D.state.padLaunches > n0, 2500); G.keys.KeyW = false
    const launched = D.state.padLaunches > n0; await wait(300); const air = L(G.player.position)
    await until(() => G.player.isGrounded, 4000); await wait(300); return { launched, air, landed: L(G.player.position) }`)
  check('arena1: jump pad launches him onto the deck', jp.launched && jp.air[1] > 1 && Math.abs(jp.landed[1] - 3.1) < 0.12 && Math.abs(jp.landed[2]) < 4.2 && Math.abs(jp.landed[0]) < 5.2, jp)

  // water in the tunnel: slower than dry ground, and he walks out the other end
  const wt = await ev(`await put(0, 0, 3, 0, 1); await wait(200); G.keys.KeyW = true; await wait(200); const a = G.player.position.clone(); await wait(800); const wet = G.player.position.distanceTo(a); const inWater = D.state.inWater
    G.keys.KeyW = false; await put(-4, 0, 16.5, 1, 0); G.keys.KeyW = true; await wait(200); const b = G.player.position.clone(); await wait(800); const dry = G.player.position.distanceTo(b); G.keys.KeyW = false
    await put(0, 0, -6, 0, 1); G.keys.KeyW = true; const out = await until(() => G.player.position.z - A.z > 8.6, 9000); G.keys.KeyW = false
    return { inWater, wet: +wet.toFixed(2), dry: +dry.toFixed(2), out, pos: L(G.player.position) }`)
  check('arena1: water slows him', wt.inWater && wt.wet < wt.dry * 0.75, wt)
  check('arena1: water does not trap him (walks out of the tunnel)', wt.out, wt)
  await ev(`await put(0, 0, -5.5, 0, 1); G.cam.distance = G.cam.currentDistance = 3.5; G.cam.pitch = 0.1; await wait(400)`)
  await page.screenshot({ path: path.join(OUT, 'arena1-tunnel.png') })

  // spikes kill, he respawns on a spawn with full health
  const tr = await ev(`await put(3.7, 0, -2.3, 0, 1); const died = await until(() => G.arsenal.health.dead, 2000)
    const back = await until(() => !G.arsenal.health.dead, 5000); await wait(300)
    const p = G.player.position; const at = D.map.spawns.some((s) => Math.hypot(s.p.x - p.x, s.p.z - p.z) < 0.6)
    return { died, back, hp: G.arsenal.health.hp, atSpawn: at, pos: L(p) }`)
  check('arena1: spikes kill, respawn at a map spawn', tr.died && tr.back && tr.hp === 100 && tr.atSpawn, tr)

  // fire vents burn while on
  const fire = await ev(`const t = D.map.traps.find((t) => t.kind === 'fire'); await until(() => t.on, 6000); const hp0 = G.arsenal.health.hp
    await put(15.5, 0, 0, 0, 1); await wait(350); const hp1 = G.arsenal.health.hp; await put(10, 0, 8, 0, 1); return { hp0, hp1 }`)
  check('arena1: fire vents hurt while burning', fire.hp1 < fire.hp0, fire)
  await ev(`G.arsenal.health.reset?.(); await wait(200)`)

  // pickups: walking over the deck's rocket launcher gives it
  const pk = await ev(`const before = G.arsenal.pickups.list.filter((p) => !p.off && p.root.visible).length; await put(0, 3.1, 1.2, 0, -1); await walk(500); await wait(300)
    const rl = G.arsenal.pickups.list.find((p) => !p.off && p.weapon === 'rl' && p.kind === 'weapon')
    return { before, taken: rl && !rl.root.visible }`)
  check('arena1: the deck rocket launcher can be picked up (on a raised floor)', pk.taken, pk)

  results.arena1views = await views('arena1', 40)
  check('arena1: screenshots (4 angles + top)', results.arena1views.length === 5, results.arena1views.map((v) => path.basename(v.file)))
}

// ===== Outpost =====
{
  const r = await loadMap('outpost', 'api')
  check('outpost: loads', r.map === 'outpost', { name: r.name, stats: r.stats })
  check('outpost: one horse placed (playground two + one)', r.horses === base.horses + 1, r)
  check('outpost: pickups placed, inside the map', r.pickupsActive === r.pickupsMap && r.pickupsInside, r)
  await page.screenshot({ path: path.join(OUT, 'outpost-spawn.png') })
  const dc = await ev(`await put(0, 0, 14, 0, -1); G.cam.pitch = 0.2; await wait(500); return { calls: G.renderer.info.render.calls, tris: G.renderer.info.render.triangles }`)
  results.outpost = dc
  check(`outpost: draw calls < ${DRAW_BUDGET}`, dc.calls < DRAW_BUDGET, dc)

  // vehicle collision: walking into the truck from the south
  const tk = await ev(`await put(-4, 0, -13.5, 0, -1); await walk(1500); return { pos: L(G.player.position) }`)
  check('outpost: the truck blocks him', tk.pos[2] > -15.2, tk)

  // cistern: deep water floats him, the inner ladder gets him out
  const sw = await ev(`await put(-14, 0.2, 8, 1, 0); const swim = await until(() => D.state.swimming, 2000); await wait(1200); const y = G.player.position.y - A.y
    await put(-12.2, 0.75, 7, 1, 0); G.keys.KeyW = true; const out = await until(() => G.player.position.x - A.x > -10.4 && G.player.isGrounded && !D.state.inWater, 7000); G.keys.KeyW = false
    return { swim, floatY: +y.toFixed(2), out, pos: L(G.player.position) }`)
  check('outpost: deep water floats him (swimming)', sw.swim && sw.floatY > 0.5 && sw.floatY < 1.1, sw)
  check('outpost: climbs out of the cistern by its ladder', sw.out, sw)

  // the tower's jump pad
  const jp = await ev(`const n0 = D.state.padLaunches; await put(-3, 0, -10.4, 0, -1); G.keys.KeyW = true; await until(() => D.state.padLaunches > n0, 2500); G.keys.KeyW = false
    await wait(200); await until(() => G.player.isGrounded, 4000); await wait(300); return { launched: D.state.padLaunches > n0, pos: L(G.player.position) }`)
  check('outpost: jump pad lands him on the watchtower', jp.launched && Math.abs(jp.pos[1] - 3.5) < 0.12, jp)
  await page.screenshot({ path: path.join(OUT, 'outpost-tower.png') })

  results.outpostviews = await views('outpost', 48)
  check('outpost: screenshots (4 angles + top)', results.outpostviews.length === 5, results.outpostviews.map((v) => path.basename(v.file)))
}

// ---------- back to the playground, exactly as before ----------
{
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  const menu = await page.evaluate(() => [...document.querySelectorAll('#game-menu .menu-maps .menu-btn')].map((b) => [b.textContent, b.classList.contains('active')]))
  check('Esc menu lists the maps, current one marked', menu.length === 5 && menu.some((m) => m[0] === 'Sommardal') && menu.find((m) => m[0] === 'Outpost')?.[1] === true, menu)
  await page.click('#game-menu [data-action="map-playground"]')
  await page.waitForFunction(() => window.__game.maps.currentMap() === 'playground', null, { timeout: 10000 })
  const after = await ev(`await wait(600); return {
    pickups: G.arsenal.pickups.list.length, parked: G.arsenal.pickups.list.filter((p) => p.off).length,
    horses: G.tps.stable.horses.length, map: G.maps.currentMap(), items: G.interactions.items.length,
    visible: G.scene.children.filter((o) => o.visible).length, pos: G.player.position.toArray(), mapGroups: G.scene.children.filter((o) => o.name.startsWith('map-')).length }`)
  check('back on the playground: pickups, horses, items, visible objects as before', after.map === 'playground' && after.pickups === base.pickups && after.parked === 0 &&
    after.horses === base.horses && after.items === base.items && after.visible === base.visible && after.mapGroups === 0, { base, after })
  const pc = await ev(`G.player.position.set(0, 0, 4); G.cam.yaw = Math.PI; await wait(500); return G.renderer.info.render.calls`)
  results.playground = pc
  await page.screenshot({ path: path.join(OUT, 'playground-after.png') })
}

// ---------- multiplayer (optional: PARTY=localhost:8787): the room's map comes from the server ----------
if (process.env.PARTY) {
  const mp = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  mp.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(`mp: ${e.message}`) })
  await mp.goto(`${URL_}${URL_.includes('?') ? '&' : '?'}mp=1&party=${encodeURIComponent(process.env.PARTY)}`)
  await mp.waitForSelector('#mp-lobby:not(.hidden)', { timeout: 30000 })
  await mp.fill('#mp-name', 'MapQA')
  await mp.waitForFunction(() => !document.querySelector('#mp-lobby button[type=submit]').disabled, null, { timeout: 120000 })
  await mp.click('#mp-lobby button[type=submit]')
  await mp.waitForFunction(() => window.__net && window.__net.id, null, { timeout: 20000 })
  await mp.waitForTimeout(800)
  await mp.keyboard.press('Enter'); await mp.keyboard.type('/map arena1'); await mp.keyboard.press('Enter')
  await mp.waitForTimeout(800)
  // servers with map requests (features ≥ 3): alone in the room, /map switches the room's map at once
  // (maps-mp-qa covers votes); older servers refuse it
  const votes = await mp.evaluate(() => (window.__net.features ?? 0) >= 3)
  if (votes) await mp.waitForFunction(() => window.__game.maps.currentMap() === 'arena1', null, { timeout: 60000 }).catch(() => {})
  const r = await mp.evaluate(() => ({ map: window.__game.maps.currentMap(), said: [...document.querySelectorAll('#chat-log .chat-msg')].map((m) => m.textContent).filter((t) => /map/i.test(t)) }))
  if (votes) check('multiplayer: alone in the room, /map switches the room\'s map (server-side)', r.map === 'arena1' && r.said.some((t) => /switched the map/i.test(t)), r)
  else check('multiplayer: on the server\'s map (playground), /map is refused', r.map === 'playground' && r.said.some((t) => /server picks/i.test(t)), r)
  await mp.close()
}

check('maps pass validateMap (no warnings)', mapWarnings.length === 0, mapWarnings)
check('no page errors', errors.length === 0, errors.slice(0, 5))
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2))
console.log('\ndraw calls:', JSON.stringify({ arena1: results.arena1, outpost: results.outpost, playground: results.playground }))
console.log('views:', JSON.stringify(Object.fromEntries(['arena1views', 'outpostviews'].map((k) => [k, results[k]?.map((v) => [path.basename(v.file), v.calls, v.triangles])]))))
console.log(fails ? `\n${fails} FAILED` : '\nall ok', '→', OUT)
await browser.close()
process.exit(fails ? 1 : 0)
