// QA for the main scene (index.html): sizes next to the character, picking up and
// throwing props, collisions (cube blocks, ball rolls away), first-person look.
// Real-time (the scene has its own loop), so steps wait wall-clock time.
//
//   npm run dev && node scripts/scene-qa.mjs   → test-output/scene/*.png + sheet.png
//   env: SCENE_URL (default http://localhost:5173/?test=1)
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:5173/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'test-output/scene')
fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
// pointer lock is refused headless (FPS is then driven with a held button)
page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
await page.goto(URL_)
await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
const ev = (code) => page.evaluate(`(async () => { const G = window.__game, T = G.THREE; const wait = (ms) => new Promise(r => setTimeout(r, ms)); ${code} })()`)
const shots = []
let fails = 0
const shot = async (name, label) => {
  const f = path.join(OUT, `${String(shots.length).padStart(2, '0')}-${name}.png`)
  await page.screenshot({ path: f })
  shots.push([f, label])
}
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}
/** Put him somewhere, facing yaw, camera behind him at distance d */
const place = (x, z, yaw, d = 4.5, pitch = 0.25) =>
  ev(`G.player.position.set(${x}, 0, ${z}); G.player.velocity.set(0, 0, 0); G.player.facingYaw = ${yaw}; G.cam.yaw = ${yaw} + Math.PI; G.cam.pitch = ${pitch}; G.cam.distance = G.cam.currentDistance = ${d}; G.cam.thirdPerson = true; await wait(400)`)
const item = (name) => `G.interactions.items.find((i) => i.config.name === '${name}')`

// ---- sizes: him next to each object
await place(0, 4, Math.PI, 14, 0.35)
await ev('await wait(1500)') // first frames (shadows, textures) settle
await shot('overview', 'Översikt: alla objekt i skala mot gubben')
for (const [label, x, z] of [['Kub', 8, -5], ['Stol', 5, -3], ['Skateboard', 0, -10], ['Gevär', -3, -6], ['Klot', -7, -2], ['Ring', -1, 3], ['Kon', 3, -7], ['Oktaeder', -4, -18], ['Pelare', 12, -15]]) {
  await place(x + 1.3, z + 0.6, -Math.PI / 2, 4, 0.2)
  await ev(`G.cam.yaw = 0.35; await wait(300)`)
  await shot(`size-${label.toLowerCase().replace(/[^a-z]/g, '')}`, `${label} bredvid gubben`)
}

// ---- pick up three things, throw one
for (const [name, label] of [['Ball', 'Klot'], ['Cone', 'Kon'], ['Rifle', 'Gevär']]) {
  await ev(`const it = ${item(name)}; const p = it.model.position; G.player.position.set(p.x + 0.9, 0, p.z); G.player.facingYaw = -Math.PI / 2; G.cam.yaw = 0.6; G.cam.distance = G.cam.currentDistance = 3.2; G.cam.pitch = 0.2; await wait(500)`)
  const prompt = await page.evaluate(() => { const p = document.getElementById('interact-prompt'); return p.className === 'hidden' ? '' : p.textContent })
  check(`${name}: prompt near it`, /pick up/i.test(prompt), prompt)
  await ev('await G.handleInteraction(); await wait(700)')
  check(`${name}: picked up (in hand)`, await ev(`return ${item(name)}.isActive && G.interactions.activeItem === ${item(name)}`))
  await shot(`hold-${name.toLowerCase()}`, `Håller ${label}`)
  if (name === 'Ball') {
    await ev(`G.throwHeld(); await wait(250)`)
    await shot('throw-ball', 'Kastar klotet')
    await ev('await wait(2500)')
    const b = await ev(`const p = ${item('Ball')}.model.position; return [p.x, p.y, p.z, G.player.position.x, G.player.position.z]`)
    check('ball thrown: lands away from him, on the floor', Math.hypot(b[0] - b[3], b[2] - b[4]) > 2 && Math.abs(b[1] - 0.25) < 0.05, b)
  } else {
    await ev('await G.handleInteraction(); await wait(1200)')
    check(`${name}: dropped`, !(await ev(`return ${item(name)}.isActive`)))
  }
}

// ---- collision: walk into the cube (blocked), into the ball (it rolls away)
await place(8, -2.5, Math.PI, 4.5, 0.3)
await ev(`G.keys['ArrowUp'] = true; await wait(1600); G.keys['ArrowUp'] = false; await wait(300)`)
const pc = await ev('return [G.player.position.x, G.player.position.z]')
check('walking into the cube: stops outside it', Math.hypot(pc[0] - 8, pc[1] + 5) > 0.75, pc)
await shot('collide-cube', 'Går in i kuben: stannar utanför')
await ev(`const b = ${item('Ball')}.model; b.position.set(-7, 0.25, -2); G.props[0].vel.set(0, 0, 0); await wait(200)`)
await place(-7, 0.5, Math.PI, 4.5, 0.3)
// still the ball where it was put (it may have been rolling from the throw)
await ev(`const b = ${item('Ball')}.model; b.position.set(-7, 0.25, -2); G.props[0].vel.set(0, 0, 0); await wait(100)`)
await ev(`G.keys['ArrowUp'] = true; await wait(900); G.keys['ArrowUp'] = false`)
await shot('kick-ball', 'Går in i klotet: det rullar iväg')
await ev('await wait(1200)')
const bz = await ev(`return ${item('Ball')}.model.position.z`)
check('walking into the ball: it rolls away', bz < -3.5, bz)

// ---- first person: mouse up = look up, ±85°
await place(0, 6, Math.PI, 4.5, 0.25)
await ev(`G.toggleFpsMode(); await wait(300)`)
const look = async (dy) => {
  await page.mouse.move(640, 400)
  await page.mouse.down()
  for (let i = 0; i < 10; i++) await page.mouse.move(640, 400 + (dy * (i + 1)) / 10)
  await page.mouse.up()
  return ev('const v = new T.Vector3(); G.camera.getWorldDirection(v); await wait(150); return +v.y.toFixed(3)')
}
// pointer lock is not available headless: drive with a held button (same handler)
await ev(`const c = document.getElementById('canvas'); c.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true })); for (let i = 0; i < 20; i++) c.dispatchEvent(new MouseEvent('mousemove', { movementY: -40, bubbles: true })); c.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })); await wait(300)`)
const up = await ev('const v = new T.Vector3(); G.camera.getWorldDirection(v); return [+v.y.toFixed(3), G.cam.pitch]')
check('FPS: mouse up → look up, limited to 85°', up[0] > 0.95 && up[1] <= 1.4836, up)
await shot('fps-up', 'FPS: tittar upp (85°)')
await ev(`const c = document.getElementById('canvas'); c.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true })); for (let i = 0; i < 40; i++) c.dispatchEvent(new MouseEvent('mousemove', { movementY: 40, bubbles: true })); c.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })); await wait(300)`)
const down = await ev('const v = new T.Vector3(); G.camera.getWorldDirection(v); return [+v.y.toFixed(3), G.cam.pitch]')
check('FPS: mouse down → look down, limited to -85°', down[0] < -0.95 && down[1] >= -1.4836, down)
await shot('fps-down', 'FPS: tittar ner (-85°)')
await ev(`const c = document.getElementById('canvas'); c.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true })); for (let i = 0; i < 11; i++) c.dispatchEvent(new MouseEvent('mousemove', { movementY: -40, bubbles: true })); c.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })); await wait(300)`)
await shot('fps-level', 'FPS: rakt fram')
await ev(`G.toggleFpsMode(); await wait(300)`)
check('back in third person: orbit pitch within its old range', await ev('return G.cam.pitch >= -Math.PI / 6 - 1e-6 && G.cam.pitch <= Math.PI / 2.2 + 1e-6'), await ev('return G.cam.pitch'))

// ---- zoomed all the way in (first person by scroll): mouse up = look up there too
await ev(`G.cam.distance = G.cam.currentDistance = 1.5; G.cam.thirdPerson = false; G.cam.pitch = 0; const c = document.getElementById('canvas'); c.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true })); for (let i = 0; i < 5; i++) c.dispatchEvent(new MouseEvent('mousemove', { movementY: -30, bubbles: true })); c.dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true })); await wait(300)`)
check('zoomed-in first person: mouse up → look up (not inverted)', (await ev('const v = new T.Vector3(); G.camera.getWorldDirection(v); return v.y')) > 0.3)

// ---- contact sheet
{
  const p2 = await browser.newPage({ viewport: { width: 1500, height: 200 } })
  const img = (f) => `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`
  await p2.setContent(`<body style="margin:0;padding:8px;font:13px system-ui;display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${shots.map(([f, l]) => `<figure style="margin:0"><img style="width:100%;display:block" src="${img(f)}"><figcaption>${path.basename(f, '.png')} · ${l}</figcaption></figure>`).join('')}</body>`)
  await p2.screenshot({ path: path.join(OUT, 'sheet.png'), fullPage: true })
}
await browser.close()
if (errors.length) console.log('page errors:', errors)
console.log(`\n${fails ? fails + ' failed' : 'all ok'} · ${shots.length} shots → ${OUT}/sheet.png`)
process.exit(fails || errors.length ? 1 : 0)
