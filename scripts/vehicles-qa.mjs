// QA for vehicles 2 (src/tps/vehicleSim.ts) on Sommardal: a jeep flies off a kicker ramp and lands
// on its springs, W/S/A/D tilt it in the air, a bad landing rolls it over (it rights itself, or G
// does it), rail shots and rockets set it smoking, burning and blowing up, the wreck is replaced
// after a minute, the driver is hurt when it blows up under him, a crash hurts it, the map's edge
// holds it in the air and on the ground, and a quad can be left at speed (it rolls on).
// Screenshots: in the air, smoking, burning, the explosion, the wreck.
//
//   npm run dev && node scripts/vehicles-qa.mjs   → qa/vehicles/*.png (not committed)
//   env: SCENE_URL (default http://localhost:5173/?test=1), OUT, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:5173/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/vehicles')
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) { if (!errors.length) console.log('page error:', e.message); errors.push(e.message) } })
await page.goto(URL_)
await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })

const ev = (code) => page.evaluate(`(async () => {
  const G = window.__game, T = G.THREE, VH = G.tps.vehicles
  const wait = (ms) => new Promise(r => setTimeout(r, ms))
  const frame = () => new Promise(r => requestAnimationFrame(() => r()))
  const frames = async (n) => { for (let i = 0; i < n; i++) await frame() }
  const D = G.maps.currentMap() === 'playground' ? null : await G.maps.debug()
  const A = D ? D.anchor : new T.Vector3(0, 0, -62)
  const W = (x, y, z) => new T.Vector3(x + A.x, y + A.y, z + A.z)
  const L = (p) => [+(p.x - A.x).toFixed(2), +(p.y - A.y).toFixed(2), +(p.z - A.z).toFixed(2)]
  const ground = (x, z) => D.map.terrain.at(x, z)
  const face = (dx, dz) => { G.cam.yaw = Math.atan2(-dx, -dz); G.player.facingYaw = G.cam.yaw + Math.PI }
  const release = () => { for (const k in G.keys) G.keys[k] = false }
  const put = async (x, y, z, dx = 0, dz = -1) => {
    release()
    G.player.position.copy(W(x, y ?? ground(x, z), z)); G.player.velocity.set(0, 0, 0)
    face(dx, dz); G.cam.pitch = 0.25; G.cam.distance = G.cam.currentDistance = 6
    await frames(4)
  }
  const jeepA = () => G.tps.stable.horses.find((h) => h.horse.ride && h.horse.ride.kind === 'jeep' && L(h.home)[2] > 0 && L(h.home)[0] < 0)
  const quadA = () => G.tps.stable.horses.find((h) => h.horse.ride && h.horse.ride.kind === 'quad' && L(h.home)[2] > 0)
  /** get out if in, stand beside the vehicle, G */
  const getIn = async (p) => {
    if (G.tps.mount.mounted) { G.handleInteraction(); await frames(4) }
    const at = L(p.horse.root.position); await put(at[0] + 2.2, undefined, at[2], -1, 0); await frames(6)
    G.handleInteraction(); await frames(4)
    return G.tps.mount.mounted && G.tps.mount.horse === p.horse
  }
  /** while driving: put the vehicle at a map-local spot heading (dx, dz) at \`speed\` */
  const launchAt = async (x, z, dx, dz, speed) => {
    const hd = Math.atan2(dx, dz)
    G.player.position.copy(W(x, VH.groundAt(x + A.x, 50, z + A.z, 0) - A.y, z)); G.player.velocity.set(Math.sin(hd) * speed, 0, Math.cos(hd) * speed)
    G.tps.mountState.heading = hd; G.tps.mountState.speed = speed; face(dx, dz)
    const s = G.tps.mount.horse.veh; s.prevOk = false; s.setSpeed = speed; s.air = false
    await frame()
  }
  /** hold keys for up to \`secs\` of game time (≤ 0.1 s a frame); fn(t) each frame may return true to stop */
  const hold = async (secs, keysOn, fn = () => false) => {
    for (const k of keysOn) G.keys[k] = true
    let t = 0, last = performance.now()
    while (t < secs) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now; if (fn(t)) break }
    for (const k of keysOn) G.keys[k] = false
    return t
  }
  /** render the scene from a camera behind/above a world point and return a PNG data url */
  const snap = (target, back = 9, up = 3.5, side = 4) => {
    const c = new T.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 800)
    c.position.set(target.x + side, target.y + up, target.z + back); c.lookAt(target.x, target.y + 0.8, target.z); c.updateMatrixWorld()
    G.renderer.render(G.scene, c)
    return G.renderer.domElement.toDataURL('image/png')
  }
  ${code}
})()`)

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}
const save = (name, url) => { if (url) fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(url.split(',')[1], 'base64')) }

// ---------- pick up the rifle on the playground (it stays in hand on the map), then Sommardal ----------
await ev(`const r = G.interactions.items.find((i) => i.config.name === 'Rifle'); const p = r.model.position
  G.player.position.set(p.x + 0.9, 0, p.z); G.cam.yaw = 0; await wait(400); await G.handleInteraction(); await wait(1200)
  await G.maps.switchMap('sommardal'); await wait(800)`)
const start = await ev(`const jumps = D.map.def.pieces.filter((p) => /^jump-/.test(p.id ?? '')).map((p) => [p.id, ...p.at, p.dir])
  return { map: G.maps.currentMap(), holding: G.weapon.holding, jumps, vehicles: G.tps.stable.horses.filter((h) => h.horse.veh).map((h) => [h.horse.veh.kind, h.horse.veh.hp]) }`)
check('sommardal loads with 4 jump ramps and every vehicle at full hit points (jeep 300, quad 150)', start.map === 'sommardal' && start.jumps.length === 4 && start.vehicles.every(([k, hp]) => hp === (k === 'jeep' ? 300 : 150)), start)

// ---------- 1. off the kicker by base A: flies, lands on its springs ----------
const jump = await ev(`const p = jeepA(); const inn = await getIn(p); const s = p.horse.veh
  const hp0 = s.hp
  // 30 m south of the kicker's low end (jump-a: [4, 60], up towards north), 24 m/s
  await launchAt(4, 84, 0, -1, 24)
  let t0 = null, t1 = null, from = null, to = null, maxUp = 0, minPitch = 0, impact = 0, susp = 0, url = null
  await hold(4.5, ['KeyW'], (t) => {
    const air = !G.player.isGrounded
    const q = G.player.position
    if (air && t0 === null) { t0 = t; from = L(q) }
    minPitch = Math.min(minPitch, p.horse.body.rotation.x)
    if (air) { maxUp = Math.max(maxUp, q.y - VH.groundAt(q.x, q.y, q.z, 0)); impact = Math.min(impact, G.player.velocity.y) }
    if (air && !url && t0 !== null && t - t0 > 0.35) url = snap(q, 7, 2.5, 6)
    if (!air && t0 !== null && t1 === null && t - t0 > 0.2) { t1 = t; to = L(q) }
    if (t1 !== null) susp = Math.min(susp, p.horse.body.position.y)
    return t1 !== null && t - t1 > 0.6
  })
  return { inn, from, to, airtime: t1 !== null && t0 !== null ? +(t1 - t0).toFixed(2) : null, dist: from && to ? +Math.hypot(to[0] - from[0], to[2] - from[2]).toFixed(1) : 0,
    maxUp: +maxUp.toFixed(2), minPitch: +minPitch.toFixed(2), impact: +impact.toFixed(1), susp: +susp.toFixed(3), hp0, hp: Math.round(s.hp), hurt: s.hurtBy, mounted: G.tps.mount.mounted, flip: s.flip, url }`)
save('1-in-the-air', jump.url); delete jump.url
check('jump: G gets in the jeep', jump.inn, jump)
check('jump: off the kicker at speed it flies (> 0.6 s, > 1.5 m over the ground, nose up off the ramp)', jump.airtime > 0.6 && jump.maxUp > 1.5 && jump.minPitch < -0.1, jump)
check('jump: lands well beyond the ramp (> 12 m), still driving, upright', jump.dist > 12 && jump.mounted && jump.flip === 0, jump)
check('jump: the springs take the landing (body dips) and a ramp jump costs no hit points', jump.susp < -0.02 && jump.hp === jump.hp0, jump)

// ---------- 2. air control ----------
const air = await ev(`const p = jeepA(); if (!G.tps.mount.mounted) await getIn(p); const s = p.horse.veh; s.hp = s.max
  await launchAt(4, 84, 0, -1, 25)
  let launched = false, pitch0 = 0, pitchS = 0, roll0 = 0, rollD = 0
  await hold(3, ['KeyW'], () => { if (!G.player.isGrounded && L(G.player.position)[2] < 62) { launched = true; pitch0 = s.pitch; roll0 = s.roll; return true } return false })
  if (launched) {
    await hold(0.3, ['KeyS'])
    pitchS = s.pitchV
    await hold(0.3, ['KeyD'])
    rollD = s.roll
  }
  await hold(3, [], () => G.player.isGrounded)
  await frames(20)
  return { launched, pitch0: +pitch0.toFixed(2), pitchS: +pitchS.toFixed(2), roll0: +roll0.toFixed(2), rollD: +rollD.toFixed(2), mounted: G.tps.mount.mounted, flip: s.flip }`)
check('air control: S lifts the nose, D rolls it right, in the air (and it lands on its wheels)', air.launched && air.pitchS < -0.15 && air.rollD > air.roll0 + 0.15 && air.mounted && air.flip === 0, air)

// ---------- 3. a bad landing rolls it over; it rights itself, or G does ----------
const roll = await ev(`const p = jeepA(); if (!G.tps.mount.mounted) await getIn(p); const s = p.horse.veh; s.hp = s.max
  await launchAt(4, 84, 0, -1, 25)
  await hold(3, ['KeyW'], () => !G.player.isGrounded)
  // hold D the whole flight: lands on its side
  await hold(3, ['KeyD'], () => G.player.isGrounded || !G.tps.mount.mounted)
  const landedAt = L(G.player.position)
  await frames(30)
  const out = { mounted: G.tps.mount.mounted, flip: s.flip, flipK: +s.flipK.toFixed(2), bodyRoll: +p.horse.body.rotation.z.toFixed(2), hp: Math.round(s.hp) }
  const url = snap(p.horse.root.position, 7, 3, 5)
  // it rights itself after ~4 s on its side
  await hold(7, [], () => s.flip === 0 && s.flipK === 0)
  out.rightedSelf = s.flip === 0 && s.flipK === 0
  // G rights it at once: knock it over again by hand, walk up, G
  s.flip = 1; s.flipK = 1; s.flipT = 0; s.settled = false; s.vel.set(0, 0, 0)
  out.slid = +Math.hypot(L(p.horse.root.position)[0] - landedAt[0], L(p.horse.root.position)[2] - landedAt[2]).toFixed(1)
  const at = L(p.horse.root.position); await put(at[0] + 2.4, undefined, at[2], -1, 0); await frames(6)
  out.near = G.interactions.nearestItem?.config.name ?? null
  out.dist = +G.player.position.distanceTo(p.item.model.position).toFixed(2)
  out.active = p.item.isActive
  out.block = G.interactions.blockMount
  G.handleInteraction(); await frames(4)
  out.gRights = s.flip === 0 && !G.tps.mount.mounted
  await hold(1.2, [])
  out.upright = Math.abs(p.horse.body.rotation.z) < 0.2
  return { ...out, url }`)
save('3-rolled-over', roll.url); delete roll.url
check('roll over: landing on its side throws the driver out, it lies on its side and tumbles to a stop (< 12 m)', !roll.mounted && roll.flip !== 0 && Math.abs(roll.bodyRoll) > 1.2 && roll.slid < 12, roll)
check('roll over: it rights itself after a few seconds; G near it does it at once', roll.rightedSelf && roll.gRights && roll.upright, roll)

// ---------- 4. the driver: hurt when it blows up under him ----------
const driver = await ev(`const p = jeepA(); const ok = await getIn(p); const s = p.horse.veh
  G.arsenal.health.hp = 100; G.arsenal.health.armor = 0
  await launchAt(-30, 30, 0, -1, 8); await frames(5)
  s.hp = 1; s.burning = true
  let t = await hold(3, [], () => s.wreck)
  await frames(5)
  return { ok, wreck: s.wreck, mounted: G.tps.mount.mounted, hp: G.arsenal.health.hp, vy: +G.player.velocity.y.toFixed(1), apart: +G.player.position.distanceTo(p.horse.root.position).toFixed(1) }`)
check('driver: the jeep blowing up under him throws him out and hurts him (≈ 70)', driver.ok && driver.wreck && !driver.mounted && driver.hp <= 40 && driver.hp > 0, driver)
await ev(`G.arsenal.health.hp = 100; await frames(2)`)

// ---------- 5. shot to pieces: rail shots smoke it, rockets set it burning, it blows up, a wreck ----------
const shoot = await ev(`const p = G.tps.stable.horses.find((h) => h.horse.ride && h.horse.ride.kind === 'jeep' && L(h.home)[2] > 0 && L(h.home)[0] > 0); const s = p.horse.veh
  // move it out onto the meadow, stand 12 m from it with the rifle
  p.horse.root.position.copy(W(-20, ground(-20, 60), 60)); s.settled = false; await frames(10)
  await put(-20, undefined, 72, 0, -1)
  // first person: the crosshair ray goes exactly where we point it
  G.toggleFpsMode(); await frames(10)
  const aim = async () => { const e = G.camera.position.clone(); const t = p.horse.root.position.clone(); t.y += 0.9; const d = t.sub(e).normalize(); G.cam.yaw = Math.atan2(-d.x, -d.z); G.cam.pitch = Math.asin(d.y); await frames(8) }
  await aim()
  const hp0 = s.hp
  let hits = 0
  for (let i = 0; i < 2; i++) { G.weapon.ammo = 10; await aim(); if (G.weapon.shoot()) hits++; await wait(600) }
  const afterRail = Math.round(s.hp)
  G.toggleFpsMode()
  await frames(20)
  const smokeUrl = snap(p.horse.root.position, 6, 2.5, 4)
  // a rocket at it (the arsenal's own blast path)
  const at = p.horse.root.position.clone(); at.y += 0.4; at.x += 3.5
  G.arsenal.explode('rl', at, false)
  const afterRocket = Math.round(s.hp)
  await frames(25)
  const fireUrl = snap(p.horse.root.position, 6, 2.5, 4)
  const burning = s.burning
  // burning down: it blows up by itself
  let boomUrl = null
  await hold(8, [], () => { if (s.wreck && !boomUrl) { boomUrl = snap(p.horse.root.position, 10, 4, 6); return true } return false })
  await hold(0.15, [])
  const boom2 = snap(p.horse.root.position, 10, 4, 6)
  await hold(1.5, [])
  const wreckUrl = snap(p.horse.root.position, 6, 2.5, 4)
  const prompt = p.item.config.promptText
  await put(L(p.horse.root.position)[0] + 2.5, undefined, L(p.horse.root.position)[2], -1, 0); await frames(6)
  G.handleInteraction(); await frames(4)
  const cantDrive = !G.tps.mount.mounted
  return { hp0, hits, afterRail, afterRocket, burning, wreck: s.wreck, prompt, cantDrive, smokeUrl, fireUrl, boomUrl: boomUrl ?? boom2, wreckUrl }`)
save('5a-smoking', shoot.smokeUrl); save('5b-burning', shoot.fireUrl); save('5c-explosion', shoot.boomUrl); save('5d-wreck', shoot.wreckUrl)
for (const k of ['smokeUrl', 'fireUrl', 'boomUrl', 'wreckUrl']) delete shoot[k]
check('shots: two rail hits take 200 of the 300 of a jeep (it smokes)', shoot.hits === 2 && shoot.afterRail === 100, shoot)
check('shots: a rocket next to it sets it burning', shoot.afterRocket < 75 && shoot.burning, shoot)
check('shots: burning, it blows up by itself and stays a burnt-out wreck you cannot drive', shoot.wreck && shoot.cantDrive && /Burnt-out/.test(shoot.prompt), shoot)

// ---------- 6. the wreck is replaced at its spot after a minute ----------
const respawn = await ev(`const p = G.tps.stable.horses.find((h) => h.horse.veh && h.horse.veh.wreck); const s = p.horse.veh
  s.wreckT = 59.5
  await hold(1.5, [])
  return { wreck: s.wreck, hp: s.hp, home: +p.horse.root.position.distanceTo(p.home).toFixed(2), prompt: p.item.config.promptText }`)
check('wreck: after a minute a new jeep stands at its spot (full hit points)', !respawn.wreck && respawn.hp === 300 && respawn.home < 0.3 && respawn.prompt === 'Press G to drive', respawn)

// ---------- 7. crash: into a house at speed hurts the jeep; it is not stuck ----------
const crash = await ev(`const p = jeepA(); await getIn(p); const s = p.horse.veh; s.hp = s.max
  // house-1 at [-12, -4] (7 × 5): drive north into its south wall from 20 m
  await launchAt(-12, 18, 0, -1, 20)
  let minSpeed = 99
  await hold(2, ['KeyW'], (t) => { if (t > 0.3) minSpeed = Math.min(minSpeed, Math.hypot(G.player.velocity.x, G.player.velocity.z)); return false })
  const hp = Math.round(s.hp)
  // back away from it
  const before = L(G.player.position)
  face(0, 1); await hold(1.5, ['KeyW'])
  const after = L(G.player.position)
  return { hp, minSpeed: +minSpeed.toFixed(1), backed: +Math.hypot(after[0] - before[0], after[2] - before[2]).toFixed(1) }`)
check('crash: driving into a house at 20 m/s hurts the jeep; it drives off again', crash.hp < 300 && crash.hp > 150 && crash.backed > 3, crash)

// ---------- 8. the map's edge holds, on the ground and in the air ----------
const edge = await ev(`const p = G.tps.stable.ridden; const s = p.horse.veh; s.hp = s.max
  const b = D.map.bounds
  await launchAt(80, 0, 1, 0, 26)
  G.player.velocity.y = 9; G.player.isGrounded = false
  let maxX = -1e9
  // no keys in the air (W pressed there would pitch the nose down)
  await hold(3, [], () => { maxX = Math.max(maxX, G.player.position.x); return G.player.isGrounded })
  await hold(1, ['KeyW'], () => { maxX = Math.max(maxX, G.player.position.x); return false })
  const inAir = { maxX: +(maxX - A.x).toFixed(2), limit: +(b.max.x - A.x).toFixed(2) }
  await hold(1.5, ['KeyW'], () => { maxX = Math.max(maxX, G.player.position.x); return false })
  return { ...inAir, after: +(maxX - A.x).toFixed(2), hp: Math.round(s.hp), mounted: G.tps.mount.mounted, y: +(G.player.position.y - VH.groundAt(G.player.position.x, G.player.position.y, G.player.position.z, 0)).toFixed(2) }`)
check('edge: flying at the red edge it stays inside, and driving along it is no crash', edge.maxX <= edge.limit && edge.after <= edge.limit && edge.hp === 300 && edge.y < 0.3, edge)

// ---------- 9. out at speed: the quad rolls on without you ----------
const bail = await ev(`if (G.tps.mount.mounted) { G.handleInteraction(); await frames(4) }
  const p = quadA(); const ok = await getIn(p)
  await launchAt(20, 70, -1, 0, 18); await frames(3)
  const at0 = p.horse.root.position.clone()
  G.handleInteraction(); await frames(2)
  const out = !G.tps.mount.mounted
  await hold(1, [])
  const rolled = +p.horse.root.position.distanceTo(at0).toFixed(1)
  await hold(3, [])
  const v = p.horse.veh.vel
  return { ok, out, rolled, stopped: Math.hypot(v.x, v.z) < 0.1, onGround: Math.abs(p.horse.root.position.y - VH.groundAt(p.horse.root.position.x, p.horse.root.position.y, p.horse.root.position.z)) < 0.05 }`)
check('bail out: G at speed gets you out; the quad rolls on and stops on the ground', bail.ok && bail.out && bail.rolled > 4 && bail.stopped && bail.onGround, bail)

// ---------- 10. HUD: the driven vehicle's condition ----------
const hud = await ev(`const p = jeepA(); await getIn(p); const s = p.horse.veh; s.hp = s.max * 0.4; await frames(6)
  const el = document.getElementById('tps-vehicle')
  const r = { shown: !el.classList.contains('hidden'), label: el.querySelector('.tps-label').textContent, smoke: el.classList.contains('smoke'), now: el.getAttribute('aria-valuenow') }
  G.handleInteraction(); await frames(4)
  r.hiddenOut = el.classList.contains('hidden')
  s.hp = s.max
  return r`)
check('HUD: driving shows the condition of the jeep (amber when smoking); hidden on foot', hud.shown && hud.label === 'JEEP' && hud.smoke && hud.now === '40' && hud.hiddenOut, hud)
await page.screenshot({ path: path.join(OUT, '10-hud.png') }).catch(() => {})

// ---------- 11. every weapon, through the shared hit hook (src/weapon/damage.ts), once ----------
const every = await ev(`const p = quadA(); const s = p.horse.veh; if (G.tps.mount.mounted) { G.handleInteraction(); await frames(4) }
  const body = p.horse.root.children.find((c) => c.isMesh) ?? p.horse.root
  const dir = new T.Vector3(0, 0, -1)
  const heard = []; const stop = G.damage.onHit((e) => heard.push(e.weapon + ':' + e.kind))
  const out = {}
  // the arsenal's one ray path (MG, pistol, sniper, knife all end here)
  for (const w of ['mg', 'pi', 'sn', 'kn']) {
    s.hp = s.max; s.burning = false; s.hurtBy.length = 0
    G.arsenal['resolveHit']({ object: body, point: p.horse.root.position.clone(), distance: 5 }, dir, 20, 0, w)
    out[w] = s.max - s.hp
  }
  // an own rocket: one splash (vehicleHits.splash), not a second one through the damageables
  s.hp = s.max; s.burning = false
  const at = p.horse.root.position.clone(); at.y += 0.9; at.x += 2
  G.player.position.set(at.x + 30, at.y, at.z) // out of the blast
  G.arsenal.explode('rl', at, true)
  out.ownRocket = Math.round(s.max - s.hp)
  s.hp = s.max; s.burning = false
  G.arsenal.explode('rl', at, false)
  out.otherRocket = Math.round(s.max - s.hp)
  s.hp = s.max; s.burning = false; s.hurtBy.length = 0
  stop()
  out.heard = heard.filter((h) => h.endsWith(':damageable')).length
  return out`)
check('every weapon: MG, pistol, sniper and knife hits hurt a vehicle exactly once (20 each), onHit hears them', every.mg === 20 && every.pi === 20 && every.sn === 20 && every.kn === 20 && every.heard >= 4, every)
check('every weapon: an own rocket hurts it as much as someone else\'s (one splash, not two)', every.ownRocket > 0 && every.ownRocket === every.otherRocket, every)

// ---------- multiplayer tag ----------
const tag = await ev(`const p = jeepA(); await getIn(p); const s = p.horse.veh
  const tags = {}
  for (const [k, hp, burn] of [['ok', 300, false], ['smoke', 120, false], ['fire', 60, true]]) { s.hp = hp; s.burning = burn; tags[k] = VH.tag(VH.world.driven) }
  s.hp = s.max; s.burning = false
  G.handleInteraction(); await frames(4)
  return tags`)
check('multiplayer: the snapshot names the vehicle and how it is', tag.ok === 'Jeep' && tag.smoke === 'Jeep smoke' && tag.fire === 'Jeep fire', tag)

check('no page errors', errors.length === 0, errors.slice(0, 3))
console.log(fails ? `${fails} FAILED` : 'all ok', '→', OUT)
await browser.close()
process.exit(fails ? 1 : 0)
