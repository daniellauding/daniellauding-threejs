// QA: nothing keeps walking on its own. A key whose key-up the page never sees (pointer lock or
// fullscreen changed, focus lost, tab hidden), a touch stick held when the UI switches to the
// mouse, and a resting or slightly drifting gamepad must all leave him standing still.
//
//   npm run build && npx vite preview --port 4831 &
//   SCENE_URL=http://localhost:4831/?test=1 node scripts/stuck-input-qa.mjs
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
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, hasTouch: true })
page.setDefaultTimeout(600000)
const errors = []
page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
await page.goto(URL_)
await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 300000 })
const ev = (code) => page.evaluate(`(async () => {
  const G = window.__game
  const frame = () => new Promise(r => requestAnimationFrame(() => r()))
  const game = async (s) => { let t = 0, last = performance.now(); while (t < s) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now } }
  const speed = () => +Math.hypot(G.player.velocity.x, G.player.velocity.z).toFixed(2)
  ${code}
})()`)
const reset = () => ev(`for (const k in G.keys) G.keys[k] = false; G.player.position.set(0, 0, 0); G.player.velocity.set(0, 0, 0); await game(0.5)`)
await page.mouse.move(800, 450); await page.mouse.move(820, 460)

// ---- a W whose key-up never comes, then each event that may eat it
for (const [name, fire] of [
  ['pointer lock change', `document.dispatchEvent(new Event('pointerlockchange'))`],
  ['fullscreen change', `document.dispatchEvent(new Event('fullscreenchange'))`],
  ['focus lost (Alt-Tab)', `window.dispatchEvent(new Event('blur'))`],
  ['tab hidden', `Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden`],
]) {
  await reset()
  const r = await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w' })); await game(0.6); const walking = speed()
    ${fire}; await game(0.8); return { walking, after: speed() }`)
  check(`W held, then ${name} (no key-up): he stops`, r.walking > 3 && r.after < 0.3, r)
}

// ---- the touch stick held, then the mouse takes over (the touch UI hides; its touchend is lost)
await reset()
const cdp = await page.context().newCDPSession(page)
await page.touchscreen.tap(1200, 500)
await page.waitForTimeout(300)
const zone = await ev(`const z = document.getElementById('joystick-base').getBoundingClientRect(); return { x: z.left + z.width / 2, y: z.top + z.height / 2, touchUi: document.documentElement.classList.contains('touch-ui') }`)
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: zone.x, y: zone.y, id: 7 }] })
await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: zone.x, y: zone.y - 60, id: 7 }] })
const pushing = await ev(`await game(0.6); return { speed: speed(), active: !!G.tps }`)
await page.mouse.move(700, 400); await page.mouse.move(740, 420)
const stick = await ev(`await game(0.8); return { speed: speed(), touchUi: document.documentElement.classList.contains('touch-ui') }`)
await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => {})
check('touch stick held, then the mouse moves: the touch UI goes and he stops', zone.touchUi && pushing.speed > 2 && !stick.touchUi && stick.speed < 0.3, { zone, pushing, stick })

// ---- a gamepad lying on the desk with a stick resting at 0.15, then one that drifts to 0.18
await reset()
const pad = await ev(`
  const gp = { index: 0, id: 'Xbox test pad', connected: true, axes: [0.15, -0.15, 0.1, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }
  window.__pad = gp
  navigator.getGamepads = () => [gp]
  const e = new Event('gamepadconnected'); e.gamepad = gp; window.dispatchEvent(e)
  await game(1); const resting = speed()
  gp.axes[1] = -0.18; await game(1); const drift = speed()
  gp.axes[1] = -0.9; await game(0.8); const pushed = speed()
  gp.axes[1] = 0; gp.axes[0] = 0.18; await game(1); const back = speed()
  return { resting, drift, pushed, back }`)
check('gamepad resting at 0.15: he stands still', pad.resting < 0.3, pad)
check('gamepad drifting to 0.18 before anyone touched it: still', pad.drift < 0.3, pad)
check('the stick pushed: he walks (the pad works)', pad.pushed > 3, pad)
check('stick let go to a 0.18 drift: he stops (deadzone 0.2)', pad.back < 0.3, pad)

check('no page errors', errors.length === 0, errors.slice(0, 3))
console.log(fails ? `${fails} FAILED` : 'all ok')
await browser.close()
process.exit(fails ? 1 : 0)
