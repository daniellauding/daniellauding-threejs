// QA: W walks exactly where you look. First person: along the view; third person: along the
// camera's yaw. After turning, strafing, Alt free look, zooming out and switching 3P ↔ 1P
// (and after a focus loss that ate the Alt key-up) the walk and the view stay within 2°.
//
//   npm run build && npx vite preview --port 4831 &
//   SCENE_URL=http://localhost:4831/?test=1 node scripts/walk-dir-qa.mjs
//   env: SCENE_URL, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import os from 'node:os'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:4831/?test=1'

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.setDefaultTimeout(600000)
const errors = []
page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
await page.goto(URL_)
await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 300000 })
const ev = (code) => page.evaluate(`(async () => {
  const G = window.__game, T = G.THREE
  const frame = () => new Promise(r => requestAnimationFrame(() => r()))
  const game = async (s) => { let t = 0, last = performance.now(); while (t < s) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now } }
  const C = document.getElementById('canvas')
  const move = async (dx, dy, alt = false, n = 10) => { for (let i = 0; i < n; i++) { C.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: dx / n, movementY: dy / n, altKey: alt })); await frame() } }
  ${code}
})()`)

// headless cannot lock: a stub that says locked, so the mouse looks as in a real game
await ev(`let lockEl = null
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => lockEl })
  C.requestPointerLock = () => { lockEl = C; document.dispatchEvent(new Event('pointerlockchange')); return Promise.resolve() }
  document.exitPointerLock = () => { lockEl = null; document.dispatchEvent(new Event('pointerlockchange')) }
  G.player.position.set(0, 0, 0); G.cam.distance = G.cam.currentDistance = 3; await game(0.5)`)

/** Hold W for 2 s of game time; the angle (°) between the walk and the view (1P) or the camera yaw (3P) */
async function walk() {
  await page.keyboard.down('w')
  const r = await ev(`await game(2)
    const v = G.player.velocity; const walk = Math.atan2(v.x, v.z)
    let look
    if (G.cam.thirdPerson) look = Math.atan2(-Math.sin(G.cam.yaw), -Math.cos(G.cam.yaw))
    else { const d = new T.Vector3(); G.camera.getWorldDirection(d); look = Math.atan2(d.x, d.z) }
    let a = walk - look; a = Math.atan2(Math.sin(a), Math.cos(a))
    return { deg: +(Math.abs(a) * 180 / Math.PI).toFixed(2), speed: +Math.hypot(v.x, v.z).toFixed(1), tp: G.cam.thirdPerson }`)
  await page.keyboard.up('w')
  await ev(`await game(0.5)`)
  return r
}

// ---- 3P: turn, strafe, Alt free look, zoom out, then into first person
await ev(`await move(300, 40); await game(0.2)`)
await page.keyboard.down('a'); await ev(`await game(1)`); await page.keyboard.up('a')
await page.keyboard.down('Alt'); await ev(`await move(-500, 60, true); await game(0.2)`); await page.keyboard.up('Alt')
await ev(`for (let i = 0; i < 4; i++) { C.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })); await frame() } await game(0.3)`)
const tp = await walk()
check('3P after turning, strafing, Alt look and zooming out: W along the camera yaw (< 2°)', tp.tp && tp.deg < 2 && tp.speed > 3, tp)
await page.keyboard.press('f'); await ev(`await game(0.6)`)
const fp = await walk()
check('3P → 1P: W along the view (< 2°)', !fp.tp && fp.deg < 2 && fp.speed > 3, fp)

// ---- 1P: turn, Alt look, strafe, then back to third person
await ev(`await move(-250, 0); await game(0.2)`)
await page.keyboard.down('Alt'); await ev(`await move(400, 0, true); await game(0.2)`); await page.keyboard.up('Alt')
await page.keyboard.down('d'); await ev(`await game(1)`); await page.keyboard.up('d')
const fp2 = await walk()
check('1P after Alt look and strafing: W along the view (< 2°)', !fp2.tp && fp2.deg < 2, fp2)
await page.keyboard.press('f'); await ev(`await game(0.6)`)
const tp2 = await walk()
check('1P → 3P: W along the camera yaw (< 2°)', tp2.tp && tp2.deg < 2, tp2)

// ---- Alt-Tab: the Alt key-up never arrives (focus gone), then the mouse and W in first person
await page.keyboard.press('f'); await ev(`await game(0.6)`)
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'AltLeft', key: 'Alt', altKey: true })); await move(200, 0, true); window.dispatchEvent(new Event('blur')); await game(0.3)
  await move(-300, 0); await game(0.4)`)
const fp3 = await walk()
check('focus lost while Alt was down: the mouse turns the view again and W follows it (< 2°)', !fp3.tp && fp3.deg < 2, fp3)
// the same without a blur: the next move without Alt held ends the free look
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'AltLeft', key: 'Alt', altKey: true })); await move(200, 0, true); await move(-300, 0); await game(0.4)`)
const fp4 = await walk()
check('Alt key-up missed (no blur): a move without Alt ends the free look, W follows the view (< 2°)', !fp4.tp && fp4.deg < 2, fp4)

check('no page errors', errors.length === 0, errors.slice(0, 3))
console.log(fails ? `${fails} FAILED` : 'all ok')
await browser.close()
process.exit(fails ? 1 : 0)
