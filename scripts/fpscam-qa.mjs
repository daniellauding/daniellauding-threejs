// QA for switching camera modes (one shared view direction, as in Fortnite/PUBG):
// F, scroll in/out and the 1P/3P button keep the direction the view had, only the
// camera moves and he turns to it; the mouse (and touch) turns the way it moves in
// every mode; right-drag at shoulder range is AIM, not an orbit (the far orbit is as
// before); Alt is a free look that leaves body and aim alone and glides back.
//
//   npm run build && npx vite preview --port 4872 &
//   SCENE_URL=http://localhost:4872/?test=1 node scripts/fpscam-qa.mjs   → qa/fpscam/*.png
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:5173/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/fpscam')
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const errors = []
let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

async function openPage(opts) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...opts })
  p.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
  p.on('console', (m) => { if (m.type() === 'error' && !/pointer lock/i.test(m.text())) errors.push(m.text()) })
  await p.goto(URL_, { timeout: 120000 })
  await p.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
  return p
}
// a touch-capable page (sections 1–9 include touch swipes); section 10 opens a mouse-only one
let page = await openPage({ hasTouch: true })

// helpers in the page: key taps, synthetic mouse (movementX/Y as pointer-locked look gets them),
// the camera's view yaw/pitch, and angle differences
const PRE = `
  const G = window.__game, T = G.THREE, C = G.renderer.domElement
  const wait = (ms) => new Promise(r => setTimeout(r, ms))
  const frame = () => new Promise(r => requestAnimationFrame(() => r()))
  const key = (code, type = 'keydown') => document.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }))
  const tap = async (code) => { key(code); await frame(); key(code, 'keyup') }
  const mouse = (type, o = {}) => C.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 640, clientY: 400, ...o }))
  const move = async (dx, dy = 0, buttons = 0, steps = 10) => { for (let i = 0; i < steps; i++) { mouse('mousemove', { movementX: dx / steps, movementY: dy / steps, buttons, altKey: !!(G.keys.AltLeft || G.keys.AltRight) }); await frame() } }
  const drag = async (button, dx, dy = 0) => { mouse('mousedown', { button }); await move(dx, dy, button === 2 ? 2 : 1); mouse('mouseup', { button }) }
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
  const view = () => { const d = G.camera.getWorldDirection(new T.Vector3()); return { yaw: Math.atan2(d.x, d.z), pitch: Math.asin(d.y) } }
  const r2 = (v) => +v.toFixed(2)
  const until = async (fn, ms = 4000) => { const t0 = performance.now(); while (!fn()) { if (performance.now() - t0 > ms) return false; await frame() } return true }
`
const ev = (code) => page.evaluate(`(async () => { ${PRE} ${code} })()`)
const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })

await ev(`await wait(1500)`)
/** Third person, standing still, facing `yaw`, camera behind him */
const reset = (yaw = 0) => ev(`
  if (G.tps.mount.mounted) G.tps.mount.dismount()
  for (const k in G.keys) G.keys[k] = false
  key('AltLeft', 'keyup')
  // leave first person the way the game does
  for (let i = 0; i < 3 && (G.cam.thirdPerson === false); i++) { G.toggleFpsMode(); await wait(50) }
  G.player.position.set(0, 0, 30); G.player.velocity.set(0, 0, 0)
  G.player.facingYaw = ${yaw}; G.cam.yaw = ${yaw} + Math.PI; G.cam.pitch = 0.3; G.cam.frontView = false
  G.cam.distance = G.cam.currentDistance = 5
  await wait(400)`)

/** Orbit 180° round him with a right-drag (0.003 rad per px) */
const ORBIT = Math.round(Math.PI / 0.003)

// ---------- 1. F after a right-drag orbit: the view keeps its direction, he turns to it
await reset(0)
const orb = await ev(`G.cam.distance = G.cam.currentDistance = 20; await wait(300); await drag(2, ${ORBIT}, -60); G.cam.distance = 5; await wait(900); const v = view(); return { heading: r2(G.player.facingYaw), viewYaw: r2(v.yaw), off: r2(Math.abs(wrap(v.yaw - G.player.facingYaw))) }`)
check('setup: far right-drag orbited the camera round to his face', orb.off > 2.5, orb)
await shot('1-orbit-front')
const f1 = await ev(`
  const a = view(), m0 = G.character.model.rotation.y
  window.__orbit0 = { d: G.cam.distance, p: G.cam.pitch }
  key('KeyF')
  // the switch itself does not set his rotation; the model turns there frame by frame
  // (character.setRotation, ~0.1 s at 60 fps; the headless renderer runs at ~13 fps)
  const early = r2(Math.abs(wrap(G.character.model.rotation.y - m0)))
  await frame(); key('KeyF', 'keyup')
  let dev = 0
  for (let i = 0; i < 20; i++) { await frame(); const b = view(); dev = Math.max(dev, Math.abs(wrap(b.yaw - a.yaw)), Math.abs(b.pitch - a.pitch)) }
  await wait(400); const b = view()
  return { fps: !G.cam.thirdPerson, dYaw: r2(Math.abs(wrap(b.yaw - a.yaw))), dPitch: r2(Math.abs(b.pitch - a.pitch)), maxDevDuringBlend: r2(dev), bodyEarly: early, bodyEnd: r2(Math.abs(wrap(G.character.model.rotation.y - (G.cam.yaw + Math.PI)))), viewVsHeading: r2(Math.abs(wrap(b.yaw - G.player.facingYaw))) }`)
check('F (3P → 1P): view direction kept (yaw and pitch before ≈ after)', f1.fps && f1.dYaw < 0.03 && f1.dPitch < 0.03, f1)
check('F (3P → 1P): the view does not swing while the camera moves in', f1.maxDevDuringBlend < 0.05, f1)
check('F (3P → 1P): his body turns to the view (eased by the model, not snapped by the switch)', f1.bodyEarly < 0.01 && f1.bodyEnd < 0.1 && f1.viewVsHeading < 0.1, f1)
await shot('1-fps-after-orbit')

// ---------- 2. in first person the mouse turns the way it moves, body and aim follow
const turn = await ev(`const a = view(); await move(150, 0); await wait(100); const b = view(); const d = wrap(b.yaw - a.yaw); const ry = wrap(G.player.facingYaw - b.yaw); return { dYaw: r2(d), bodyVsView: r2(Math.abs(ry)) }`)
// view yaw grows to the left (yaw = atan2(x, z)), so turning right makes it smaller
check('FPS: mouse right turns the view right', turn.dYaw < -0.3, turn)
check('FPS: body follows the view', turn.bodyVsView < 0.1, turn)
const up = await ev(`const a = view(); await move(0, -100); await wait(100); const b = view(); await move(0, 100); return { dPitch: r2(b.pitch - a.pitch) }`)
check('FPS: mouse up looks up', up.dPitch > 0.2, up)
const rdrag = await ev(`const a = view(); await drag(2, 150, 0); await wait(100); const b = view(); return { dYaw: r2(wrap(b.yaw - a.yaw)), bodyVsView: r2(Math.abs(wrap(G.player.facingYaw - b.yaw))) }`)
check('FPS: right-drag turns the same way and as much as a plain move (no orbit, no inversion)', Math.abs(rdrag.dYaw - turn.dYaw) < 0.08 && rdrag.bodyVsView < 0.1, { rdrag, plain: turn.dYaw })

// ---------- 3. Alt free look in first person: look behind, body and aim stay, glides back on release
const alt = await ev(`
  const h0 = G.player.facingYaw, y0 = G.cam.yaw, v0 = view(), aim0 = G.tps.motion.aimPoint.clone()
  key('AltLeft'); await frame()
  await move(${ORBIT}, 0, 0, 20); await wait(150)
  const v1 = view()
  const during = { lookOff: r2(Math.abs(wrap(v1.yaw - v0.yaw))), body: r2(Math.abs(wrap(G.player.facingYaw - h0))), aim: r2(Math.abs(wrap(G.cam.yaw - y0))), aimPointMoved: r2(G.tps.motion.aimPoint.distanceTo(aim0)) }
  key('AltLeft', 'keyup'); await wait(60)
  const mid = r2(Math.abs(wrap(view().yaw - v0.yaw)))
  await wait(1500)
  const end = r2(Math.abs(wrap(view().yaw - v0.yaw)))
  return { ...during, mid, end }`)
check('Alt in FPS: free look reaches behind him', alt.lookOff > 2.5, alt)
check('Alt in FPS: body, aim and the aim point stay while looking around', alt.body < 0.1 && alt.aim < 0.1 && alt.aimPointMoved < 0.5, alt)
check('Alt released: the view glides back (not a snap) and ends on the aim', alt.mid > 0.2 && alt.end < 0.05, alt)
await shot('3-fps-after-alt')

// ---------- 4. back to third person: same view direction, camera behind him
const back = await ev(`await move(0, 150); await wait(50); const a = view(); await tap('KeyF'); await wait(700); const b = view(); const o = window.__orbit0; return { third: G.cam.thirdPerson, dYaw: r2(Math.abs(wrap(b.yaw - a.yaw))), behind: r2(Math.abs(wrap(G.cam.yaw - (G.player.facingYaw + Math.PI)))), dist: r2(G.cam.distance), dist0: r2(o.d), orbitPitch: r2(G.cam.pitch), orbitPitch0: r2(o.p) }`)
check('F (1P → 3P): yaw kept (the shared aim), orbit distance and height back to where they were', back.third && back.dYaw < 0.03 && Math.abs(back.dist - back.dist0) < 0.05 && Math.abs(back.orbitPitch - back.orbitPitch0) < 0.02, back)
check('F (1P → 3P): the camera sits behind him', back.behind < 0.1, back)
const tpTurn = await ev(`const a = view(); await drag(0, 150, 0); await wait(100); return { dYaw: r2(wrap(view().yaw - a.yaw)) }`)
check('3P after switching back: left-drag right turns the view right (not inverted)', tpTurn.dYaw < -0.3, tpTurn)
await shot('4-tps-back')

// ---------- 4b. zoomed out, into first person and out again: back at the same distance
await reset(0)
// one scroll gesture: the events come back to back, as from a wheel (a loaded headless
// page can stretch even a 10 ms timer past a second, which would split the gesture)
const wheel = (dy, n) => `for (let i = 0; i < ${n}; i++) C.dispatchEvent(new WheelEvent('wheel', { deltaY: ${dy}, bubbles: true, cancelable: true }))`
const mem = await ev(`
  ${wheel(120, 13)}; await wait(300); const d0 = G.cam.distance, p0 = G.cam.pitch
  await tap('KeyF'); await wait(400); const fps = !G.cam.thirdPerson; await tap('KeyF'); await wait(400)
  const viaF = { fps, d0: r2(d0), d: r2(G.cam.distance), cur: r2(G.cam.currentDistance), dp: r2(G.cam.pitch - p0) }
  await wait(500)
  ${wheel(-120, 5)}; await wait(1500); const d1 = G.cam.distance
  ${wheel(-120, 30)}; await wait(300); const fps2 = !G.cam.thirdPerson
  ${wheel(120, 1)}; await wait(400)
  const viaScroll = { fps: fps2, d1: r2(d1), d: r2(G.cam.distance) }
  return { viaF, viaScroll }`)
check('zoomed out (far orbit) → F → F: same distance and height as before', mem.viaF.fps && mem.viaF.d0 > 15 && Math.abs(mem.viaF.d - mem.viaF.d0) < 0.05 && Math.abs(mem.viaF.dp) < 0.02, mem)
check('scroll in from a distance → first person → scroll out: back at that distance', mem.viaScroll.fps && mem.viaScroll.d1 > 8 && Math.abs(mem.viaScroll.d - mem.viaScroll.d1) < 0.7, mem)

// ---------- 5. scroll in to FPS after an orbit
await reset(Math.PI / 2)
const sc = await ev(`await drag(0, ${Math.round(ORBIT / 2)}, 0); await wait(300); let a = view()
  // (the orbit's own view tilts a little as it zooms in: compare with the last third-person frame)
  for (let i = 0; i < 40 && G.cam.thirdPerson; i++) { a = view(); C.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true })); await frame() }
  await wait(500); const b = view(); return { fps: !G.cam.thirdPerson, dYaw: r2(Math.abs(wrap(b.yaw - a.yaw))), dPitch: r2(Math.abs(b.pitch - a.pitch)), body: r2(Math.abs(wrap(G.player.facingYaw - b.yaw))) }`)
check('scroll in after orbit: view direction kept, he turns to it', sc.fps && sc.dYaw < 0.03 && sc.dPitch < 0.05 && sc.body < 0.1, sc)
const scTurn = await ev(`const a = view(); await move(150, 0); await wait(100); return { dYaw: r2(wrap(view().yaw - a.yaw)) }`)
check('scroll-in FPS (no pointer lock): mouse right turns right', scTurn.dYaw < -0.3, scTurn)
const scOut = await ev(`const a = view(); C.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })); await wait(600); const b = view(); return { third: G.cam.thirdPerson, dYaw: r2(Math.abs(wrap(b.yaw - a.yaw))), behind: r2(Math.abs(wrap(G.cam.yaw - (G.player.facingYaw + Math.PI)))) }`)
check('scroll out of FPS: third person, same direction, behind him', scOut.third && scOut.dYaw < 0.03 && scOut.behind < 0.1, scOut)

// ---------- 6. the 1P/3P button path (toggleFpsMode) after an orbit
await reset(-1)
const btn = await ev(`await drag(0, ${ORBIT}, 0); await wait(300); const a = view(); G.toggleFpsMode(); await wait(500); const b = view(); const r = { fps: !G.cam.thirdPerson, dYaw: r2(Math.abs(wrap(b.yaw - a.yaw))) }; G.toggleFpsMode(); await wait(500); const c = view(); r.backYaw = r2(Math.abs(wrap(c.yaw - b.yaw))); r.thirdBehind = r2(Math.abs(wrap(G.cam.yaw - (G.player.facingYaw + Math.PI)))); return r`)
check('1P/3P toggle after orbit: direction kept both ways, back to third behind him', btn.fps && btn.dYaw < 0.03 && btn.backYaw < 0.03 && btn.thirdBehind < 0.1, btn)

// ---------- 6b. right-drag in third person (shoulder range) = AIM, not orbit; far orbit as before
await reset(0)
const rAim = await ev(`
  const a = view(), fov0 = G.camera.fov
  mouse('mousedown', { button: 2 }); await move(300, 0, 2); await wait(400)
  const b = view()
  const r = { ads: r2(G.tps.rig.ads), fovDrop: r2(fov0 - G.camera.fov), dYaw: r2(wrap(b.yaw - a.yaw)), bodyVsView: r2(Math.abs(wrap(G.character.model.rotation.y - (G.cam.yaw + Math.PI)))) }
  mouse('mouseup', { button: 2 }); await wait(400); r.adsAfter = r2(G.tps.rig.ads); return r`)
check('3P shoulder range: right-drag zooms in (AIM) and he turns with the view (no orbit round him)', rAim.ads > 0.9 && rAim.fovDrop > 10 && rAim.bodyVsView < 0.1 && rAim.adsAfter < 0.05, rAim)
check('3P AIM: mouse right turns the view right', rAim.dYaw < -0.3, rAim)
const far = await ev(`G.cam.distance = G.cam.currentDistance = 20; await wait(400); const a = view(), h0 = G.player.facingYaw; await drag(2, 300, 0); await wait(200); return { ads: r2(G.tps.rig.ads), dYaw: r2(wrap(view().yaw - a.yaw)), body: r2(Math.abs(wrap(G.player.facingYaw - h0))) }`)
check('3P far orbit: right-drag still orbits (no zoom, body stays)', far.ads < 0.05 && far.dYaw < -0.3 && far.body < 0.01, far)

// ---------- 7. classic mode (M): right-drag turns him to face away from the camera, as in WoW
await reset(0)
const cl = await ev(`await tap('KeyM'); await wait(100); await drag(2, 300, 0); await wait(200); const v = view(); const r = { body: r2(G.player.facingYaw), viewYaw: r2(v.yaw), off: r2(Math.abs(wrap(G.player.facingYaw - v.yaw))) }; await tap('KeyM'); await wait(300); if (!G.cam.thirdPerson) { G.toggleFpsMode(); await wait(100) } return r`)
check('classic mode: right-drag turns him to face where the camera looks (not towards it)', cl.off < 0.15, cl)

// ---------- 8. third person keeps its orbit feel (regression)
await reset(0)
const tp = await ev(`const a = view(); await drag(0, 150, 0); const b = view(); const p0 = G.cam.pitch; await drag(0, 0, 100); return { dYaw: r2(wrap(b.yaw - a.yaw)), dPitch: r2(G.cam.pitch - p0), body: r2(G.player.facingYaw) }`)
check('third person: left-drag right orbits the view right, drag down raises the camera, body stays', tp.dYaw < -0.3 && tp.dPitch > 0.2 && Math.abs(tp.body) < 0.01, tp)
const tpAlt = await ev(`const y0 = G.cam.yaw; key('AltLeft'); await frame(); const locked = document.pointerLockElement === C; await move(300, 0); const r = { locked, aimSame: Math.abs(G.cam.yaw - y0) < 1e-6 }; key('AltLeft', 'keyup'); return r`)
check('third person: Alt does not turn the orbit/aim', tpAlt.aimSame, tpAlt)

// ---------- 9. touch look in first person: swipe down looks down, as in third person
await reset(0)
const touch = await ev(`
  G.toggleFpsMode(); await wait(400)
  const t = (id, x, y) => new Touch({ identifier: id, target: C, clientX: x, clientY: y })
  const fire = (type, x, y) => { const tt = t(7, x, y); C.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [tt], targetTouches: type === 'touchend' ? [] : [tt], changedTouches: [tt] })) }
  const a = view()
  fire('touchstart', 600, 300); for (let i = 1; i <= 10; i++) { fire('touchmove', 600, 300 + i * 10); await frame() } fire('touchend', 600, 400)
  await wait(100); const b = view()
  fire('touchstart', 600, 300); for (let i = 1; i <= 10; i++) { fire('touchmove', 600 + i * 15, 300); await frame() } fire('touchend', 750, 300)
  await wait(100); const c = view()
  G.toggleFpsMode(); await wait(300)
  return { dPitch: r2(b.pitch - a.pitch), dYaw: r2(wrap(c.yaw - b.yaw)) }`)
check('touch FPS: swipe down tilts the view down (same as in third person)', touch.dPitch < -0.1, touch)
check('touch FPS: swipe right turns right', touch.dYaw < -0.3, touch)

// ---------- 10. pointer lock, right-click menu, fullscreen (the browser APIs are stubbed: headless cannot lock)
await page.close()
page = await openPage({})
await ev(`await wait(1500)`)
await reset(0)
await ev(`
  window.__lockCalls = []
  C.requestPointerLock = (o) => { window.__lockCalls.push(o ?? null); return Promise.resolve() }
  let fakeLock = null
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => fakeLock })
  window.__setLock = (on) => { fakeLock = on ? C : null; document.dispatchEvent(new Event('pointerlockchange')) }
  window.__fsCalls = 0
  document.documentElement.requestFullscreen = () => { window.__fsCalls++; return Promise.resolve() }
  document.exitPointerLock = () => window.__setLock(false)`)
const realClick = async (button = 'left') => { await page.mouse.click(640, 420, { button }); await page.waitForTimeout(150) }
{
  const rifle = `G.interactions.items.find((i) => i.config.name === 'Rifle')`
  await ev(`const p = ${rifle}.model.position; G.player.position.set(p.x + 0.9, 0, p.z); G.player.facingYaw = Math.PI; G.cam.yaw = 0; G.cam.distance = G.cam.currentDistance = 5; await wait(400); await G.handleInteraction(); await wait(1200); G.player.position.set(0, 0, 30); await wait(300)`)
  const near = await ev(`window.__lockCalls.length = 0; return { holding: G.weapon.holding, ammo: G.weapon.ammo }`)
  await realClick()
  const nearR = await ev(`return { calls: window.__lockCalls.length, raw: window.__lockCalls[0]?.unadjustedMovement === true, ammo: G.weapon.ammo }`)
  check('shoulder range: a click on the view asks for the pointer lock (raw mouse) and still fires', near.holding && nearR.calls >= 1 && nearR.raw && nearR.ammo === near.ammo - 1, { near, nearR })
  await ev(`window.__setLock(true); await wait(1200)`) // past the rifle's cooldown
  await realClick()
  const shot = await ev(`return { ammo: G.weapon.ammo }`)
  check('captured: the next click fires', shot.ammo === near.ammo - 2, shot)
  const look = await ev(`const a = view(); await move(150, 0); await wait(100); return { dYaw: r2(wrap(view().yaw - a.yaw)) }`)
  check('captured in third person: the mouse looks without a button held, right turns right', look.dYaw < -0.15, look)
  // Esc: the browser takes the lock away → click to play
  const esc = await ev(`window.__setLock(false); await wait(150); const o = document.getElementById('play-overlay'); return { shown: !!o && !o.classList.contains('hidden'), text: o?.textContent }`)
  check('Esc released the mouse: "Click to play" is shown', esc.shown, esc)
  const ammo0 = await ev(`window.__lockCalls.length = 0; return G.weapon.ammo`)
  await realClick()
  const re = await ev(`return { calls: window.__lockCalls.length, ammo: G.weapon.ammo }`)
  check('"Click to play": the click captures the mouse again and does not fire', re.calls >= 1 && re.ammo === ammo0, re)
  await ev(`window.__setLock(true); await wait(150)`)
  const swap = await ev(`await tap('Digit1'); await wait(200); await tap('KeyF'); await wait(300); const a = document.pointerLockElement === C; await tap('KeyF'); await wait(300); return { keptThroughWeaponAndMode: a && document.pointerLockElement === C }`)
  check('the lock stays through a weapon switch and 3P ↔ 1P', swap.keptThroughWeaponAndMode, swap)
  const far = await ev(`for (let i = 0; i < 12; i++) { C.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })); await frame() } await wait(200); const released = document.pointerLockElement === null; window.__lockCalls.length = 0; return { released, dist: r2(G.cam.distance) }`)
  await realClick()
  const farR = await ev(`await wait(100); const o = document.getElementById('play-overlay'); return { calls: window.__lockCalls.length, overlay: !o.classList.contains('hidden') }`)
  check('far orbit: zooming out lets the mouse go, a click there does not capture it, no overlay', far.released && farR.calls === 0 && !farR.overlay, { far, farR })
  const menu = await ev(`G.cam.distance = G.cam.currentDistance = 5; await wait(200); window.__setLock(true); key('Escape'); await wait(200); const r = { released: document.pointerLockElement === null, menu: !document.getElementById('game-menu').classList.contains('hidden') }; key('Escape'); await wait(200); return r`)
  check('Esc menu open: the mouse is released for the menu', menu.released && menu.menu, menu)
  // right button: never the browser's context menu
  const ctx = await ev(`let prevented = null; const h = (e) => { prevented = e.defaultPrevented }; window.addEventListener('contextmenu', h); const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }); C.dispatchEvent(e); window.removeEventListener('contextmenu', h); return { prevented }`)
  check('right-click on the view: no browser context menu', ctx.prevented === true, ctx)
  // fullscreen: button top right, Esc-menu entry, Shift+Enter (chat stays shut)
  const fs = await ev(`const b = document.getElementById('fullscreen-btn'); if (!b) return { button: false }; const r = b.getBoundingClientRect(); b.click(); await wait(50); const viaBtn = window.__fsCalls; const mb = document.querySelector('#game-menu [data-action="fullscreen"]'); document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })); await wait(100); return { button: true, label: b.getAttribute('aria-label'), topRight: r.top < 60 && r.right > innerWidth - 60, viaBtn, viaKeys: window.__fsCalls - viaBtn, menuEntry: !!mb && !mb.hidden, chat: document.getElementById('chat-input').classList.contains('active') }`)
  check('fullscreen: button top right and in the Esc menu; button and Shift+Enter call requestFullscreen; chat stays shut', fs.button && fs.topRight && fs.viaBtn === 1 && fs.viaKeys === 1 && fs.menuEntry && !fs.chat, fs)
  await ev(`window.__setLock(false)`)

  // ---------- 11. Tab = scoreboard (held), M = camera mode, Esc menu "Game" section
  await reset(0)
  const tab = await ev(`
    const t0 = G.cam.thirdPerson, log0 = document.getElementById('chat-log').textContent.length
    const down = new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab', bubbles: true, cancelable: true })
    document.dispatchEvent(down)
    const ok = await until(() => { const s = document.getElementById('mp-score'); return s && !s.classList.contains('hidden') }, 8000)
    const s = document.getElementById('mp-score')
    const rows = s ? s.textContent : ''
    document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Tab', key: 'Tab', bubbles: true }))
    await wait(200)
    return { prevented: down.defaultPrevented, shown: ok, hasYou: rows.includes('You'), hidden: !!s && s.classList.contains('hidden'), modeSame: G.cam.thirdPerson === t0, noModeMsg: !document.getElementById('chat-log').textContent.slice(log0).includes('mode') }`)
  check('Tab held: scoreboard (him, no bots yet) shown; released: hidden; no focus jump, camera mode unchanged', tab.prevented && tab.shown && tab.hasYou && tab.hidden && tab.modeSame && tab.noModeMsg, tab)
  const mKey = await ev(`await tap('KeyM'); await wait(200); const classic = document.getElementById('chat-log').textContent.includes('Classic mode'); await tap('KeyM'); await wait(300); const fps = !G.cam.thirdPerson; await tap('KeyM'); await wait(300); return { classic, fps, back: G.cam.thirdPerson }`)
  check('M cycles the camera mode (Free → Classic → FPS → Free)', mKey.classic && mKey.fps && mKey.back, mKey)
  const game = await ev(`
    key('Escape'); await wait(200)
    const q = (a) => document.querySelector('#game-menu [data-action="' + a + '"]')
    const has = !!q('respawn') && !!q('bot-add') && !!q('bot-clear')
    await until(() => /Bots: 0/.test(q('bot-add').textContent), 8000)
    const l0 = q('bot-add').textContent
    q('bot-add').click(); await until(() => /Bots: 1/.test(q('bot-add').textContent), 8000)
    q('bot-add').click(); await until(() => /Bots: 2/.test(q('bot-add').textContent), 8000)
    const l2 = q('bot-add').textContent, n2 = G.bots ? null : null
    q('bot-clear').click(); await until(() => /Bots: 0/.test(q('bot-add').textContent), 8000)
    const l3 = q('bot-add').textContent, clearOff = q('bot-clear').disabled
    G.player.position.set(40, 0, 40); G.arsenal.health.hp = 35; G.weapon.ammo = 2
    q('respawn').click(); await wait(300)
    const p = G.player.position
    return { has, l0, l2, l3, clearOff, menuClosed: document.getElementById('game-menu').classList.contains('hidden'), pos: [r2(p.x), r2(p.z)], hp: G.arsenal.health.hp, ammo: G.weapon.ammo, behind: r2(Math.abs(wrap(G.cam.yaw - (G.player.facingYaw + Math.PI)))) }`)
  check('Esc menu: Respawn, Add bot, Remove bots are there', game.has, game)
  check('Esc menu: Add bot counts up (Bots: 0 → 1 → 2), Remove bots back to 0', /Bots: 0/.test(game.l0) && /Bots: 2/.test(game.l2) && /Bots: 0/.test(game.l3) && game.clearOff, game)
  check('Esc menu: Respawn puts him at the spawn, full health and ammo, camera behind, menu closed', game.menuClosed && Math.hypot(game.pos[0], game.pos[1]) < 1 && game.hp === 100 && game.ammo === 10 && game.behind < 0.05, game)

  // a touch screen gets neither the lock nor the button (mobile unchanged; the button is there but hidden)
  const tp = await openPage({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  const mob = await tp.evaluate(`(async () => { const C = window.__game.renderer.domElement; let calls = 0; C.requestPointerLock = () => { calls++; return Promise.resolve() }; C.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true })); return { calls, button: !!document.getElementById('fullscreen-btn') && !document.getElementById('fullscreen-btn').hidden, overlay: !!document.querySelector('#play-overlay:not(.hidden)') } })()`)
  check('touch screen: no pointer lock, no fullscreen button, no overlay', mob.calls === 0 && !mob.button && !mob.overlay, mob)
  await tp.close()
}

check('no page errors', errors.length === 0, errors.slice(0, 5))
await browser.close()
console.log(fails ? `\n${fails} FAIL` : '\nall ok')
process.exit(fails ? 1 : 0)
