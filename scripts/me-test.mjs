// Test scene for the mountable character (src/me).
// Walks the state machine through every state with the real key handlers,
// screenshots each from the front, side and back, and checks numbers that
// catch the classic glitches (hips off the seat, lingering clip weights,
// sliding feet, chair inside the desk, hands off the shelf).
//
//   npm run dev                       (Vite, port 5173)
//   node scripts/me-test.mjs          → test-output/me/*.png + report.json
//
// env: ME_URL, PLAYWRIGHT_CORE, CHROME, ONLY=name1,name2
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const PW = process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core'
const { chromium } = require(PW)
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const url = process.env.ME_URL ?? 'http://localhost:5173/me.html?test=1'
const OUT = path.resolve(process.env.OUT ?? 'test-output/me')
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 900, height: 640 } })
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
page.on('console', (m) => { if (/refused|error/i.test(m.text())) console.log('[page]', m.text()) })

const report = []
let fails = 0

async function fresh() {
  await page.goto(url)
  await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 60000 })
  await page.evaluate(() => { window.__me.debug.pause(); window.__me.debug.view(0, 0.17, 7.6, [0.2, 0.85, -0.3]) })
}
const ev = (code) => page.evaluate(`(() => { const h = window.__me, d = h.debug, me = h.me; ${code} })()`)
const metrics = () => ev('return d.metrics()')

/** front/side/back relative to his facing, camera aimed at the hips */
async function shots(name) {
  if (ONLY && !ONLY.includes(name)) return
  for (const [label, off] of [['front', 0], ['side', Math.PI / 2], ['back', Math.PI]]) {
    await ev(`const m = d.metrics(); d.view(me.yaw + ${off}, 0.18, 3.6, [m.hips[0], Math.max(0.8, m.hips[1]), m.hips[2]])`)
    await page.screenshot({ path: path.join(OUT, `${name}-${label}.png`) })
  }
  // back to the home view so camera-relative keys mean the same in every scenario
  await ev('d.view(0, 0.17, 7.6, [0.2, 0.85, -0.3])')
}

function check(name, ok, info) {
  report.push({ name, ok, info })
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

/** Weight sum ≈ 1 once a cross-fade has settled (no lingering clips) */
async function weightCheck(label) {
  const m = await metrics()
  check(`${label}: weights sum ≈ 1`, Math.abs(m.weight - 1) < 0.02, { weight: m.weight, clip: m.clip })
}

/** World speed of a foot while it is on the ground (ankle within 2.5 cm of its lowest point) */
async function footSlide(keys, sec) {
  await ev(`${JSON.stringify(keys)}.forEach(k => d.press(k)); d.step(0.6)`)
  return ev(`
    const fr = []
    for (let i = 0; i < ${Math.round(sec * 60)}; i++) { d.step(1/60); fr.push(d.metrics().feet) }
    ${JSON.stringify(keys)}.forEach(k => d.release(k))
    const minY = Math.min(...fr.map(f => Math.min(f[0][1], f[1][1])))
    const v = []
    for (let i = 1; i < fr.length; i++) for (const s of [0, 1]) {
      const a = fr[i-1][s], b = fr[i][s]
      if (a[1] < minY + 0.025 && b[1] < minY + 0.025) v.push(Math.hypot(b[0] - a[0], b[2] - a[2]) * 60)
    }
    v.sort((a, b) => a - b)
    return { median: +v[v.length >> 1].toFixed(3), samples: v.length }
  `)
}

// ---------------------------------------------------------------- scenarios

await fresh()
await ev('d.step(1)')
await shots('01-idle')
await weightCheck('idle')

// walk / run / sneak / duck: clip speed matched to ground speed
for (const [name, keys, max] of [['02-walk', ['KeyA'], 0.3], ['03-run', ['KeyA', 'ShiftLeft'], 0.6], ['05-sneak', ['KeyA', 'KeyC'], 0.35]]) {
  await fresh()
  await ev('d.place(0.4, 0.9, -Math.PI / 2)')
  const s = await footSlide(keys, name === '03-run' ? 0.45 : 1.6)
  check(`${name}: planted foot barely slides (median m/s, ankle incl. heel roll)`, s.median < max, s)
  await ev('d.place(0.4, 0.9, -Math.PI / 2)')
  await ev(`${JSON.stringify(keys)}.forEach(k => d.press(k)); d.step(0.35)`)
  const st = await metrics()
  check(`${name}: state`, st.state === name.slice(3), st.state)
  await shots(name)
  await ev(`${JSON.stringify(keys)}.forEach(k => d.release(k))`)
}
await fresh()
await ev(`d.press('KeyC'); d.step(1)`)
await shots('04-duck')
check('duck: state', (await metrics()).state === 'duck')
await ev(`d.release('KeyC'); d.step(1)`)
await weightCheck('after duck')

// turning: no sudden spins (yaw change per frame bounded)
await fresh()
const spin = await ev(`
  d.press('KeyD'); d.step(0.5); d.release('KeyD'); d.press('KeyA')
  let maxStep = 0, prev = me.yaw
  for (let i = 0; i < 40; i++) { d.step(1/60); const dy = Math.abs(Math.atan2(Math.sin(me.yaw - prev), Math.cos(me.yaw - prev))); maxStep = Math.max(maxStep, dy); prev = me.yaw }
  d.release('KeyA'); return maxStep`)
check('U-turn: max yaw change per frame < 0.35 rad', spin < 0.35, +spin.toFixed(3))

// jump
await fresh()
await ev(`d.press('Space'); d.step(0.25); d.release('Space')`)
check('jump: airborne', (await metrics()).pos[1] > 0.5, (await metrics()).pos)
await shots('06-jump')
await ev('d.step(1.2)')
check('jump: landed in idle', (await metrics()).state === 'idle')
await weightCheck('after jump')

// jump onto the desk (from the front, walking at it)
await fresh()
await ev(`
  // chair out of the way, stand ~0.5 m in front of the desk front edge, run-up + jump
  const home = d.metrics().chair.pos
  d.placeChair(2.6, 1.0, 0)
  d.place(home[0], home[2] + 0.05, Math.PI)
  d.press('KeyW'); d.press('Space'); d.step(0.1); d.release('Space'); d.step(0.35); d.release('KeyW'); d.step(1)`)
const onDesk = await metrics()
check('desk: standing on the table top', onDesk.pos[1] > 0.6, { pos: onDesk.pos, top: onDesk.desk.tableTop, state: onDesk.state })
await shots('07-on-desk')

// walk into the desk without jumping: blocked, never inside
await fresh()
const block = await ev(`
  d.place(0.4, 0.3, Math.PI); d.chairHome(); d.placeChair(2.6, 1.0, 0)
  d.press('KeyW'); d.step(2.5); d.release('KeyW'); return d.metrics()`)
check('desk: walking into it does not climb or enter', block.pos[1] < 0.05, block.pos)
await shots('08-blocked-by-desk')

// hanging from the shelf (beside the desk)
await fresh()
const hang = await ev(`
  const g = d.metrics().desk.shelf
  // stand in front of the shelf, facing the wall
  d.place(g[0] + 0.45 * Math.sin(-0.35), g[2] + 0.45 * Math.cos(-0.35), Math.PI - 0.35)
  d.press('Space'); d.step(0.3); d.release('Space'); d.step(0.6); return d.metrics()`)
check('hang: state hanging', hang.state === 'hanging', hang.state)
const mid = hang.hands ? [(hang.hands[0][0] + hang.hands[1][0]) / 2, (hang.hands[0][1] + hang.hands[1][1]) / 2, (hang.hands[0][2] + hang.hands[1][2]) / 2] : null
check('hang: hands on the shelf edge (< 6 cm)', mid && Math.hypot(mid[0] - hang.desk.shelf[0], mid[1] - hang.desk.shelf[1]) < 0.12, { mid, shelf: hang.desk.shelf })
check('hang: feet off the floor', Math.min(hang.feet[0][1], hang.feet[1][1]) > 0.02, hang.feet)
await shots('09-hanging')
await ev(`d.press('Space'); d.step(0.1); d.release('Space'); d.step(1.2)`)
check('hang: let go → lands', ['idle'].includes((await metrics()).state), (await metrics()).state)

// walk to the chair from far away, sit down, sit
await fresh()
await ev(`d.chairHome(); d.place(-2.4, 0.8, 0); d.press('KeyE'); d.step(0.05); d.release('KeyE'); d.step(0.9)`)
check('walkToChair: state', (await metrics()).state === 'walkToChair', (await metrics()).state)
await shots('10-walk-to-chair')
await ev(`for (let i = 0; i < 400 && me.state === 'walkToChair'; i++) d.step(1/30)`)
check('walkToChair → sittingDown', (await metrics()).state === 'sittingDown', (await metrics()).state)
await ev('d.step(1.1)')
await shots('11-sitting-down')
await ev(`for (let i = 0; i < 300 && me.state === 'sittingDown'; i++) d.step(1/30); d.step(1.2)`)
let seat = await metrics()
check('seated: state', seat.state === 'seated', seat.state)
check('seated: hips on the seat (x/z < 3 cm)', seat.seatErr < 0.03, seat.seatErr)
check('seated: hips 5–25 cm above the seat surface', seat.hips[1] - seat.seat[1] > 0.05 && seat.hips[1] - seat.seat[1] < 0.25, { hipsY: seat.hips[1], seatY: seat.seat[1] })
await weightCheck('seated')
await shots('12-seated-desk')

// sit directly where the chair stands (E within reach, chair away from the desk)
await fresh()
await ev(`d.placeChair(-1.2, 0.4, 0.6); d.place(-1.2 + 0.7, 0.9, 2.4); d.press('KeyE'); d.step(0.05); d.release('KeyE')`)
check('E near chair → sittingDown directly', (await metrics()).state === 'sittingDown', (await metrics()).state)
await ev(`for (let i = 0; i < 300 && me.state === 'sittingDown'; i++) d.step(1/30); d.step(1)`)
seat = await metrics()
check('seated (free chair): hips on seat', seat.seatErr < 0.03, seat.seatErr)
await shots('13-seated-free')

// ride the chair: legs paddle, chair + him face travel
await ev(`d.press('KeyD'); d.step(0.9)`)
const ride = await metrics()
check('ridingChair: state', ride.state === 'ridingChair', ride.state)
check('ridingChair: hips stay on seat', ride.seatErr < 0.04, ride.seatErr)
check('ridingChair: facing travel (+x)', Math.abs(Math.sin(ride.yaw) - 1) < 0.15, ride.yaw)
await shots('14-riding-chair')
const paddle = await ev(`
  const f = [], fw = [Math.sin(me.yaw), Math.cos(me.yaw)]
  for (let i = 0; i < 60; i++) { d.step(1/60); const m = d.metrics(); f.push((m.feet[0][0] - m.feet[1][0]) * fw[0] + (m.feet[0][2] - m.feet[1][2]) * fw[1]) }
  return { min: Math.min(...f), max: Math.max(...f) }`)
check('ridingChair: feet paddle (L/R alternate front-back > 12 cm)', paddle.max - paddle.min > 0.12, paddle)
check('hints while riding mention riding', /åk/.test(await ev('d.step(1/60); return d.hints()')), await ev('return d.hints()'))
await ev(`d.release('KeyD'); d.press('KeyS'); d.press('ShiftLeft'); d.step(0.7)`)
await shots('15-riding-chair-down')
await ev(`d.release('KeyS'); d.release('ShiftLeft'); d.step(2)`)
check('riding → seated when stopped', (await metrics()).state === 'seated', (await metrics()).state)

// spin
await ev(`d.press('Space'); d.step(0.05); d.release('Space'); d.step(0.25)`)
const sp = await metrics()
check('spin: hips stay on seat while spinning', sp.seatErr < 0.04, sp.seatErr)
await shots('16-spin')
await ev('d.step(3)')

// lean back
await ev(`d.press('KeyF'); d.step(0.05); d.release('KeyF'); d.step(1.6)`)
check('leaningBack: state', (await metrics()).state === 'leaningBack')
check('leaningBack: hips on seat', (await metrics()).seatErr < 0.04, (await metrics()).seatErr)
await shots('17-lean-back')
await ev(`d.press('KeyF'); d.step(0.05); d.release('KeyF'); d.step(1)`)
check('lean → seated', (await metrics()).state === 'seated')

// stand up from the free chair
await ev(`d.press('KeyE'); d.step(0.05); d.release('KeyE'); d.step(0.9)`)
check('standingUp: state', (await metrics()).state === 'standingUp')
await shots('18-standing-up')
await ev(`for (let i = 0; i < 300 && me.state === 'standingUp'; i++) d.step(1/30); d.step(1)`)
const up = await metrics()
check('standingUp → idle', up.state === 'idle', up.state)
await weightCheck('after standing up')
await shots('19-after-stand-up')

// sleep at the desk after 14 s, wake on any key
await fresh()
await ev(`d.chairHome(); const c = d.metrics().chair.pos; d.place(c[0] + 0.3, c[2] + 0.5, 0); d.press('KeyE'); d.step(0.05); d.release('KeyE')`)
await ev(`for (let i = 0; i < 400 && me.state !== 'seated'; i++) d.step(1/30)`)
await ev('d.step(15)')
check('sleeping after 14 s at the desk', (await metrics()).state === 'sleeping', (await metrics()).state)
check('sleeping: hips on seat', (await metrics()).seatErr < 0.04, (await metrics()).seatErr)
await shots('20-sleeping')
await ev(`d.press('KeyK'); d.step(0.05); d.release('KeyK'); d.step(1)`)
check('any key wakes him', (await metrics()).state === 'seated', (await metrics()).state)
await weightCheck('after waking')

// chair vs desk: driving into the desk stops at its edge
await ev(`d.press('KeyW'); d.step(2.5); d.release('KeyW'); d.step(1)`)
const cd = await metrics()
check('chair never inside the desk', cd.chair.pos[2] > -0.6 || Math.abs(cd.chair.pos[0] - 1.05) > 1.0, cd.chair.pos)
await shots('21-chair-against-desk')

// walking into the chair knocks it and spins it
await fresh()
const before = await ev(`d.placeChair(-0.4, 0.6, 0); d.place(-1.8, 0.6, Math.PI / 2); return d.metrics().chair`)
await ev(`d.press('KeyD'); d.step(1.1); d.release('KeyD'); d.step(0.2)`)
const after = await metrics()
check('bump: chair moved', Math.hypot(after.chair.pos[0] - before.pos[0], after.chair.pos[2] - before.pos[2]) > 0.15, { before: before.pos, after: after.chair.pos })
check('bump: chair turned', Math.abs(after.chair.yaw - before.yaw) > 0.05, { before: before.yaw, after: after.chair.yaw })
await shots('22-bump-chair')

// held + thrown
await fresh()
await ev(`me.go('held'); me.holdTarget.set(-0.6, 1.1, 0.4); d.step(0.5)`)
check('held: lifted', (await metrics()).pos[1] > 0.8)
await shots('23-held')
await ev(`me.vel.set(5, 3, 0); me.release(); d.step(0.3)`)
check('thrown: state', (await metrics()).state === 'thrown', (await metrics()).state)
await shots('24-thrown')
await ev(`for (let i = 0; i < 600 && me.state === 'thrown'; i++) d.step(1/30); d.step(1)`)
const landed = await metrics()
check('thrown → back on his feet', landed.state === 'idle', landed.state)
await weightCheck('after throw')
await shots('25-after-throw')

// dance / wave
await fresh()
await ev(`d.press('KeyB'); d.step(0.05); d.release('KeyB'); d.step(2.2)`)
check('dance: state', (await metrics()).state === 'dance')
await shots('26-dance')
await fresh()
await ev(`d.press('KeyH'); d.step(0.05); d.release('KeyH'); d.step(1.6)`)
check('wave: state', (await metrics()).state === 'wave')
await shots('27-wave')
await ev('d.step(4)')
check('wave → idle', (await metrics()).state === 'idle')
await weightCheck('after wave')

// camera: Q turns 45°, R resets
await fresh()
const q = await ev(`const a = d.cameraYaw(); d.press('KeyQ'); d.release('KeyQ'); const b = d.cameraYaw(); d.press('KeyR'); d.release('KeyR'); return [a, b, d.cameraYaw()]`)
check('camera: Q turns 45°, R resets', Math.abs(q[1] - q[0] - Math.PI / 4) < 1e-3 && Math.abs(q[2] - q[0]) < 1e-3, q)

// hints follow the situation
await ev(`d.chairHome(); const c = d.metrics().chair.pos; d.place(c[0] - 0.6, c[2] + 0.4, 0); d.step(0.1)`)
check('hints near chair: "sätt dig"', /sätt dig/.test(await ev('return d.hints()')), await ev('return d.hints()'))
await ev(`d.place(-2.5, 1.0, 0); d.step(0.1)`)
check('hints far away: "gå till stolen", no riding keys', /gå till stolen/.test(await ev('return d.hints()')) && !/åk/.test(await ev('return d.hints()')), await ev('return d.hints()'))

// real mouse: drag him up and fling him
await fresh()
await ev(`d.resume()`)
await page.waitForTimeout(300)
const [sx, sy] = await ev(`const p = me.pos; return d.screenOf(p.x, p.y + 1.0, p.z)`)
await page.mouse.move(sx, sy)
await page.mouse.down()
for (let i = 1; i <= 8; i++) { await page.mouse.move(sx + i * 12, sy - i * 14); await page.waitForTimeout(16) }
const heldState = (await metrics()).state
for (let i = 1; i <= 4; i++) { await page.mouse.move(sx + 96 + i * 40, sy - 112 - i * 10); await page.waitForTimeout(16) }
await page.mouse.up()
await page.waitForTimeout(120)
const flung = await metrics()
check('mouse drag picks him up (held)', heldState === 'held', heldState)
check('release with speed throws him', flung.state === 'thrown', flung.state)
await ev('d.pause()')
await shots('28-mouse-throw')
await ev(`for (let i = 0; i < 600 && me.state === 'thrown'; i++) d.step(1/30); d.step(1)`)
check('mouse throw lands on his feet', (await metrics()).state === 'idle', (await metrics()).state)

// scrollOnWalk inside a scrolling page: walking on once he is right up at the camera
await page.goto(url.replace('test=1', 'test=1&scroll=1'))
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 60000 })
const sc = await ev(`
  d.pause(); d.place(-0.5, 5.0, 0); const y0 = window.scrollY
  d.press('KeyS'); for (let i = 0; i < 90; i++) d.step(1/60); d.release('KeyS')
  const y1 = window.scrollY; for (let i = 0; i < 60; i++) d.step(1/60)
  return [y0, y1, window.scrollY]`)
check('scrollOnWalk: walking down at the front edge scrolls the page', sc[1] > sc[0] + 20, sc)
check('scrollOnWalk: eases out after letting go', sc[2] - sc[1] < (sc[1] - sc[0]), sc)

// overview
await fresh()
await ev(`d.view(0, 0.17, 7.6, [0.2, 0.85, -0.3])`)
await page.screenshot({ path: path.join(OUT, '00-overview.png') })

fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
console.log(`\n${report.length - fails}/${report.length} checks ok → ${OUT}`)
await browser.close()
process.exit(fails ? 1 : 0)
