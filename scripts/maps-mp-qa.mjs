// QA for maps in multiplayer, bots on maps and the underground (MAPS.md, NET.md):
//   1. underground (offline, Arena 1): walk down a stair well, through the roofed passage and up the
//      other; floor/camera/aim/shots/grenades find the floor below ground, not y = 0; darker down there
//   2. bots on Arena 1 and Outpost (offline): spawn on the map's spawns, walk its graph for 60 s each
//      without getting stuck, stay inside, take pickups, ride pads/ladders; teams on Arena 1
//   3. multiplayer (PARTY_ROT: a wrangler dev with MAP_ROTATION=arena1,outpost MAP_ROUND_S=90 MAP_END_S=4):
//      two clients get the same map and opposite teams, spawn inside it on their team's side,
//      shoot each other underground, see the end-of-round scoreboard, and both move on to the next map
//
//   npm run build && npx vite preview --port 4831 &
//   npx wrangler dev --port 8833 --var MAP_ROTATION:arena1,outpost --var MAP_ROUND_S:90 --var MAP_END_S:4 &
//   SCENE_URL=http://localhost:4831/ PARTY_ROT=localhost:8833 node scripts/maps-mp-qa.mjs   → qa/maps-mp/*.png
//   env: SCENE_URL, PARTY_ROT (skip part 3 without it), PARTY_VOTE + ADMIN_SECRET (part 4: votes, host, admin),
//        ONLY=mp (only parts 3 and 4), BOT_SECONDS (default 60), OUT, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const BASE = (process.env.SCENE_URL ?? 'http://localhost:4831/').replace(/\?.*$/, '')
const PARTY_ROT = process.env.PARTY_ROT
const BOT_SECONDS = Number(process.env.BOT_SECONDS ?? 60)
const OUT = path.resolve(process.env.OUT ?? 'qa/maps-mp')
fs.mkdirSync(OUT, { recursive: true })

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const errors = []
const mapWarnings = []

async function open(label, url, viewport = { width: 960, height: 600 }) {
  const ctx = await browser.newContext({ viewport })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(`${label}: ${e.message}`) })
  page.on('console', (m) => {
    if (m.type() === 'warning' && /^Map [a-z0-9-]+:/.test(m.text())) mapWarnings.push(m.text())
    if (m.type() === 'error' && !/pointer lock|WebSocket/i.test(m.text())) errors.push(`${label}: ${m.text()}`)
  })
  await page.goto(url, { timeout: 120000 })
  // the common helpers (waits count frames where the game's own clock matters: a loaded machine draws slowly): G game, N net session, D map debug, A anchor, W/L map-local ↔ world
  page.ev = (code) => page.evaluate(`(async () => {
    const G = window.__game, N = window.__net, T = G.THREE
    const wait = (ms) => new Promise(r => setTimeout(r, ms))
    const frame = () => new Promise(r => requestAnimationFrame(() => r()))
    const until = async (fn, ms = 4000) => { const t0 = performance.now(); while (!fn()) { if (performance.now() - t0 > ms) return false; await frame() } return true }
    const frames = async (n) => { for (let i = 0; i < n; i++) await frame() }
    /** walk (W) until fn() holds: up to n frames of the game's clock (≤ 0.1 s each) */
    const walkUntil = async (fn, seconds) => { G.keys.KeyW = true; let t = 0, last = performance.now(); while (!fn() && t < seconds) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now } G.keys.KeyW = false; return fn() }
    const D = G.maps.currentMap() === 'playground' ? null : await G.maps.debug()
    const A = D ? D.anchor : new T.Vector3(0, 0, -62)
    const W = (x, y, z) => new T.Vector3(x + A.x, y + A.y, z + A.z)
    const L = (p) => [+(p.x - A.x).toFixed(2), +(p.y - A.y).toFixed(2), +(p.z - A.z).toFixed(2)]
    const face = (dx, dz) => { G.cam.yaw = Math.atan2(-dx, -dz); G.player.facingYaw = G.cam.yaw + Math.PI }
    const put = async (x, y, z, dx = 0, dz = -1) => {
      for (const k in G.keys) G.keys[k] = false
      G.player.position.copy(W(x, y, z)); G.player.velocity.set(0, 0, 0)
      face(dx, dz); G.cam.pitch = 0.2; G.cam.distance = G.cam.currentDistance = 4
      G.tps.motion.stamina = 1; G.tps.motion.exhausted = false
      await frames(4)
    }
    /** mean brightness (0–255) of what the game camera sees right now */
    const brightness = () => {
      G.renderer.render(G.scene, G.camera)
      const c = document.createElement('canvas'); c.width = 64; c.height = 40
      const g = c.getContext('2d'); g.drawImage(G.renderer.domElement, 0, 0, 64, 40)
      const d = g.getImageData(0, 0, 64, 40).data; let s = 0
      for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
      return Math.round(s / (d.length / 4))
    }
    ${code}
  })()`)
  page.shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`), timeout: 60000 }).catch(() => console.log(`     (screenshot ${name} timed out)`))
  return page
}

/** Render from a camera of our own (plan view of the map) */
async function plan(page, name, size) {
  const data = await page.evaluate((size) => {
    const G = window.__game, T = G.THREE
    const A = new T.Vector3(0, 0, -62)
    const h = size / 2, aspect = innerWidth / innerHeight
    const camera = new T.OrthographicCamera(-h * aspect, h * aspect, h, -h, 0.1, 400)
    camera.position.set(A.x, 120, A.z); camera.up.set(0, 0, -1); camera.lookAt(A.x, 0, A.z); camera.updateMatrixWorld()
    const fog = G.scene.fog; G.scene.fog = null
    G.renderer.render(G.scene, camera)
    G.scene.fog = fog
    return G.renderer.domElement.toDataURL('image/png')
  }, size)
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data.split(',')[1], 'base64'))
}

// =====================================================================
// 1. Underground (offline, Arena 1)
// =====================================================================
// ONLY=mp skips parts 1 and 2 (offline)
const OFFLINE = process.env.ONLY !== 'mp'
const p = OFFLINE ? await open('offline', `${BASE}?test=1`) : null
if (OFFLINE) {
await p.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
await p.ev(`await G.maps.switchMap('arena1')`)
{
  const r = await p.ev(`return { map: G.maps.currentMap(), below: !!D.map.below, depth: D.map.below?.depth, lights: D.map.group.children.filter((o) => o.isPointLight).length,
    floorWell: D.map.below?.floorAt(8, 0, -8) }`)
  check('arena1 (v2) loads with an underground', r.map === 'arena1' && r.below && r.depth === 3.2 && r.lights === 2, r)

  // walk: down the B well (top z = -10, bottom -6), through the passage, up the A well
  const w = await p.ev(`await put(8, 0, -10.7, 0, 1)
    await walkUntil(() => G.player.position.z - A.z > -5, 8); const bottom = L(G.player.position)
    await walkUntil(() => G.player.position.z - A.z > 0, 8); await frames(8)
    const mid = L(G.player.position), grounded = G.player.isGrounded, zone = D.state.zone
    const cam = L(G.camera.position)
    await walkUntil(() => G.player.position.z - A.z > 10.4, 10); await frames(4)
    return { bottom, mid, grounded, zone, cam, top: L(G.player.position) }`)
  check('underground: walks down the stair well to the floor 3.2 m below', Math.abs(w.bottom[1] + 3.2) < 0.05, w)
  check('underground: stands in the roofed passage (grounded, zone Underpass)', Math.abs(w.mid[1] + 3.2) < 0.05 && w.grounded && w.zone === 'Underpass', w)
  check('underground: the camera stays under the ceiling (spring arm), above the floor', w.cam[1] < -0.35 && w.cam[1] > -3.2, w.cam)
  check('underground: walks up the other well back to the ground', Math.abs(w.top[1]) < 0.05 && w.top[2] > 10.3, w.top)

  // standing over the passage you stay on the ground (it is roofed); the floor hook says so
  const roof = await p.ev(`await put(8, 0, 4.5, 1, 0); await frames(6); const a = L(G.player.position)
    await walkUntil(() => false, 0.8); await frames(4)
    return { stay: a, after: L(G.player.position), floorTop: (await G.maps.debug()).map.below.floorAt(8, 0, 0), floorBelow: (await G.maps.debug()).map.below.floorAt(8, -2, 0) }`)
  check('roofed passage: walking over it keeps him on the ground', Math.abs(roof.stay[1]) < 0.02 && Math.abs(roof.after[1]) < 0.02 && roof.floorTop === 0 && roof.floorBelow === -3.2, roof)

  // aim and shots below ground: the aim point and the hit list find walls and the low floor, not y = 0
  const aim = await p.ev(`await put(8, -3.2, 4.5, 1, 0); G.cam.pitch = 0; await frames(30)
    const ap = L(G.tps.motion.aimPoint)
    const list = []; G.weapon.collectHitList(list)
    const side = new T.Raycaster(W(8, -1.6, 0), new T.Vector3(1, 0, 0), 0, 30).intersectObjects(list, true)[0]
    const down = new T.Raycaster(W(8, -1.0, 2), new T.Vector3(0, -1, 0), 0, 30).intersectObjects(list, true)[0]
    const well = new T.Raycaster(W(8, 2.5, -8), new T.Vector3(0, -1, 0), 0, 30).intersectObjects(list, true)[0]
    return { aimPoint: ap, side: side && L(side.point), down: down && L(down.point), well: well && L(well.point) }`)
  check('underground: the aim point is on the passage wall (not the y = 0 plane)', aim.aimPoint[1] < -0.5 && aim.aimPoint[1] > -3.2 && aim.aimPoint[0] > 8.5 && aim.aimPoint[0] < 9.6, aim)
  check('underground: shots hit the passage wall and its floor', aim.side && Math.abs(aim.side[0] - 9.5) < 0.05 && aim.down && Math.abs(aim.down[1] + 3.2) < 0.05, aim)
  check('a shot down the open well hits the stairs below ground (the hole is a hole)', aim.well && aim.well[1] < -0.1, aim)
  await p.ev(`await put(8, -3.2, 3.5, 0, -1); G.cam.pitch = 0.1; G.cam.distance = G.cam.currentDistance = 3.5; await frames(30)`)
  await p.shot('underground-passage')
  await p.ev(`await put(8, 0, -11.2, 0, 1); G.cam.pitch = 0.55; G.cam.distance = G.cam.currentDistance = 4.5; await frames(30)`)
  await p.shot('underground-well')

  // grenade below ground: bounces on the low floor
  const gr = await p.ev(`await put(8, -3.2, -3, 0, 1); await wait(300)
    const AR = G.arsenal; const orig = AR.explode.bind(AR); const booms = []; AR.explode = (w, at, own) => { booms.push(+(at.y - A.y).toFixed(2)); return orig(w, at, own) }
    AR.projectiles.launch('gr', W(8, -1.8, -2), new T.Vector3(0, 2, 4), false, 'me')
    const pr = AR.projectiles.list.find((q) => q.kind === 'gr'); let minY = 9, maxY = -9; const t0 = performance.now()
    while (pr && pr.alive && performance.now() - t0 < 120000) { await frame(); minY = Math.min(minY, pr.pos.y - A.y); maxY = Math.max(maxY, pr.pos.y - A.y) }
    AR.explode = orig
    return { minY: +minY.toFixed(2), maxY: +maxY.toFixed(2), booms, hp: AR.health.hp }`)
  check('underground: a grenade bounces on the low floor and goes off down there', gr.minY < -3.0 && gr.minY > -3.25 && gr.maxY < -0.3 && gr.booms.length === 1 && gr.booms[0] < -2.5, gr)
  await p.ev(`G.arsenal.health.reset?.(); await wait(100)`)

  // darker below ground
  const lum = await p.ev(`await put(8, -3.2, 2, 0, 1); G.cam.pitch = 0.1; await frames(30); const under = brightness()
    await put(-6, 0, 10, 0, -1); G.cam.pitch = 0.1; await frames(30); const above = brightness(); return { under, above }`)
  check('underground: darker than up on the ground', lum.under < lum.above * 0.8, lum)
  await plan(p, 'arena1-plan', 43)
}

// =====================================================================
// 2. Bots on Arena 1 and Outpost (offline)
// =====================================================================
async function botRun(map, size) {
  await p.ev(`const B = await G.bots(); B.command('clear'); await G.maps.switchMap('${map}'); await frames(2)`)
  const setup = await p.ev(`const B = await G.bots(); B.debug.peaceful = true; B.command('4'); B.simulate(0)
    const nav = B.navGraph; const D2 = await G.maps.debug()
    const box = D2.map.bounds
    return { n: B.list.length, nav: nav && nav.stats, teams: B.list.map((b) => b.info.team ?? null),
      atSpawns: B.list.every((b) => D2.map.spawns.some((s) => s.p.distanceTo(b.pos) < 0.6)),
      inside: B.list.every((b) => b.pos.x > box.min.x && b.pos.x < box.max.x && b.pos.z > box.min.z && b.pos.z < box.max.z) }`)
  check(`${map}: 4 bots spawn on the map's spawns, inside it`, setup.n === 4 && setup.atSpawns && setup.inside, setup)
  check(`${map}: navigation graph built (nodes, pads, ladders)`, setup.nav && setup.nav.good > 200, setup.nav)
  if (map === 'arena1') check('arena1: bots take sides (2 per team) on a team map', setup.teams.filter((t) => t === 'a').length === 2 && setup.teams.filter((t) => t === 'b').length === 2, setup.teams)
  // BOT_SECONDS of game time, stepped at 30 Hz (the brains and the physics, not the drawing)
  const run = await p.ev(`const B = await G.bots(); const D2 = await G.maps.debug(); const box = D2.map.bounds
    const s0 = { ...B.stats }
    const track = B.simulate(${BOT_SECONDS}, 1 / 30, 0.5)
    let outside = 0, minY = 9, underground = 0
    for (const tr of track) for (const [x, y, z] of tr) {
      if (x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z) outside++
      minY = Math.min(minY, y - A.y)
      if (y - A.y < -2) underground++
    }
    // stuck: a 6 s window (12 samples) in which a bot moved less than 1 m all told
    let worst = Infinity, stuckBots = 0, travelled = []
    for (const tr of track) {
      let total = 0
      for (let k = 1; k < tr.length; k++) total += Math.hypot(tr[k][0] - tr[k - 1][0], tr[k][2] - tr[k - 1][2])
      travelled.push(Math.round(total))
      let stuck = false
      for (let k = 12; k < tr.length; k++) {
        let d = 0
        for (let j = k - 11; j <= k; j++) d += Math.hypot(tr[j][0] - tr[j - 1][0], tr[j][1] - tr[j - 1][1], tr[j][2] - tr[j - 1][2])
        worst = Math.min(worst, d)
        if (d < 1) stuck = true
      }
      if (stuck) stuckBots++
    }
    const s1 = B.stats
    return { stuckBots, worst6s: +worst.toFixed(2), travelled, outside, minY: +minY.toFixed(2), underground,
      unsticks: s1.unsticks - s0.unsticks, repaths: s1.repaths - s0.repaths, pickups: s1.pickups - s0.pickups, pads: s1.pads - s0.pads, ladders: s1.ladders - s0.ladders }`)
  check(`${map}: bots walk the map for ${BOT_SECONDS} s without getting stuck (no 6 s window under 1 m, no rescue teleports)`, run.stuckBots === 0 && run.unsticks === 0, run)
  check(`${map}: bots stay inside the map and above the lowest floor`, run.outside === 0 && run.minY > -3.3, run)
  check(`${map}: every bot covers ground (> ${BOT_SECONDS} m in ${BOT_SECONDS} s)`, run.travelled.every((d) => d > BOT_SECONDS), run.travelled)
  await p.ev(`await frames(3)`)
  await p.shot(`bots-${map}`)
  await plan(p, `bots-${map}-plan`, size)
  return run
}
const botsA = await botRun('arena1', 43)
check('arena1: bots ride jump pads or the ladder and take pickups', botsA.pads + botsA.ladders > 0 && botsA.pickups > 0, botsA)
{
  // the underground is on their graph: a path from a spawn down the well into the passage (visits are random)
  const g = await p.ev(`const B = await G.bots(); B.simulate(0)
    const n = B.navGraph; const s = n.nearest(W(0, 0, -17.5)); const k = n.nearestTo(A.x + 8, -3.2, A.z, 1.5, 0.5, true)
    const path = n.path(s, k); return { path: path ? path.length : 0, low: path ? Math.min(...path.map((i) => n.nodes[i].y - A.y)) : 0, visitedLow: ${botsA.underground} }`)
  check('arena1: bots can path from a spawn down into the underpass', g.path > 5 && g.low < -3, g)
}
const botsO = await botRun('outpost', 52)
check('outpost: bots ride its jump pad or ladder, take pickups', botsO.pads + botsO.ladders > 0 && botsO.pickups > 0, botsO)
// fighting: team-aware on Arena 1 (they shoot the other side, never their own)
{
  await p.ev(`await G.maps.switchMap('arena1'); await wait(400)`)
  const f = await p.ev(`const B = await G.bots(); B.debug.peaceful = false; B.command('6'); B.simulate(0)
    const f0 = B.stats.botFrags; let friendlyAim = 0, aimed = 0
    G.player.position.copy(W(-17.5, 2.4, 18)) // up on the A ledge, out of the way
    for (let k = 0; k < 120; k++) {
      B.simulate(0.25)
      for (const b of B.list) { if (!b.foe) continue; aimed++; if (b.foe.bot && b.foe.bot.info.team === b.info.team) friendlyAim++; if (!b.foe.bot && b.info.team === 'a') friendlyAim++ }
    }
    await frames(3)
    return { aimed, friendlyAim, botFrags: B.stats.botFrags - f0, teams: B.list.map((b) => b.info.team) }`)
  check('arena1: bots fight the other team, never their own', f.aimed > 0 && f.friendlyAim === 0, f)
  await p.shot('bots-arena1-fight')
  await p.ev(`const B = await G.bots(); B.command('clear'); await G.maps.switchMap('playground'); await wait(300)`)
  const back = await p.ev(`return { map: G.maps.currentMap(), pos: G.player.position.toArray() }`)
  check('back on the playground after the maps', back.map === 'playground', back)
}
await p.close()
}

// =====================================================================
// 3. Multiplayer: the server's map, teams, rotation
// =====================================================================
if (PARTY_ROT) {
  const url = `${BASE}?test=1&mp=1&party=${encodeURIComponent(PARTY_ROT)}`
  const join = async (label, name) => {
    const page = await open(label, url)
    await page.waitForSelector('#mp-lobby:not(.hidden)', { timeout: 30000 })
    await page.fill('#mp-name', name)
    await page.waitForFunction(() => !document.querySelector('#mp-lobby button[type=submit]').disabled, null, { timeout: 120000 })
    await page.click('#mp-lobby button[type=submit]')
    await page.waitForFunction(() => window.__net && window.__net.id, null, { timeout: 20000 })
    await page.waitForFunction(() => !window.__net.spawning && !window.__net.mapLoading && window.__game.weapon.holding, null, { timeout: 60000 }).catch(() => {})
    await wait(1500)
    return page
  }
  const state = (pg) => pg.ev(`const me = N.players.get(N.id); const box = D?.map.bounds; const pos = G.player.position
    return { map: G.maps.currentMap(), netMap: N.mapId, mode: N.mode, team: me?.team ?? null, pos: L(pos), y: +(pos.y - A.y).toFixed(2),
      inside: !!box && pos.x > box.min.x && pos.x < box.max.x && pos.z > box.min.z && pos.z < box.max.z,
      nearOwnSpawn: !!D && D.map.spawns.some((s) => (!me?.team || s.team === me.team) && Math.hypot(s.p.x - pos.x, s.p.z - pos.z) < 1.5),
      remotes: [...N.remotes.map.values()].map((r) => ({ name: r.info.name, look: r.look, team: r.info.team ?? null })) }`)

  const a = await join('A', 'Ann')
  const b = await join('B', 'Ben')
  const room = async () => (await fetch(`http://${PARTY_ROT}/parties/main/arena`).then((r) => r.json()).catch(() => null)) ?? {}
  const ready = (pg, id) => pg.waitForFunction((id) => window.__game.maps.currentMap() === id && !window.__net.mapLoading && !window.__net.spawning, id, { timeout: 120000 }).then(() => true).catch(() => false)
  const other = (id) => (id === 'arena1' ? 'outpost' : 'arena1')
  // the end of a round: the scoreboard, then both clients on the next map
  const rotate = async (from) => {
    const to = other(from)
    const left = await a.ev('return Math.max(0, N.roundEndsAt - performance.now())')
    console.log(`     waiting for the round on ${from} to end (${Math.round(left / 1000)} s)…`)
    await a.waitForFunction(() => window.__net.roundOver, null, { timeout: left + 60000 }).catch(() => {})
    const board = await a.ev(`return { open: !document.getElementById('mp-score').classList.contains('hidden'), text: document.getElementById('mp-score').textContent }`)
    const name = to === 'outpost' ? 'Outpost' : 'Arena 1'
    check(`mp: end of the round on ${from}: the scoreboard is up${from === 'arena1' ? ' (per team)' : ''} and names the next map`,
      board.open && /Round over/.test(board.text) && board.text.includes(`next: ${name}`) && (from !== 'arena1' || /Orange/.test(board.text) && /Blue/.test(board.text)), board.text.slice(0, 160))
    await a.shot(`mp-round-over-${from}`)
    const ok = (await ready(a, to)) && (await ready(b, to))
    await wait(2500)
    const ra = await state(a), rb = await state(b)
    check(`mp: rotation: both clients moved on to ${to}`, ok && ra.map === to && rb.map === to && (await room()).map === to, { a: ra.map, b: rb.map })
    check(`mp: both spawned inside ${to}, on their own side`, ra.inside && rb.inside && ra.nearOwnSpawn && rb.nearOwnSpawn, { a: ra.pos, b: rb.pos })
    check(`mp: the scoreboard closes on ${to}`, await a.ev(`return document.getElementById('mp-score').classList.contains('hidden')`))
    return [ra, rb]
  }

  const room0 = (await room()).map
  await ready(a, room0); await ready(b, room0)
  await wait(1500)
  let [sa, sb] = [await state(a), await state(b)]
  check(`mp: both clients are on the room's map (${room0})`, sa.map === room0 && sb.map === room0 && sa.netMap === room0, { a: sa.map, b: sb.map })
  check('mp: each spawned inside the map, on a spawn of its own side', sa.inside && sb.inside && sa.nearOwnSpawn && sb.nearOwnSpawn, { a: sa.pos, b: sb.pos })
  if (room0 !== 'arena1') [sa, sb] = await rotate(room0)
  // not enough of the round left for the underground test: one more lap
  if (await a.ev('return N.roundEndsAt - performance.now() < 40000')) { await rotate('arena1'); [sa, sb] = await rotate('outpost') }

  check('mp: Arena 1 is a team map, the two players are on opposite teams (auto-balance)', sa.mode === 'teams' && sa.team && sb.team && sa.team !== sb.team, { a: sa.team, b: sb.team })
  check('mp: the other player is drawn in their team colour', sa.remotes[0]?.look === `team-${sb.team}` && sb.remotes[0]?.look === `team-${sa.team}`, { a: sa.remotes, b: sb.remotes })
  const tag = await a.ev(`const t = document.querySelector('#mp-tags .mp-tag'); return t ? t.className : null`)
  check('mp: name tag in the team colour', tag && tag.includes(`team-${sb.team}`), tag)
  const corner = await a.textContent('#mp-corner')
  check('mp: the corner shows both teams\' scores', /Orange \d+/.test(corner) && /Blue \d+/.test(corner), corner)
  await a.shot('mp-a-arena1')

  // underground: both in the passage; A shoots B (opposite teams: it counts)
  await a.waitForFunction(() => window.__game.weapon.holding, null, { timeout: 30000 }).catch(() => {})
  await a.ev(`await put(8, -3.2, -3, 0, 1)`)
  await b.ev(`await put(8, -3.2, 4, 0, -1)`)
  await wait(3000)
  const seenLow = await a.ev(`const r = [...N.remotes.map.values()][0]; return r ? [+(r.pos.y - A.y).toFixed(2), +(r.pos.z - A.z).toFixed(2)] : null`)
  check('mp: A sees B down in the passage (the server lets him below ground)', seenLow && Math.abs(seenLow[0] + 3.2) < 0.2 && Math.abs(seenLow[1] - 4) < 0.6, seenLow)
  const hpB0 = await b.ev('return G.arsenal.health.hp')
  await a.ev(`G.toggleFpsMode(); await frames(6); G.cam.yaw = Math.PI; G.cam.pitch = Math.atan2(1.1 - 1.7, 7); await frames(6)`)
  // a reload or cooldown may still be running: try for a few frames
  const fired = await a.ev(`for (let i = 0; i < 40; i++) { if (G.weapon.shoot()) return true; await frame() }
    return { holding: G.weapon.holding, item: !!G.weapon.item, holstered: G.weapon.holstered, disabled: G.weapon.disabled, reloading: G.weapon.reloading,
      cooldown: G.weapon.cooldown, ammo: G.weapon.ammo, current: G.arsenal.current, sprint: G.player.isSprinting }`)
  await b.waitForFunction(() => window.__net.dead || window.__game.arsenal.health.hp < 100, null, { timeout: 15000 }).catch(() => {})
  const hit = await b.ev('return { dead: N.dead, hp: G.arsenal.health.hp }')
  check('mp: a railgun shot underground hits (server accepts it)', fired === true && (hit.dead || hit.hp < hpB0), { fired, hit })
  await a.shot('mp-underground-shot')
  await a.ev(`G.toggleFpsMode(); await frames(3)`)

  // the next round: Outpost, free for all
  const [ra, rb] = await rotate('arena1')
  check('mp: outpost is free-for-all: no teams, own looks back', ra.mode === 'ffa' && !ra.team && !rb.team && !/^team-/.test(ra.remotes[0]?.look ?? ''), { a: ra.remotes, mode: ra.mode })
  await wait(3000)
  const seenNew = await a.ev(`const r = [...N.remotes.map.values()][0]; return r ? L(r.pos) : null`)
  const bNow = (await state(b)).pos
  check('mp: A sees B on the new map where B stands', seenNew && Math.hypot(seenNew[0] - bNow[0], seenNew[2] - bNow[2]) < 1, { seenByA: seenNew, b: bNow })
  await a.shot('mp-a-outpost')
  await b.shot('mp-b-outpost')
  const http = await room()
  check('mp: the room GET reports the map', http.map === 'outpost' && http.mode === 'ffa' && typeof http.left === 'number', { map: http.map, mode: http.mode, left: http.left })
  await a.close(); await b.close()
}

// =====================================================================
// 4. Map votes, the host, admins (PARTY_VOTE: a wrangler dev with ARENA_ADMIN_SECRET=<ADMIN_SECRET>, no rotation)
// =====================================================================
const PARTY_VOTE = process.env.PARTY_VOTE
const SECRET = process.env.ADMIN_SECRET ?? 'qa-secret'
if (PARTY_VOTE) {
  const url = `${BASE}?test=1&mp=1&party=${encodeURIComponent(PARTY_VOTE)}`
  const room = async () => (await fetch(`http://${PARTY_VOTE}/parties/main/arena`).then((r) => r.json()).catch(() => null)) ?? {}
  const join = async (label, name) => {
    const page = await open(label, url, { width: 800, height: 500 })
    await page.waitForSelector('#mp-lobby:not(.hidden)', { timeout: 60000 })
    await page.fill('#mp-name', name)
    await page.waitForFunction(() => !document.querySelector('#mp-lobby button[type=submit]').disabled, null, { timeout: 120000 })
    await page.click('#mp-lobby button[type=submit]')
    await page.waitForFunction(() => window.__net && window.__net.id, null, { timeout: 30000 })
    await page.waitForFunction(() => !window.__net.spawning && !window.__net.mapLoading, null, { timeout: 90000 }).catch(() => {})
    return page
  }
  const say = async (pg, text) => { await pg.keyboard.press('Enter'); await pg.keyboard.type(text); await pg.keyboard.press('Enter'); await wait(300) }
  const onMap = (pg, id, ms = 90000) => pg.waitForFunction((id) => window.__game.maps.currentMap() === id && !window.__net.mapLoading, id, { timeout: ms }).then(() => true).catch(() => false)
  const chat = (pg) => pg.evaluate(() => [...document.querySelectorAll('#chat-log > *')].map((m) => m.textContent).join(' | '))
  const r0 = await room()
  check('votes: the room starts on its own map, nobody in it', r0.online === 0, { map: r0.map, online: r0.online })

  // 1. alone: /map switches at once, and you host the room
  const a = await join('VA', 'Ava')
  check('votes: the first one in hosts the room (crown in the scoreboard data)', await a.ev('return !!N.players.get(N.id)?.host'))
  await say(a, '/map outpost')
  check('votes: alone in the room, /map outpost switches at once', (await onMap(a, 'outpost')) && (await room()).map === 'outpost', await chat(a))

  // 2. three players: B asks for arena1, C says yes, A (host) says no → 2:1 passes
  const b = await join('VB', 'Ben')
  const c = await join('VC', 'Cid')
  await onMap(b, 'outpost'); await onMap(c, 'outpost')
  await say(b, '/map arena1')
  const toast = await c.waitForSelector('#mp-vote:not(.hidden)', { timeout: 20000 }).then(() => true).catch(() => false)
  // vote at once (a slow machine eats the 20 s quickly); the Yes button must be on top where it is drawn
  const clicked = await c.evaluate(() => {
    const y = document.querySelector('#mp-vote .yes'); const r = y.getBoundingClientRect()
    const onTop = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === y
    y.click(); return { onTop, text: document.getElementById('mp-vote').textContent }
  })
  await say(a, '/no')
  check('votes: with others in the room, /map starts a vote (toast with Yes/No for everyone, Yes clickable)', toast && clicked.onTop && clicked.text.includes('Ben wants Arena 1'), clicked)
  const passed = (await onMap(a, 'arena1')) && (await onMap(b, 'arena1')) && (await onMap(c, 'arena1'))
  check('votes: 2 yes (the caller counts) to 1 no passes; everyone moves to Arena 1', passed && /Vote passed: Arena 1 \(2 yes, 1 no\)/.test(await chat(a)), await chat(a))
  check('votes: the toast closes', await b.ev(`return document.getElementById('mp-vote').classList.contains('hidden')`))

  // 3. C asks for outpost, A and B say no → fails, the map stays
  await say(c, '/map outpost')
  await b.waitForSelector('#mp-vote:not(.hidden)', { timeout: 20000 }).catch(() => {})
  await say(a, '/no'); await say(b, '/no')
  await a.waitForFunction(() => /Vote failed: Outpost/.test(document.getElementById('chat-log').textContent), null, { timeout: 30000 }).catch(() => {})
  check('votes: 1 yes to 2 no fails; the map stays', /Vote failed: Outpost \(1 yes, 2 no\)/.test(await chat(a)) && (await room()).map === 'arena1', await chat(a))
  // the same player cannot start another one within a minute
  await say(c, '/map outpost')
  await c.waitForFunction(() => /another vote in/.test(document.getElementById('chat-log').textContent), null, { timeout: 15000 }).catch(() => {})
  check('votes: a player waits 60 s before starting another vote', /another vote in \d+ s/.test(await chat(c)), (await chat(c)).slice(-160))

  // 4. admin secret: wrong is refused; right makes B an admin who switches at once
  await say(b, '/admin nope')
  await b.waitForFunction(() => /Wrong admin secret/.test(document.getElementById('chat-log').textContent), null, { timeout: 15000 }).catch(() => {})
  check('admin: a wrong secret is refused', /Wrong admin secret/.test(await chat(b)) && !(await b.ev('return !!N.players.get(N.id)?.admin')))
  await wait(3200)
  await say(b, `/admin ${SECRET}`)
  await b.waitForFunction(() => window.__net.players.get(window.__net.id)?.admin, null, { timeout: 15000 }).catch(() => {})
  check('admin: the right secret makes B an admin', await b.ev('return !!N.players.get(N.id)?.admin'))
  await say(b, '/map playground')
  check('admin: an admin\'s /map switches at once (no vote)', (await onMap(a, 'playground')) && (await onMap(c, 'playground')) && !(await a.ev(`return !document.getElementById('mp-vote').classList.contains('hidden')`)), await chat(a))
  await say(b, '/rotation on')
  await wait(1500)
  check('admin: /rotation on starts the rotation', (await room()).rotation === true, await room())
  await say(b, '/rotation off')
  await wait(1500)
  check('admin: /rotation off stops it', (await room()).rotation === false, await room())

  // 5. host handover: A leaves, B (the oldest left) hosts; C sees the crown on B's tag
  const bId = await b.ev('return N.id')
  await a.close()
  await c.waitForFunction((id) => window.__net.players.get(id)?.host, bId, { timeout: 30000 }).catch(() => {})
  const hand = await c.ev(`const r = N.remotes.map.get('${bId}'); return { host: !!N.players.get('${bId}')?.host, tag: r?.tag.className }`)
  check('host: when the host leaves, the oldest player hosts (crown on the tag)', hand.host && /host/.test(hand.tag ?? ''), hand)
  check('host: GET still lists two players', (await room()).online === 2, await room())

  // 6. kick: B (host) kicks C; C is out and stays out
  await say(b, '/kick Cid')
  await c.waitForFunction(() => /kicked you/.test(document.getElementById('chat-log').textContent), null, { timeout: 20000 }).catch(() => {})
  await wait(3000)
  check('admin: /kick puts a player out (no reconnect)', /kicked you/.test(await chat(c)) && (await room()).online === 1, { chat: (await chat(c)).slice(-120), online: (await room()).online })
  await b.close(); await c.close()
  await wait(1500)
  check('votes: the empty room goes back to its own map', (await room()).map === r0.map, await room())
}

check('maps pass validateMap (no warnings)', mapWarnings.length === 0, mapWarnings)
check('no page errors', errors.length === 0, errors.slice(0, 5))
console.log(fails ? `\n${fails} FAILED` : '\nall ok', '→', OUT)
await browser.close()
process.exit(fails ? 1 : 0)
