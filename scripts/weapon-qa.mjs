// QA for the rifle (src/weapon): hold pose in third person, FPS viewmodel, shots
// (beam, ammo, reload), targets breaking and coming back, drop/pick-up still fine.
//
//   npm run build && npx vite preview --port 4791 &
//   SCENE_URL=http://localhost:4791/?test=1 node scripts/weapon-qa.mjs   → qa/*.png
//
// The beam and the fragments only live a fraction of a second, and headless
// software GL renders slowly, so those two shots freeze the effect update for the
// moment of the screenshot (the frame itself is real).
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:5173/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa')
const PREFIX = process.env.PREFIX ?? 'after'
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
page.on('console', (m) => { if (m.type() === 'error' && !/pointer lock/i.test(m.text())) errors.push(m.text()) })
await page.goto(URL_)
await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
const ev = (code) => page.evaluate(`(async () => { const G = window.__game, T = G.THREE; const wait = (ms) => new Promise(r => setTimeout(r, ms)); ${code} })()`)
let fails = 0
const shots = []
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}
const shot = async (name) => {
  const f = path.join(OUT, `${PREFIX}-${name}.png`)
  await page.screenshot({ path: f })
  shots.push(f)
}
const rifle = `G.interactions.items.find((i) => i.config.name === 'Rifle')`

// ---- pick up the rifle
await ev(`const p = ${rifle}.model.position; G.player.position.set(p.x + 0.9, 0, p.z); G.player.facingYaw = Math.PI; G.cam.yaw = 0; G.cam.distance = G.cam.currentDistance = 3.2; G.cam.pitch = 0.15; await wait(500); await G.handleInteraction(); await wait(1200)`)
check('rifle picked up', await ev(`return G.weapon.holding`))
check('ammo HUD visible', await ev(`return !document.getElementById('weapon-ammo').classList.contains('hidden')`))

// geometry check: barrel along his facing, rifle near the right hand, left hand near the forend
const pose = async (foreX = -0.1) => ev(`
  const m = ${rifle}.model; m.updateWorldMatrix(true, true)
  const q = new T.Quaternion(); m.getWorldQuaternion(q)
  const barrel = new T.Vector3(-1, 0, 0).applyQuaternion(q)
  const yaw = G.character.model.rotation.y, fwd = new T.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
  const s = m.getWorldScale(new T.Vector3()).x
  const at = (x, y, z = 0) => m.localToWorld(new T.Vector3(x / s, y / s, z / s))
  const bone = (n) => { let b; G.character.model.traverse(o => { if (o.name === n) b = o }); return b.getWorldPosition(new T.Vector3()) }
  const flat = barrel.clone().setY(0).normalize()
  return { barrelDotFacing: +flat.dot(fwd).toFixed(3), barrelY: +barrel.y.toFixed(2), rightHandToGrip: +bone('RightHand').distanceTo(at(0.30, -0.05, -0.05)).toFixed(3), leftHandToFore: +bone('LeftHand').distanceTo(at(${foreX}, -0.07, 0.06)).toFixed(3), buttToShoulder: +bone('RightArm').distanceTo(at(0.5, 0)).toFixed(3), leftReach: +bone('LeftArm').distanceTo(at(-0.1, -0.07)).toFixed(3), leftArmLen: +(bone('LeftArm').distanceTo(bone('LeftForeArm')) + bone('LeftForeArm').distanceTo(bone('LeftHand'))).toFixed(3) }`)
const low = await pose(-0.03)
check('low ready: barrel points forward (across the body a little) and down', low.barrelDotFacing > 0.85 && low.barrelY < -0.2, low)
check('low ready: hands on the rifle (wrists within 8 cm of grip / forend)', low.rightHandToGrip < 0.08 && low.leftHandToFore < 0.08, low)
await shot('tp-hold-side')
await ev(`G.cam.yaw = G.player.facingYaw + Math.PI + 1.6; G.cam.pitch = 0.1; await wait(600)`)
await shot('tp-hold-right')
await ev(`G.cam.yaw = G.player.facingYaw + Math.PI - 1.3; G.cam.pitch = 0.1; await wait(600)`)
await shot('tp-hold-left')
// right mouse held = aim: rifle shouldered (he turns to the crosshair, seen from behind)
await ev(`document.getElementById('canvas').dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true })); G.cam.yaw = G.player.facingYaw + Math.PI + 0.35; await wait(900)`)
const aimPose = await pose()
check('aiming (right mouse): butt at the shoulder, barrel level and forward', aimPose.buttToShoulder < 0.15 && Math.abs(aimPose.barrelY) < 0.35 && aimPose.barrelDotFacing > 0.95, aimPose)
const headNdc = await ev(`let h; G.character.model.traverse(o => { if (o.name === 'Head') h = o }); return h.getWorldPosition(new T.Vector3()).project(G.camera).toArray().slice(0, 2).map(v => +v.toFixed(2))`)
check('aiming in third person: his head is not under the crosshair', Math.hypot(headNdc[0], headNdc[1]) > 0.25, headNdc)
await shot('tp-aim-behind')
await ev(`document.getElementById('canvas').dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true })); await wait(600)`)
// side view of the shouldered rifle: keep it raised and stop him turning to the camera (test only)
await ev(`G.weapon.sinceShot = -100; G.weapon._fc = G.weapon.facesCamera; G.weapon.facesCamera = () => false; G.cam.yaw = G.player.facingYaw + Math.PI + 1.45; G.cam.pitch = 0.05; G.cam.distance = G.cam.currentDistance = 2.6; await wait(900)`)
await shot('tp-shouldered-side')
await ev(`G.weapon.facesCamera = G.weapon._fc; G.weapon.sinceShot = 99; await wait(300)`)

// ---- third person shot at the crates: he turns to the crosshair, shoulders it
await ev(`G.player.position.set(-6.2, 0, -7.5); G.player.velocity.set(0,0,0); G.player.facingYaw = 0; const t = G.weapon.targets.list[0].root.position; G.cam.yaw = Math.atan2(G.player.position.x - t.x, G.player.position.z - t.z); G.cam.pitch = 0.05; G.cam.distance = G.cam.currentDistance = 3.2; await wait(700)`)
const before = await ev(`return G.weapon.ammo`)
const tpHit = await ev(`
  const crate = G.weapon.targets.list.find(t => t.kind === 'crate')
  const c = crate.root.position.clone(); c.y = 0.35
  // steer the orbit until the screen centre ray goes through the crate
  const cur = new T.Vector3()
  for (let i = 0; i < 12; i++) {
    G.camera.getWorldDirection(cur)
    const want = c.clone().sub(G.camera.position).normalize()
    G.cam.yaw += Math.atan2(-want.x, -want.z) - Math.atan2(-cur.x, -cur.z)
    G.cam.pitch -= Math.asin(want.y) - Math.asin(cur.y)
    await wait(150)
  }
  const fired = G.weapon.shoot()
  return { fired, broken: crate.broken, pitch: +G.cam.pitch.toFixed(2) }`)
check('third person: shot fired', tpHit.fired, tpHit)
check('ammo went down by one', (await ev(`return G.weapon.ammo`)) === before - 1)
const raised = await pose()
check('after the shot: rifle shouldered (butt near the shoulder), hands on it', raised.buttToShoulder < 0.2 && raised.rightHandToGrip < 0.08 && raised.leftHandToFore < 0.08, raised)
await ev(`G.weapon.effects.update = () => {}; G.weapon.targets._u = G.weapon.targets.update; G.weapon.targets.update = () => {}; await wait(250)`)
await shot('tp-beam')
await ev(`delete G.weapon.effects.update; await wait(100)`)
// fragments mid-air
await ev(`G.weapon.targets.update = G.weapon.targets._u; await wait(260); G.weapon.targets.update = () => {}; await wait(200)`)
await shot('tp-crate-breaking')
await ev(`G.weapon.targets.update = G.weapon.targets._u`)
check('crate broke on the hit', tpHit.broken, tpHit)

// ---- FPS: viewmodel + beam + bottle
await ev(`G.player.position.set(-4.6, 0, -9.5); G.player.velocity.set(0,0,0); G.cam.yaw = 0; G.toggleFpsMode(); await wait(600)`)
check('FPS: world rifle hidden, viewmodel shown', await ev(`return !${rifle}.model.visible && G.weapon['vm'].visible`))
const cross = await ev(`const r = document.getElementById('weapon-crosshair').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, getComputedStyle(document.getElementById('weapon-crosshair')).display]`)
check('crosshair centred on the screen', Math.abs(cross[0] - 640) < 1 && Math.abs(cross[1] - 400) < 1 && cross[2] === 'block', cross)
await shot('fps-viewmodel')
// aim at the middle bottle
const fpsHit = await ev(`
  const b = G.weapon.targets.list.filter(t => t.kind === 'bottle')[1]
  await wait(4500) // let earlier broken targets respawn
  const p = b.root.position.clone(); p.y += 0.12
  const e = G.camera.position.clone()
  const d = p.sub(e).normalize()
  G.cam.yaw = Math.atan2(-d.x, -d.z); G.cam.pitch = Math.asin(d.y)
  await wait(300)
  const ok = G.weapon.shoot()
  return { ok, broken: b.broken }`)
check('FPS: shot at the bottle breaks it', fpsHit.ok && fpsHit.broken, fpsHit)
await ev(`G.weapon.effects.update = () => {}; G.weapon.targets.update = () => {}; await wait(200)`)
await shot('fps-beam')
await ev(`delete G.weapon.effects.update; G.weapon.targets.update = G.weapon.targets._u; await wait(100)`)
// aim down sights
await ev(`G.camera.fov = 30; G.camera.updateProjectionMatrix()`)
await page.mouse.move(640, 400)
await ev(`document.getElementById('canvas').dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true })); await wait(700)`)
await shot('fps-aim')
await ev(`document.getElementById('canvas').dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true })); await wait(400)`)

// ---- empty the magazine → auto reload; R reloads too
await ev(`for (let i = 0; i < 80 && G.weapon.ammo > 0 && !G.weapon.reloading; i++) { G.weapon.shoot(); await wait(150) }`)
const r1 = await ev(`return { ammo: G.weapon.ammo, reloading: G.weapon.reloading }`)
check('empty magazine: reloads by itself', r1.reloading || r1.ammo === 10, r1)
await ev(`await wait(300)`)
await shot('fps-reloading')
await ev(`for (let i = 0; i < 40 && G.weapon.reloading; i++) await wait(150)`)
check('after reload: full magazine', (await ev(`return G.weapon.ammo`)) === 10)
await ev(`G.weapon.shoot(); await wait(500); document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR' })); await wait(50); document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR' })); await wait(80)`)
check('R starts a reload', await ev(`return G.weapon.reloading`))
check('no shot while reloading', !(await ev(`return G.weapon.shoot()`)))
await ev(`for (let i = 0; i < 40 && G.weapon.reloading; i++) await wait(150)`)

// ---- targets come back
const back = await ev(`for (let i = 0; i < 80 && G.weapon.targets.list.some(t => t.broken); i++) await wait(150); return G.weapon.targets.list.every(t => !t.broken)`)
check('broken targets respawn', back)

// ---- drop in FPS: the rifle is visible on the floor again, HUD gone
await ev(`await G.handleInteraction(); await wait(400)`)
check('dropped in FPS: rifle back in the world, visible', await ev(`return !${rifle}.isActive && ${rifle}.model.visible && !G.weapon['vm'].visible`))
check('ammo HUD hidden after drop', await ev(`return document.getElementById('weapon-ammo').classList.contains('hidden')`))
await ev(`G.toggleFpsMode(); await wait(300)`)

// ---- the ball is still thrown with a click (the old carry path)
await ev(`const b = G.interactions.items.find(i => i.config.name === 'Ball'); const p = b.model.position; G.player.position.set(p.x + 0.9, 0, p.z); await wait(400); await G.handleInteraction(); await wait(400)`)
check('ball picked up', await ev(`return G.interactions.activeItem?.config.name === 'Ball'`))
await page.mouse.click(640, 400)
await ev(`await wait(300)`)
check('click throws the ball (no rifle shot)', await ev(`return !G.interactions.activeItem`))

// ---- phone: FIRE button in the action bar, ammo panel above it
{
  const m = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  m.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
  await m.goto(URL_)
  await m.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
  await m.evaluate(`(async () => { const G = window.__game; const wait = (ms) => new Promise(r => setTimeout(r, ms)); const p = G.interactions.items.find(i => i.config.name === 'Rifle').model.position; G.player.position.set(p.x + 0.9, 0, p.z); G.player.facingYaw = Math.PI; G.cam.yaw = 0.4; await wait(500); await G.handleInteraction(); await wait(1200) })()`)
  const lay = await m.evaluate(() => {
    const r = (id) => document.getElementById(id).getBoundingClientRect()
    const fire = r('btn-fire'), ammo = r('weapon-ammo'), bar = r('mobile-bar')
    return { fireShown: fire.width > 0, ammoAboveBar: ammo.bottom <= bar.top, ammoInside: ammo.right <= innerWidth && ammo.left >= 0, noHScroll: document.documentElement.scrollWidth <= innerWidth }
  })
  check('phone: FIRE button shown, ammo panel above the bar, no sideways scroll', lay.fireShown && lay.ammoAboveBar && lay.ammoInside && lay.noHScroll, lay)
  await m.tap('#btn-fire')
  await m.waitForTimeout(150)
  check('phone: FIRE fires', (await m.evaluate(() => window.__game.weapon.ammo)) === 9)
  const f = path.join(OUT, `${PREFIX}-phone-hold.png`)
  await m.screenshot({ path: f })
  shots.push(f)
  await m.close()
}

await browser.close()
if (errors.length) console.log('page errors:', errors)
console.log(`\n${fails ? fails + ' failed' : 'all ok'} · shots:\n  ${shots.join('\n  ')}`)
process.exit(fails || errors.length ? 1 : 0)
