// Test scene for the strip and mobile modes of the mountable character.
// Real input: keyboard/mouse in the strip, CDP touch events on a 390×844 phone
// (swipe, slow drag, pinch, taps) – then numbers + screenshots.
//
//   npm run dev                         (Vite, port 5173)
//   node scripts/me-modes-test.mjs      → test-output/modes/*.png + report.json
//
// env: ME_URL (base, default http://localhost:5173/me.html), PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const PW = process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core'
const { chromium } = require(PW)
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const BASE = process.env.ME_URL ?? 'http://localhost:5173/me.html'
const OUT = path.resolve(process.env.OUT ?? 'test-output/modes')
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const report = []
let fails = 0
function check(name, ok, info) {
  report.push({ name, ok, info })
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function open(query, viewport, touch = false) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('[pageerror]', e.message))
  page.on('console', (m) => { if (/refused|error/i.test(m.text())) console.log('[page]', m.text()) })
  await page.goto(`${BASE}?test=1&${query}`)
  await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 60000 })
  const ev = (code) => page.evaluate(`(() => { const h = window.__me, d = h.debug, me = h.me; ${code} })()`)
  await ev('d.pause()')
  return { page, ctx, ev, metrics: () => ev('return d.metrics()') }
}

// ---------------------------------------------------------------- strip (desktop)
{
  const { page, ctx, ev, metrics } = await open('mode=strip', { width: 1280, height: 800 })
  await ev('d.step(1.5)')
  let m = await metrics()
  const bar = await page.evaluate(() => { const r = document.getElementById('me').getBoundingClientRect(); return [r.top, r.bottom, r.width] })
  check('strip: mode', m.mode === 'strip', m.mode)
  check('strip: no desk/chair, lane spans the width', m.bounds.maxX - m.bounds.minX > 15 && m.bounds.maxZ - m.bounds.minZ < 0.5, m.bounds)
  check('strip: feet at the bottom of the bar', Math.abs(m.feetScreen[1] - bar[1]) < 12, { feet: m.feetScreen[1], barBottom: bar[1] })
  check('strip: canvas lets clicks through', await page.evaluate(() => getComputedStyle(document.querySelector('#me canvas')).pointerEvents === 'none'))
  await page.screenshot({ path: path.join(OUT, 'strip-0-idle.png') })
  await page.screenshot({ path: path.join(OUT, 'strip-0-bar.png'), clip: { x: 0, y: bar[0] - 20, width: 1280, height: bar[1] - bar[0] + 20 } })

  // hop: head never above the canvas top
  const hop = await ev(`
    d.press('Space'); let minY = 1e9, maxH = 0
    for (let i = 0; i < 90; i++) { d.step(1/60); if (i === 2) d.release('Space'); const m = d.metrics(); minY = Math.min(minY, m.headScreen[1]); maxH = Math.max(maxH, m.pos[1]) }
    return { minY, maxH, top: d.canvasRect()[1] }`)
  check('strip: hop keeps the head inside the canvas', hop.minY > hop.top + 2, hop)
  check('strip: hop actually leaves the ground', hop.maxH > 0.3, hop.maxH)

  // keys go through the real keydown path ('global' in the strip)
  const x0 = (await metrics()).pos[0]
  await page.keyboard.down('ArrowRight')
  await ev('d.step(2)')
  await page.keyboard.up('ArrowRight')
  m = await metrics()
  check('strip: → walks right', m.pos[0] > x0 + 1.2, { from: x0, to: m.pos[0] })
  check('strip: no depth (z stays 0)', Math.abs(m.pos[2]) < 0.01, m.pos[2])
  await ev('d.render()')
  await page.screenshot({ path: path.join(OUT, 'strip-1-walk.png'), clip: { x: 0, y: bar[0] - 20, width: 1280, height: bar[1] - bar[0] + 20 } })
  const prevented = await page.evaluate(() => {
    const out = {}
    for (const code of ['ArrowDown', 'ArrowUp', 'Space', 'ArrowLeft']) {
      const e = new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true })
      document.body.dispatchEvent(e)
      out[code] = e.defaultPrevented
      document.body.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true }))
    }
    return out
  })
  check('strip: ↑/↓ stay with the page (scroll), ← and Space are his', !prevented.ArrowDown && !prevented.ArrowUp && prevented.Space && prevented.ArrowLeft, prevented)

  // click on him = hop
  await ev(`me.reset(0, 0, Math.PI / 2); d.step(0.5)`)
  m = await metrics()
  const [hx, hy] = await ev('const p = me.pos; return d.screenOf(p.x, 0.9, p.z)')
  await page.mouse.click(hx, hy)
  await ev('d.step(0.15)')
  check('strip: click on him → hop', (await metrics()).state === 'jump', (await metrics()).state)
  await ev('d.step(1.5)')
  await page.mouse.click(hx + 300, hy)
  await ev('d.step(0.15)')
  check('strip: click beside him does nothing', (await metrics()).state !== 'jump', (await metrics()).state)

  // emote wheel: only dance + coffee without a chair
  await page.keyboard.press('KeyT')
  const items = await page.evaluate(() => [...document.querySelectorAll('.me-wheel button')].map((b) => b.getAttribute('aria-label')))
  check('strip: emote wheel shows dance + coffee only', items.length === 2, items)
  await page.screenshot({ path: path.join(OUT, 'strip-2-wheel.png'), clip: { x: 0, y: bar[0] - 220, width: 1280, height: bar[1] - bar[0] + 220 } })
  await page.keyboard.press('Digit2')
  await ev('d.step(1.2)')
  check('strip: wheel 2 → coffee', (await metrics()).state === 'drinking', (await metrics()).state)
  await page.screenshot({ path: path.join(OUT, 'strip-3-coffee.png'), clip: { x: 0, y: bar[0] - 20, width: 1280, height: bar[1] - bar[0] + 20 } })

  // mode switch in place and back
  await ev(`h.setMode('hero'); d.step(1)`)
  m = await metrics()
  check('setMode hero: desk back, bounds back', m.mode === 'hero' && m.bounds.maxZ > 1, { mode: m.mode, b: m.bounds })
  await ev(`h.setMode('strip'); d.step(1)`)
  check('setMode strip again', (await metrics()).mode === 'strip')
  await ctx.close()
}

// ---------------------------------------------------------------- strip with headroom + wander
{
  const { page, ctx, ev, metrics } = await open('mode=strip&headroom=90&wander=1', { width: 1280, height: 800 })
  const bar = await page.evaluate(() => { const r = document.getElementById('me').getBoundingClientRect(); return [r.top, r.bottom] })
  const top = await ev('return d.canvasRect()[1]')
  check('strip+headroom: canvas reaches 90 px above the bar', Math.abs(bar[0] - 90 - top) < 1.5, { bar: bar[0], canvasTop: top })
  const xs = await ev(`const xs = []; for (let i = 0; i < 40; i++) { d.step(1); xs.push(+me.pos.x.toFixed(2)) } return xs`)
  const span = Math.max(...xs) - Math.min(...xs)
  check('strip wander: strolls on his own (> 4 m in 40 s)', span > 4, { span: +span.toFixed(2) })
  await page.screenshot({ path: path.join(OUT, 'strip-4-wander.png'), clip: { x: 0, y: bar[0] - 110, width: 1280, height: bar[1] - bar[0] + 110 } })
  await ctx.close()
}

// ---------------------------------------------------------------- mobile (touch)
{
  const { page, ctx, ev, metrics } = await open('mode=mobile', { width: 390, height: 844 }, true)
  const cdp = await ctx.newCDPSession(page)
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i })) })
  /** One finger from a to b in `ms`, `steps` moves */
  async function drag(a, b, ms, steps = 8, holdFirst = 0) {
    await touch('touchStart', [a])
    if (holdFirst) await sleep(holdFirst)
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      await touch('touchMove', [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]])
      await sleep(ms / steps)
    }
    await touch('touchEnd', [])
  }
  const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await sleep(40); await touch('touchEnd', []) }
  /** A flick as one task of pointer events: CDP touch moves arrive 100+ ms apart under
   *  swiftshader (more under load), which would read as a slow drag */
  const flick = (x0, x1, y) => page.evaluate(([x0, x1, y]) => {
    const cv = document.querySelector('#me canvas')
    const o = { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, clientY: y }
    cv.dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: x0 }))
    window.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: (x0 + x1) / 2 }))
    window.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: x1 }))
    window.dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: x1 }))
  }, [x0, x1, y])

  await ev('d.step(1)')
  let m = await metrics()
  const rect = await ev('return d.canvasRect()')
  const inside = (p) => p[0] > rect[0] && p[0] < rect[0] + rect[2] && p[1] > rect[1] && p[1] < rect[1] + rect[3]
  const deskEnd = await ev('const T = d.three; const g = me.desk.group; const b = me.desk.deskBox; const p = new T.Vector3(b.max.x, 0.8, b.min.z).applyMatrix4(g.matrixWorld); return d.screenOf(p.x, p.y, p.z)')
  check('mobile: he is in frame (head + feet)', inside(m.headScreen) && inside(m.feetScreen), { head: m.headScreen, feet: m.feetScreen, rect })
  check('mobile: the desk is in frame (far corner)', inside(deskEnd), deskEnd)
  check('mobile: touch-action pan-y', await page.evaluate(() => getComputedStyle(document.querySelector('#me canvas')).touchAction === 'pan-y'))
  await page.screenshot({ path: path.join(OUT, 'mobile-0-start.png') })

  // quick swipe right → walks right
  const cy = rect[1] + rect[3] * 0.75
  let x0 = m.pos[0]
  await flick(120, 320, cy)
  m = await metrics()
  check('mobile: quick swipe sets a walk target', !!m.steer, m.steer)
  await ev('d.step(2.5)')
  m = await metrics()
  check('mobile: swipe right → he walks right (camera-relative)', m.pos[0] > x0 + 1.2, { from: x0, to: m.pos[0], state: m.state })
  await page.screenshot({ path: path.join(OUT, 'mobile-1-swipe.png') })

  // short swipe left
  x0 = m.pos[0]
  await flick(250, 170, cy)
  await ev('d.step(2.5)')
  m = await metrics()
  check('mobile: short swipe left → a short walk left', m.pos[0] < x0 - 0.6 && m.pos[0] > x0 - 2, { from: x0, to: m.pos[0] })

  // slow one-finger drag → camera turns, he does not walk
  const yaw0 = await ev('return me.rig.yawT')
  x0 = m.pos[0]
  await drag([100, cy], [260, cy], 700, 14, 260)
  await ev('d.step(1)')
  const yaw1 = await ev('return me.rig.yawT')
  m = await metrics()
  check('mobile: slow drag turns the camera', Math.abs(yaw1 - yaw0) > 0.6, { yaw0, yaw1 })
  check('mobile: slow drag does not walk', !m.steer && Math.abs(m.pos[0] - x0) < 0.05, { x0, x: m.pos[0] })
  await page.screenshot({ path: path.join(OUT, 'mobile-2-orbit.png') })

  // pinch out → zoom in; twist → turn
  const d0 = await ev('return me.rig.distT')
  const c = [195, rect[1] + rect[3] * 0.5]
  await touch('touchStart', [[c[0] - 40, c[1]], [c[0] + 40, c[1]]])
  for (let i = 1; i <= 8; i++) {
    const r = 40 + i * 12
    const a = i * 0.05
    await touch('touchMove', [[c[0] - r * Math.cos(a), c[1] - r * Math.sin(a)], [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]])
    await sleep(25)
  }
  await touch('touchEnd', [])
  const d1 = await ev('return me.rig.distT')
  const yaw2 = await ev('return me.rig.yawT')
  check('mobile: pinch out zooms in', d1 < d0 * 0.6, { d0, d1 })
  check('mobile: two-finger twist turns', Math.abs(yaw2 - yaw1) > 0.2, { yaw1, yaw2 })
  await ev('d.step(1)')
  await page.screenshot({ path: path.join(OUT, 'mobile-3-pinch.png') })
  await ev('me.rig.reset(); d.step(1.5)')

  // tap him → hop
  await ev('me.reset(-0.45, 0.35, 0.3); d.step(0.6)')
  let [hx, hy] = await ev('const p = me.pos; return d.screenOf(p.x, 0.9, p.z)')
  await tap(hx, hy)
  await ev('d.step(0.12)')
  check('mobile: tap him → hop', (await metrics()).state === 'jump', (await metrics()).state)
  await ev('d.step(0.18)')
  await page.screenshot({ path: path.join(OUT, 'mobile-4-hop.png') })
  await ev('d.step(1.5)')

  // tap the chair → walks over and sits, typing at the desk
  await ev('d.chairHome(); me.reset(-0.45, 0.35, 0.3); d.step(0.3)')
  let [cx, cyy] = await ev('const s = me.chair.seatPoint(new d.three.Vector3()); return d.screenOf(s.x, s.y, s.z)')
  await tap(cx, cyy)
  await ev('d.step(0.2)')
  m = await metrics()
  check('mobile: tap chair → goes to sit', ['walkToChair', 'sittingDown'].includes(m.state), m.state)
  await ev(`for (let i = 0; i < 600 && me.state !== 'seated'; i++) d.step(1/30); d.step(4)`)
  m = await metrics()
  check('mobile: seated at the desk, typing', m.state === 'seated' && m.typing > 0.9, { state: m.state, typing: m.typing })
  await page.screenshot({ path: path.join(OUT, 'mobile-5-seated.png') })

  // tap the chair again → stands up
  ;[cx, cyy] = await ev('const s = me.chair.seatPoint(new d.three.Vector3()); return d.screenOf(s.x, s.y, s.z)')
  await tap(cx, cyy)
  await ev('d.step(0.1)')
  check('mobile: tap chair while seated → stands up', (await metrics()).state === 'standingUp', (await metrics()).state)
  await ev('d.step(2)')

  // vertical swipe scrolls the page (pan-y)
  const sy0 = await page.evaluate(() => scrollY)
  await drag([200, rect[1] + rect[3] * 0.7], [200, rect[1] + rect[3] * 0.2], 160, 8)
  await sleep(400)
  const sy1 = await page.evaluate(() => scrollY)
  check('mobile: vertical swipe still scrolls the page', sy1 > sy0 + 60, { sy0, sy1 })
  await page.evaluate(() => scrollTo(0, 0))
  await ctx.close()
}

// ---------------------------------------------------------------- strip on a phone (touch tap)
{
  const { page, ctx, ev, metrics } = await open('mode=strip', { width: 390, height: 844 }, true)
  await ev('me.reset(0, 0, 0); d.step(0.6)')
  const [hx, hy] = await ev('const p = me.pos; return d.screenOf(p.x, 0.9, p.z)')
  await page.touchscreen.tap(hx, hy)
  await ev('d.step(0.12)')
  check('strip on phone: tap him → hop', (await metrics()).state === 'jump', (await metrics()).state)
  await ev('d.step(0.2)')
  const bar = await page.evaluate(() => { const r = document.getElementById('me').getBoundingClientRect(); return [r.top, r.bottom] })
  await page.screenshot({ path: path.join(OUT, 'strip-5-phone.png'), clip: { x: 0, y: bar[0] - 20, width: 390, height: bar[1] - bar[0] + 20 } })
  await ctx.close()
}

fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
console.log(`\n${report.length - fails}/${report.length} checks ok → ${OUT}`)
await browser.close()
process.exit(fails ? 1 : 0)
