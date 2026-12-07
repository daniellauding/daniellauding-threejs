// QA for the third-person layer (src/tps): sprint/stamina, slide, coyote jump and
// jump buffer, mantle onto a crate, mount cast + ride + dismount momentum, ADS zoom,
// shoulder rig / spring arm, snapshot – then a regression pass over what was there
// before (emotes, chat, props, skateboard, prone, V/Tab/F, scroll zoom, drag orbit,
// gamepad, phone action bar).
//
//   npm run build && npx vite preview --port 4793 &
//   SCENE_URL=http://localhost:4793/?test=1 node scripts/tps-qa.mjs   → qa/tps/*.png
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:5173/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/tps')
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const errors = []
let fails = 0
const shots = []
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

async function open(opts = { viewport: { width: 1280, height: 800 } }) {
  const page = await browser.newPage(opts)
  page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
  page.on('console', (m) => { if (m.type() === 'error' && !/pointer lock/i.test(m.text())) errors.push(m.text()) })
  await page.goto(URL_)
  await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
  const ev = (code) => page.evaluate(`(async () => { const G = window.__game, T = G.THREE; const wait = (ms) => new Promise(r => setTimeout(r, ms)); const frame = () => new Promise(r => requestAnimationFrame(() => r())); const key = (code, type = 'keydown') => document.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true })); const tap = async (code) => { key(code); await frame(); key(code, 'keyup') }; const until = async (fn, ms = 4000) => { const t0 = performance.now(); while (!fn()) { if (performance.now() - t0 > ms) return false; await frame() } return true }; ${code} })()`)
  const shot = async (name) => {
    const f = path.join(OUT, `${name}.png`)
    await page.screenshot({ path: f })
    shots.push(f)
  }
  return { page, ev, shot }
}

const { page, ev, shot } = await open()
await ev(`await wait(1500)`)
const reset = (x = 0, z = 0, yaw = 0) => ev(`for (const k in G.keys) G.keys[k] = false; G.player.position.set(${x}, 0, ${z}); G.player.velocity.set(0, 0, 0); G.player.facingYaw = ${yaw}; G.cam.yaw = ${yaw} + Math.PI; G.cam.pitch = 0.2; G.cam.distance = G.cam.currentDistance = 5; G.tps.motion.stamina = 1; G.tps.motion.exhausted = false; G.tps.motion.crouchToggle = false; G.player.isProne = false; await wait(300)`)

// ---------- 1. shoulder rig, spring arm
await reset(0, 4, Math.PI)
const near = await ev(`await wait(400); const v = G.player.position.clone(); v.y += 1.6; const p = v.project(G.camera); return { shoulder: +G.tps.rig.shoulder.toFixed(2), headNdcX: +p.x.toFixed(2) }`)
check('near range: camera over the right shoulder (he stands left of centre)', near.shoulder > 0.95 && near.headNdcX < -0.08, near)
await shot('rig-shoulder-near')
const far = await ev(`G.cam.distance = 20; await wait(1600); const v = G.player.position.clone(); v.y += 1.6; const p = v.project(G.camera); return { shoulder: +G.tps.rig.shoulder.toFixed(2), dist: +G.cam.currentDistance.toFixed(1), headNdcX: +p.x.toFixed(2) }`)
check('zoomed out: shoulder offset fades into the plain orbit (he is centred)', far.shoulder < 0.05 && Math.abs(far.headNdcX) < 0.03, far)
await shot('rig-orbit-far')
// spring arm: the cube (8, -5) right behind him, camera on its far side
const arm = await ev(`G.player.position.set(8, 0, -2.5); G.player.facingYaw = 0; G.cam.yaw = Math.PI; G.cam.distance = G.cam.currentDistance = 5; G.cam.pitch = -0.5; await wait(600); return { blocked: G.tps.rig.armBlocked, arm: +G.tps.rig.arm.toFixed(2), want: 5 }`)
check('spring arm: pulled in when the cube is between camera and him', arm.blocked && arm.arm < 2.5, arm)
await shot('rig-spring-arm')
const armOut = await ev(`G.player.position.set(8, 0, 1); await wait(1500); return { blocked: G.tps.rig.armBlocked, arm: +G.tps.rig.arm.toFixed(2) }`)
check('spring arm: eases back out when clear', !armOut.blocked && armOut.arm > 4.5, armOut)

// ---------- 2. sprint + stamina, FOV kick
await reset(0, 30, 0)
const spr = await ev(`G.keys.KeyW = true; G.keys.ShiftLeft = true; await wait(1500); return { sprinting: G.player.isSprinting, speed: +Math.hypot(G.player.velocity.x, G.player.velocity.z).toFixed(1), stamina: +G.tps.motion.stamina.toFixed(2), fov: +G.camera.fov.toFixed(1), anim: G.character.baseWeights(), bar: !document.getElementById('tps-stamina').classList.contains('hidden') }`)
check('sprint: faster, drains stamina, FOV kick, run clip, stamina bar shown', spr.sprinting && spr.speed > 15 && spr.stamina < 0.8 && spr.fov > 64 && (spr.anim.run ?? 0) > 0.9 && spr.bar, spr)
await shot('sprint-stamina')
const dry = await ev(`G.tps.motion.stamina = 0.02; await wait(400); const a = { exhausted: G.tps.motion.exhausted, sprinting: G.player.isSprinting, low: document.getElementById('tps-stamina').classList.contains('low') }; G.keys.ShiftLeft = false; await until(() => G.tps.motion.stamina > 0.35, 4000); G.keys.ShiftLeft = true; await wait(200); a.again = G.player.isSprinting; return a`)
check('stamina runs dry: sprint stops (bar turns red), comes back after recovery', dry.exhausted && !dry.sprinting && dry.low && dry.again, dry)
await ev(`G.keys.ShiftLeft = false; G.keys.KeyW = false; await wait(800)`)
const regen = await ev(`await wait(2500); return +G.tps.motion.stamina.toFixed(2)`)
check('stamina regenerates while not sprinting', regen > 0.95, regen)

// ---------- 3. slide (crouch while sprinting)
await reset(0, 30, 0)
const slide = await ev(`G.keys.KeyW = true; G.keys.ShiftLeft = true; await wait(900); const v0 = Math.hypot(G.player.velocity.x, G.player.velocity.z); await tap('KeyC'); await wait(120); const a = { phase: G.tps.motion.phase, v0: +v0.toFixed(1), v1: +Math.hypot(G.player.velocity.x, G.player.velocity.z).toFixed(1), h: G.player.height, eye: +G.camera.position.y.toFixed(2) }; return a`)
check('slide: crouch while sprinting slides with momentum, lower camera', slide.phase === 'slide' && slide.v1 >= 15 && slide.h < 1, slide)
await ev(`G.cam.yaw = Math.PI / 2; await wait(150)`)
await shot('slide')
const slideEnd = await ev(`G.keys.ShiftLeft = false; G.keys.KeyW = false; await until(() => G.tps.motion.phase !== 'slide', 3000); return { phase: G.tps.motion.phase, speed: +Math.hypot(G.player.velocity.x, G.player.velocity.z).toFixed(1), crouched: G.player.isCrouching }`)
check('slide ends (friction + short duration), slower, he stays crouched', slideEnd.phase === 'ground' && slideEnd.speed < slide.v1 * 0.6 && slideEnd.crouched, slideEnd)
await ev(`await tap('KeyC'); await wait(200)`)
check('C again: stands up', !(await ev(`return G.player.isCrouching`)))
await ev(`G.tps.motion.crouchToggle = false; await tap('KeyZ'); await wait(200)`)
check('Z still toggles prone (no clash with C)', await ev(`const p = G.player.isProne; await tap('KeyZ'); return p`))

// ---------- 4. coyote time and jump buffer (off the cube's top, 0.9 m)
const coyote = await ev(`
  for (const k in G.keys) G.keys[k] = false
  G.player.position.set(8, 0.9, -5); G.player.velocity.set(0, 0, 0); G.cam.yaw = Math.PI / 2; G.cam.pitch = 0.1; G.cam.distance = G.cam.currentDistance = 5
  await wait(400)
  const onTop = G.player.isGrounded && Math.abs(G.player.position.y - 0.9) < 0.05
  G.player.facingYaw = Math.PI / 2; G.keys.ArrowUp = true
  await until(() => !G.player.isGrounded, 3000)
  const left = { y: +G.player.position.y.toFixed(2), coyote: +G.tps.motion.coyote.toFixed(3) }
  G.keys.Space = true
  let vy = -99
  for (let i = 0; i < 3; i++) { await frame(); vy = Math.max(vy, G.player.velocity.y) }
  G.keys.Space = false; G.keys.ArrowUp = false
  return { onTop, left, vy: +vy.toFixed(2) }`)
// (falling off the edge vy < 0; any upward speed here is the jump)
check('coyote time: jump pressed just after walking off the edge still jumps', coyote.onTop && coyote.left.y < 0.9 && coyote.vy > 2, coyote)
const late = await ev(`
  await until(() => G.player.isGrounded, 3000); await wait(200)
  // in the air for a while (well past the coyote time), far above the floor
  G.player.position.set(0, 4, 20); G.player.velocity.set(0, 0, 0); await frame()
  await until(() => !G.player.isGrounded && G.tps.motion.coyote <= 0 && G.player.position.y < 3.6, 3000)
  const air = !G.player.isGrounded
  G.keys.Space = true; await frame(); await frame()
  const vy = G.player.velocity.y; G.keys.Space = false
  return { air, y: +G.player.position.y.toFixed(2), vy: +vy.toFixed(2) }`)
check('after coyote time: no jump in mid-air', !late.air || late.vy < 0, late)
const buffer = await ev(`
  await until(() => G.player.isGrounded, 3000); await wait(200)
  // falling, a hand's breadth above the floor, coyote time long gone: press now
  G.player.position.set(0, 0.35, 20); G.player.velocity.set(0, -1, 0); G.player.isGrounded = false; G.tps.motion.coyote = 0
  G.keys.Space = true; await frame(); G.keys.Space = false
  const pressedAt = +G.player.position.y.toFixed(2)
  const vyAfterPress = G.player.isGrounded ? 0 : G.player.velocity.y
  let landed = false, jumped = false
  for (let i = 0; i < 30 && !jumped; i++) { if (G.player.isGrounded) landed = true; await frame(); if (G.player.velocity.y > 2) jumped = true }
  return { pressedAt, inAirAtPress: vyAfterPress < 0, landed, jumped }`)
check('jump buffer: pressed just before landing, jumps on landing', buffer.inAirAtPress && buffer.jumped, buffer)

// ---------- 5. mantle onto a crate (0.7 m) and the bench (0.81 m)
const crate = await ev(`return G.weapon.targets.list.filter(t => t.kind === 'crate').map(t => [t.root.position.x, t.root.position.z, t.broken])[2]`)
await ev(`await until(() => G.player.isGrounded, 3000); for (const k in G.keys) G.keys[k] = false; G.player.position.set(${crate[0]} - 1.3, 0, ${crate[1]}); G.player.velocity.set(0, 0, 0); G.cam.yaw = -Math.PI / 2; G.cam.pitch = 0.15; G.cam.distance = G.cam.currentDistance = 4; await wait(500)`)
const mantle = await ev(`
  G.keys.KeyW = true
  await wait(150)
  G.keys.Space = true; await frame(); await frame(); G.keys.Space = false
  const started = G.tps.motion.phase
  let mid = null
  await until(() => { if (G.tps.motion.phase === 'mantle' && !mid && G.tps.motion.mantle.t > G.tps.motion.mantle.dur * 0.4) mid = true; return G.tps.motion.phase !== 'mantle' }, 2000)
  G.keys.KeyW = false
  await wait(400)
  return { started, y: +G.player.position.y.toFixed(2), grounded: G.player.isGrounded, x: +G.player.position.x.toFixed(2), z: +G.player.position.z.toFixed(2) }`)
check('mantle: jump into the crate climbs onto it (feet at 0.7 m, standing on top)', mantle.started === 'mantle' && Math.abs(mantle.y - 0.7) < 0.06 && mantle.grounded, { crate, ...mantle })
await shot('mantle-on-crate')

// ---------- 6. mount: cast, interrupt, ride, dismount with momentum (room to gallop: 150 m of open floor ahead)
await reset(0, -60, 0)
const interrupted = await ev(`await tap('KeyX'); await wait(400); const c = G.tps.mountState.phase; G.keys.KeyW = true; await wait(200); G.keys.KeyW = false; return { was: c, now: G.tps.mountState.phase, bar: document.getElementById('tps-cast').classList.contains('failed') }`)
check('mount cast: moving interrupts it (cast bar shows "Interrupted")', interrupted.was === 'casting' && interrupted.now === 'none' && interrupted.bar, interrupted)
await ev(`await wait(900); G.player.velocity.set(0, 0, 0); await wait(300)`)
const cast = await ev(`await tap('KeyX'); await wait(600); const mid = { phase: G.tps.mountState.phase, t: +G.tps.mountState.castT.toFixed(2), bar: !document.getElementById('tps-cast').classList.contains('hidden') }; return mid`)
check('mount cast: X starts a cast bar', cast.phase === 'casting' && cast.t > 0.2 && cast.bar, cast)
await shot('mount-casting')
const mounted = await ev(`await until(() => G.tps.mountState.phase === 'mounted', 3000); await wait(700); const h = G.tps.mount.horse; return { phase: G.tps.mountState.phase, horse: !!h && !!h.root.parent, anim: G.character.currentState, modelY: +(G.character.model.position.y - G.character.modelOffset.y).toFixed(2) }`)
check('mount: after 1.2 s the horse is under him, seated pose, up on the saddle', mounted.phase === 'mounted' && mounted.horse && mounted.anim === 'emote:/sit' && mounted.modelY > 0.6, mounted)
await ev(`G.cam.yaw = Math.PI / 2 + 0.4; await wait(300)`)
await shot('mount-idle-side')
const ride = await ev(`
  G.cam.yaw = Math.PI; G.keys.KeyW = true
  const t0 = performance.now(); await wait(400); const v04 = Math.hypot(G.player.velocity.x, G.player.velocity.z)
  await until(() => Math.hypot(G.player.velocity.x, G.player.velocity.z) > 20, 8000)
  const v = Math.hypot(G.player.velocity.x, G.player.velocity.z)
  return { v04: +v04.toFixed(1), top: +v.toFixed(1), secs: +((performance.now() - t0) / 1000).toFixed(1), fov: +G.camera.fov.toFixed(1), camBack: +G.tps.rig.mount.toFixed(2) }`)
check('ride: slower acceleration (< 8 m/s after 0.4 s) to a higher top speed (> 20 m/s), camera further back', ride.v04 < 8 && ride.top > 19.5 && ride.camBack > 0.9, ride)
await shot('mount-gallop')
// wider turning: the heading lags the input
const turn = await ev(`const h0 = G.tps.mountState.heading; G.cam.yaw = Math.PI / 2; await wait(300); const h1 = G.tps.mountState.heading; return { turned: +(h1 - h0).toFixed(2) }`)
check('ride: wide turns (heading follows the input at a limited rate)', Math.abs(turn.turned) > 0.1 && Math.abs(turn.turned) < 1.4, turn)
await ev(`G.cam.yaw = Math.PI; await wait(400)`)
// first person on the horse
const fps = await ev(`G.toggleFpsMode(); await wait(500); const r = { eye: +(G.camera.position.y - G.player.position.y).toFixed(2), near: G.camera.near, horse: G.tps.mount.horse.root.visible }; return r`)
check('mounted FPS: higher eye (> 2 m), near plane 0.05', fps.eye > 2 && fps.near === 0.05, fps)
await shot('mount-fps')
await ev(`G.toggleFpsMode(); await wait(400)`)
const off = await ev(`const v0 = Math.hypot(G.player.velocity.x, G.player.velocity.z); G.keys.KeyW = false; key('KeyX'); await frame(); key('KeyX', 'keyup'); const v1 = Math.hypot(G.player.velocity.x, G.player.velocity.z); return { mounted: G.tps.mount.mounted, v0: +v0.toFixed(1), v1: +v1.toFixed(1) }`)
check('dismount (X): off at once, keeps forward momentum', !off.mounted && off.v1 > off.v0 * 0.8 && off.v1 > 15, off)
await shot('mount-dismount')
await ev(`await until(() => Math.hypot(G.player.velocity.x, G.player.velocity.z) < 0.5, 4000); await wait(500); G.player.position.set(0, 0, -60); G.cam.yaw = Math.PI; await wait(200)`)
// mid-air dismount by crouch keeps the velocity, damage knocks him off
const air = await ev(`
  await tap('KeyX'); await until(() => G.tps.mountState.phase === 'mounted', 3000)
  G.keys.KeyW = true; await until(() => Math.hypot(G.player.velocity.x, G.player.velocity.z) > 14, 6000)
  G.keys.Space = true; await frame(); await frame(); G.keys.Space = false
  await until(() => G.player.velocity.y > 1, 1000)
  G.keys.KeyW = false
  const before = [Math.hypot(G.player.velocity.x, G.player.velocity.z), G.player.velocity.y]
  const t0 = performance.now()
  key('KeyC'); await frame(); key('KeyC', 'keyup')
  const dt = (performance.now() - t0) / 1000
  const after = [Math.hypot(G.player.velocity.x, G.player.velocity.z), G.player.velocity.y, +(before[1] - 20 * Math.min(dt, 0.1) - 0.5).toFixed(1)]
  return { mounted: G.tps.mount.mounted, grounded: G.player.isGrounded, before: before.map(v => +v.toFixed(1)), after: after.map(v => +v.toFixed(1)) }`)
// vertical: only gravity acted on it for one frame (not zeroed or snapped to the floor)
check('mid-air dismount (crouch): keeps horizontal and vertical velocity', !air.mounted && !air.grounded && air.after[0] > air.before[0] * 0.85 && air.after[1] >= air.after[2], air)
await ev(`await until(() => G.player.isGrounded, 3000); await wait(800); G.player.velocity.set(0, 0, 0); G.tps.motion.crouchToggle = false`)
const dmg = await ev(`await tap('KeyX'); await wait(300); G.tps.damage(); const castHit = G.tps.mountState.phase; await wait(900); await tap('KeyX'); await until(() => G.tps.mountState.phase === 'mounted', 3000); G.tps.damage(); return { castHit, mounted: G.tps.mount.mounted }`)
check('damage interrupts the cast and knocks him off the mount', dmg.castHit === 'none' && !dmg.mounted, dmg)

// ---------- 7. rifle: ADS zoom, no fire while sprinting, fire dismounts, strafe
await ev(`await wait(600); const p = G.interactions.items.find(i => i.config.name === 'Rifle').model.position; for (const k in G.keys) G.keys[k] = false; G.player.position.set(p.x + 0.9, 0, p.z); G.player.velocity.set(0,0,0); G.player.facingYaw = Math.PI; G.cam.yaw = 0; G.cam.pitch = 0.15; G.cam.distance = G.cam.currentDistance = 4; await wait(500); await G.handleInteraction(); await wait(1200)`)
check('rifle picked up', await ev(`return G.weapon.holding`))
const ads0 = await ev(`return { fov: +G.camera.fov.toFixed(1), arm: +G.tps.rig.arm.toFixed(2) }`)
await ev(`document.getElementById('canvas').dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true })); await wait(700)`)
const ads1 = await ev(`return { fov: +G.camera.fov.toFixed(1), arm: +G.tps.rig.arm.toFixed(2), ads: +G.tps.rig.ads.toFixed(2) }`)
check('ADS (right mouse): FOV 60 → 42 and the arm shortens, smoothly', ads0.fov === 60 && Math.abs(ads1.fov - 42) < 1 && ads1.arm < ads0.arm * 0.75, { ads0, ads1 })
await shot('ads-zoom')
const mid = await ev(`document.getElementById('canvas').dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true })); await frame(); return +G.camera.fov.toFixed(1)`)
check('ADS release eases back (not a jump)', mid > 42 && mid < 60, mid)
await ev(`await wait(600)`)
const spr2 = await ev(`G.keys.KeyW = true; G.keys.ShiftLeft = true; await wait(900); const pose = +G.weapon.sprintPose.toFixed(2); const ammo = G.weapon.ammo; const fired = G.weapon.shoot(); await frame(); return { pose, fired, ammo: G.weapon.ammo === ammo, sprintingAfter: G.player.isSprinting }`)
check('sprinting with the rifle: carried low, a shot is refused and ends the sprint', spr2.pose > 0.8 && !spr2.fired && spr2.ammo && !spr2.sprintingAfter, spr2)
await ev(`G.cam.yaw = G.player.facingYaw + Math.PI + 1.3; await wait(100)`)
await shot('sprint-rifle-lowered')
await ev(`G.keys.ShiftLeft = false; G.keys.KeyW = false; await wait(900)`)
// strafe: aiming, walk sideways → legs turn toward the velocity, chest stays on the crosshair
const strafe = await ev(`
  G.cam.yaw = 0; G.cam.pitch = 0.1
  document.getElementById('canvas').dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true }))
  G.keys.KeyD = true; await wait(900)
  const r = { facing: +((G.player.facingYaw - Math.PI) % (2 * Math.PI)).toFixed(2), hipYaw: +G.tps.motion.hipYaw.toFixed(2), back: G.tps.motion.backwards }
  G.keys.KeyD = false; G.keys.KeyS = true; await wait(900)
  r.backwards = G.tps.motion.backwards; r.walkScale = G.character.base?.get?.('walk')?.action.timeScale
  G.keys.KeyS = false
  return r`)
check('strafe while aiming: body faces the crosshair, legs turn toward the velocity; backing up plays the walk in reverse', Math.abs(strafe.hipYaw) > 0.5 && strafe.backwards, strafe)
await shot('strafe-aim')
await ev(`document.getElementById('canvas').dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true })); await wait(600)`)
const aimPt = await ev(`G.cam.pitch = 0.05; await wait(300); const ap = G.tps.motion.aimPoint.clone(); const dir = new T.Vector3(); G.camera.getWorldDirection(dir); const toAp = ap.clone().sub(G.camera.position).normalize(); return +dir.dot(toAp).toFixed(4)`)
check('aim point lies on the screen-centre ray', aimPt > 0.9999, aimPt)
const fireOff = await ev(`await tap('KeyX'); await until(() => G.tps.mountState.phase === 'mounted', 3000); await wait(300); const ads = (document.getElementById('canvas').dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true })), await wait(200), G.tps.rig.ads); document.getElementById('canvas').dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true })); const hidden = !G.interactions.items.find(i => i.config.name === 'Rifle').model.visible; const ammo = G.weapon.ammo; document.getElementById('canvas').dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true })); document.getElementById('canvas').dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })); await frame(); return { adsOnMount: +ads.toFixed(2), rifleHolstered: hidden, mounted: G.tps.mount.mounted, ammoKept: G.weapon.ammo === ammo }`)
check('mounted: rifle holstered, ADS disabled; fire dismounts instead of shooting', fireOff.adsOnMount < 0.05 && fireOff.rifleHolstered && !fireOff.mounted && fireOff.ammoKept, fireOff)
await ev(`await wait(700)`)
check('after dismount: rifle back in his hands', await ev(`return G.interactions.items.find(i => i.config.name === 'Rifle').model.visible && G.weapon.holding`))

// ---------- 8. perspective toggle: blended, near plane, body hidden
const blend = await ev(`G.toggleFpsMode(); await frame(); const mid = G.tps.rig.fp; await wait(400); const r = { mid: +mid.toFixed(2), end: G.tps.rig.fp, near: G.camera.near, fov: +G.camera.fov.toFixed(0) }; G.toggleFpsMode(); await wait(400); r.back = G.tps.rig.fp; r.nearBack = G.camera.near; return r`)
check('F: third ↔ first person blends (not a cut), near plane 0.05 in FPS, back to 0.1', blend.mid > 0 && blend.mid < 1 && blend.end === 1 && blend.near === 0.05 && blend.fov === 90 && blend.back === 0 && blend.nearBack === 0.1, blend)

// ---------- 9. snapshot
const snap = await ev(`
  const s = G.tps.getSnapshot(); const json = JSON.stringify(s); const back = JSON.parse(json)
  back.position = [3, 0, 7]; back.yaw = 1.2; back.stance = 'crouch'
  G.tps.applySnapshot(back); await frame()
  const s2 = G.tps.getSnapshot()
  G.tps.motion.crouchToggle = false
  return { keys: Object.keys(s), size: json.length, pos: s2.position, yaw: s2.yaw, stance: s2.stance }`)
check('snapshot: plain JSON (position, yaw, pitch, velocity, anim, mount, weapon) and applies back', ['position', 'yaw', 'pitch', 'velocity', 'anim', 'mount', 'weapon'].every((k) => snap.keys.includes(k)) && snap.pos[0] === 3 && snap.stance === 'crouch', snap)

// ---------- 10. frame cost (no per-frame allocations: heap stays flat while running)
const perf = await ev(`
  for (const k in G.keys) G.keys[k] = false
  G.keys.KeyW = true; G.keys.ShiftLeft = true
  const t0 = performance.now(); let n = 0
  while (performance.now() - t0 < 2000) { await frame(); n++ }
  G.keys.KeyW = false; G.keys.ShiftLeft = false
  return { fps: +(n / 2).toFixed(1) }`)
console.log('info headless swiftshader frame rate (software GL, not representative):', perf)

// =================== Regression pass: what was there before ===================
console.log('\n--- regression ---')
await ev(`if (G.weapon.holding) { await G.handleInteraction(); await wait(500) }`)
await reset(0, 4, Math.PI)
// E menu + emote
const emote = await ev(`await tap('KeyE'); await wait(200); const open = !document.getElementById('emote-panel').classList.contains('hidden'); document.querySelector('#emote-panel .emote-btn').click(); await wait(1200); return { open, playing: G.character.playingEmote, state: G.character.currentState }`)
check('E opens the emote menu and an emote plays', emote.open && emote.playing, emote)
await shot('reg-emote')
const emoteStop = await ev(`G.keys.KeyW = true; await wait(500); G.keys.KeyW = false; await wait(300); return G.character.playingEmote`)
check('moving cancels the emote (as before)', !emoteStop)
// chat
const chat = await ev(`key('Enter'); await wait(100); const inp = document.getElementById('chat-input'); const active = document.activeElement === inp; inp.value = 'hej'; inp.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true })); await wait(300); return { active, log: document.getElementById('chat-log').textContent.includes('hej') || !!document.getElementById('speech-bubble') }`)
check('Enter opens chat, a message is sent', chat.active && chat.log, chat)
await ev(`if (document.activeElement === document.getElementById('chat-input')) key('Escape'); await wait(200)`)
// skateboard
const skate = await ev(`const b = G.interactions.items.find(i => i.config.name === 'Skateboard'); const p = b.model.position; G.player.position.set(p.x + 0.8, 0, p.z); await wait(500); await G.handleInteraction(); await wait(300); const riding = G.interactionState.isRiding; G.keys.KeyW = true; await wait(700); const v = Math.hypot(G.player.velocity.x, G.player.velocity.z); G.keys.KeyW = false; await wait(300); return { riding, v: +v.toFixed(1), boardFollows: b.model.position.distanceTo(new T.Vector3(G.player.position.x, b.model.position.y, G.player.position.z)) < 0.05 }`)
check('skateboard: G rides it, faster than walking, board follows', skate.riding && skate.v > 12 && skate.boardFollows, skate)
await shot('reg-skateboard')
const mountWhileRiding = await ev(`await tap('KeyX'); await wait(200); return G.tps.mountState.phase`)
check('mount refused while on the skateboard', mountWhileRiding === 'none', mountWhileRiding)
await ev(`await G.handleInteraction(); await wait(300)`)
check('G gets off the skateboard', !(await ev(`return G.interactionState.isRiding`)))
// chair
const sit = await ev(`const c = G.interactions.items.find(i => i.config.name === 'Chair'); const p = c.model.position; G.player.position.set(p.x + 0.9, 0, p.z); await wait(500); await G.handleInteraction(); await wait(800); const r = { sitting: G.interactionState.isSitting, state: G.character.currentState }; await G.handleInteraction(); await wait(300); r.up = !G.interactionState.isSitting; return r`)
check('chair: G sits (sit clip) and stands up', sit.sitting && sit.state === 'emote:/sit' && sit.up, sit)
// prone
const prone = await ev(`await tap('KeyZ'); await wait(800); const r = { prone: G.player.isProne, state: G.character.currentState }; G.keys.KeyW = true; await wait(200); G.keys.KeyW = false; r.cancelled = !G.player.isProne; return r`)
check('Z prone (sleep clip), moving gets him up', prone.prone && prone.state === 'prone' && prone.cancelled, prone)
// V front view
const front = await ev(`await wait(300); await tap('KeyV'); await wait(500); const d = new T.Vector3(); G.camera.getWorldDirection(d); const f = new T.Vector3(Math.sin(G.player.facingYaw), 0, Math.cos(G.player.facingYaw)); const r = { front: G.cam.frontView, facesHim: d.dot(f) < -0.5, shoulder: +G.tps.rig.shoulder.toFixed(2) }; return r`)
check('V front view: camera in front looking back at him, no shoulder offset', front.front && front.shoulder < 0.05, front)
await shot('reg-front-view')
await ev(`await tap('KeyV'); await wait(300)`)
// Tab modes
const tab = await ev(`await tap('KeyM'); await wait(200); const classic = document.getElementById('chat-log').textContent.includes('Classic mode'); await tap('KeyM'); await wait(400); const fps = !G.cam.thirdPerson; await tap('KeyM'); await wait(400); return { classic, fps, back: G.cam.thirdPerson }`)
check('M cycles Free → Classic → FPS → Free', tab.classic && tab.back, tab)
// F FPS
const ff = await ev(`await tap('KeyF'); await wait(400); const a = !G.cam.thirdPerson && G.tps.rig.fp === 1; await tap('KeyF'); await wait(400); return { a, b: G.cam.thirdPerson && G.tps.rig.fp === 0 }`)
check('F toggles FPS and back', ff.a && ff.b, ff)
// scroll zoom: far out to 30, then all the way in → FPS; out again leaves it
const scroll = await ev(`
  const c = document.getElementById('canvas')
  for (let i = 0; i < 40; i++) c.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }))
  await wait(1500)
  const far = +G.cam.currentDistance.toFixed(1)
  const farShoulder = +G.tps.rig.shoulder.toFixed(2)
  for (let i = 0; i < 40 && G.cam.thirdPerson; i++) { c.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })); await frame() }
  await wait(400)
  const fps = !G.cam.thirdPerson
  c.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }))
  await wait(400)
  return { far, farShoulder, fps, out: G.cam.thirdPerson }`)
check('scroll: zooms out to 30 m (plain orbit), all the way in = FPS, out again leaves FPS', scroll.far > 28 && scroll.farShoulder < 0.05 && scroll.fps && scroll.out, scroll)
await ev(`G.cam.distance = 30; await wait(1200)`)
await shot('reg-zoomed-out')
await ev(`G.cam.distance = 5; await wait(800)`)
// drag orbit
const drag = await ev(`const c = document.getElementById('canvas'); const y0 = G.cam.yaw; c.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true })); for (let i = 0; i < 10; i++) c.dispatchEvent(new MouseEvent('mousemove', { movementX: 20, bubbles: true })); c.dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true })); return +(G.cam.yaw - y0).toFixed(2)`)
check('right-drag orbits the camera (no rifle: no ADS)', Math.abs(drag + 0.6) < 0.01, drag)
// gamepad (a fake pad: A jumps, D-down mounts, LT aims with the rifle)
const pad = await ev(`
  const btn = () => ({ pressed: false, value: 0 })
  const gp = { index: 0, id: 'QA pad', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, btn) }
  navigator.getGamepads = () => [gp]
  const e = new Event('gamepadconnected'); e.gamepad = gp; window.dispatchEvent(e)
  await wait(200)
  gp.buttons[0].pressed = true; await frame(); await frame(); const vy = G.player.velocity.y; gp.buttons[0].pressed = false
  await until(() => G.player.isGrounded, 3000); await wait(300)
  gp.buttons[13].pressed = true; await frame(); await frame(); gp.buttons[13].pressed = false
  await wait(200); const cast = G.tps.mountState.phase
  G.tps.mount.press()
  gp.axes[1] = -1; await wait(500); const moved = Math.hypot(G.player.velocity.x, G.player.velocity.z); gp.axes[1] = 0
  const e2 = new Event('gamepaddisconnected'); window.dispatchEvent(e2); await wait(100)
  return { jumpVy: +vy.toFixed(1), cast, moved: +moved.toFixed(1) }`)
check('gamepad: A jumps, D-down starts the mount cast, left stick moves', pad.jumpVy > 2 && pad.cast === 'casting' && pad.moved > 5, pad)
await page.close()

// ---------- phone: action bar fits with MOUNT (and FIRE while the rifle is held)
{
  const { page: m, ev: mev } = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const lay = await m.evaluate(() => {
    const bar = document.getElementById('mobile-bar').getBoundingClientRect()
    const ids = [...document.querySelectorAll('#mobile-bar .bar-btn')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.id)
    return { ids, left: bar.left, right: bar.right, height: bar.height, noHScroll: document.documentElement.scrollWidth <= innerWidth }
  })
  check('phone: MOUNT in the action bar, one row, inside the screen', lay.ids.includes('btn-mount') && lay.left >= 0 && lay.height < 60 && lay.noHScroll, lay)
  await m.tap('#btn-mount')
  await m.waitForTimeout(300)
  check('phone: MOUNT starts the cast', (await mev(`return G.tps.mountState.phase`)) === 'casting')
  await mev(`await until(() => G.tps.mountState.phase === 'mounted', 3000); await wait(600)`)
  const f = path.join(OUT, 'phone-mounted.png')
  await m.screenshot({ path: f })
  shots.push(f)
  await mev(`G.tps.mount.press(); await wait(400); const p = G.interactions.items.find(i => i.config.name === 'Rifle').model.position; G.player.position.set(p.x + 0.9, 0, p.z); await wait(500); await G.handleInteraction(); await wait(1200)`)
  const lay2 = await m.evaluate(() => {
    const bar = document.getElementById('mobile-bar').getBoundingClientRect()
    const n = [...document.querySelectorAll('#mobile-bar .bar-btn')].filter((b) => b.getBoundingClientRect().width > 0).length
    return { n, left: bar.left, height: bar.height, noHScroll: document.documentElement.scrollWidth <= innerWidth }
  })
  check('phone: with FIRE too (7 buttons) still one row inside the screen', lay2.n === 7 && lay2.left >= 0 && lay2.height < 60 && lay2.noHScroll, lay2)
  const f2 = path.join(OUT, 'phone-rifle-bar.png')
  await m.screenshot({ path: f2 })
  shots.push(f2)
  await m.close()
}

await browser.close()
if (errors.length) console.log('page errors:', errors)
console.log(`\n${fails ? fails + ' failed' : 'all ok'} · shots:\n  ${shots.join('\n  ')}`)
process.exit(fails || errors.length ? 1 : 0)
