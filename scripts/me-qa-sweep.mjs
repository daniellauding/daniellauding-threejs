// QA sweep: screenshots of everything a visitor can do, on a portfolio-like page
// (me.html?page=1: headline left, scene from 28 % to the right edge) at 1440×900,
// plus the phone (390×844). Writes test-output/qa/*.png and a contact sheet.
//
//   npm run dev && node scripts/me-qa-sweep.mjs   (ME_URL to override the base)
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const BASE = process.env.ME_URL ?? 'http://localhost:5173/me.html'
const OUT = path.resolve(process.env.OUT ?? 'test-output/qa')
fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const shots = []
const errors = []

async function open(query, viewport, touch = false) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}?test=1&${query}`)
  await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 60000 })
  const ev = (code) => page.evaluate(`(() => { const h = window.__me, d = h.debug, me = h.me; ${code} })()`)
  await ev('d.pause(); d.step(0.8)')
  const shot = async (name, label) => {
    const file = path.join(OUT, `${String(shots.length).padStart(2, '0')}-${name}.png`)
    await ev('d.render()')
    await page.screenshot({ path: file })
    shots.push([file, label])
  }
  return { page, ctx, ev, shot }
}

// ---------------------------------------------------------------- full-width hero with frame (as on the portfolio)
{
  const { ctx, ev, shot } = await open('page=full', { width: 1440, height: 900 })
  await ev('d.step(1.5)')
  await shot('full-start', 'Full-bredd hero 1440: start (frame deskX .78, startX .62)')
  await ev(`d.press('ArrowLeft'); d.step(2.6); d.release('ArrowLeft'); d.step(0.3)`)
  await shot('full-headline', 'Har gått in i rubriken: bokstäverna viker')
  await ev(`d.press('Space'); d.step(0.05); d.release('Space'); d.step(0.25)`)
  await shot('full-hop', 'Hopp vid rubriken')
  await ctx.close()
}

// ---------------------------------------------------------------- desktop hero
{
  const { page, ctx, ev, shot } = await open('page=1', { width: 1440, height: 900 })
  const home = 'd.view(0, 0.17, 7.6, [0.2, 0.85, -0.3]); me.rig.follow = 0.35'
  await shot('start', 'Start')

  await ev(`d.press('ArrowLeft'); d.press('ShiftLeft'); d.step(3.2); d.release('ArrowLeft'); d.release('ShiftLeft'); d.step(1.8)`)
  await shot('far-left', 'Långt vänster: kameran följer, texten glider')
  await ev(`d.press('ArrowRight'); d.press('ShiftLeft'); d.step(5.5); d.release('ArrowRight'); d.release('ShiftLeft'); d.step(1.8)`)
  await shot('far-right', 'Långt höger')
  await ev(`me.reset(-0.9, 0.3, 0.25); ${home}; d.step(2)`)

  // walk left into the headline, push the letters, hop next to them
  await ev(`me.reset(-1.6, 0.6, -1.57); d.step(0.5)`)
  await ev(`d.press('ArrowLeft'); d.step(1.0); d.release('ArrowLeft'); d.step(0.15)`)
  await shot('push', 'Går in i texten: bokstäverna viker undan')
  await ev(`d.press('Space'); d.step(0.05); d.release('Space'); d.step(0.25)`)
  await shot('hop-pop', 'Hopp vid rubriken: bokstäver lossnar')
  await ev('d.step(2.5)')
  await shot('hop-settled', '…och faller tillbaka')
  await ev(`me.reset(-0.9, 0.3, 0.25); d.step(1)`)

  // sit at the desk, typing: front and side
  await ev(`d.place(0.2, 0.4, 0); d.press('KeyE'); d.release('KeyE'); for (let i = 0; i < 600 && me.state !== 'seated'; i++) d.step(1/30); for (let i = 0; i < 5; i++) { me.lastInput = me.clock; me.idleSince = me.clock; d.step(1) }`)
  await shot('seated', 'Sitter vid bordet (hemvy)')
  await ev(`const m = d.metrics(); d.view(1.45, 0.3, 2.0, [m.hips[0], 0.95, m.hips[2]])`)
  await shot('seated-front', 'Vid bordet snett framifrån')
  await ev(`const m = d.metrics(); d.view(1.05, 0.12, 2.2, [m.hips[0], 0.95, m.hips[2]])`)
  await shot('seated-side', 'Vid bordet från sidan')
  await ev(`const m = d.metrics(); d.view(-0.4, 0.35, 2.0, [m.hips[0], 0.95, m.hips[2]])`)
  await shot('seated-back', 'Vid bordet bakifrån (händer på tangentbordet)')
  await ev(`${home}; d.press('Space'); d.step(0.05); d.release('Space'); d.step(0.22)`)
  await shot('chair-hop', 'Mellanslag sittande: stol + gubbe hoppar')
  await ev(`d.step(1.5); h.emote('coffee'); d.step(5.4); const m = d.metrics(); d.view(me.yaw - 1.5, 0.15, 2.0, [m.hips[0], 1.0, m.hips[2]])`)
  await shot('coffee-seated', 'Kaffe sittande')
  await ev(`${home}; d.step(6); me.lastInput = me.clock; d.press('KeyF'); d.release('KeyF'); d.step(2.5); const m = d.metrics(); d.view(me.yaw - 1.6, 0.15, 2.6, [m.hips[0], 0.9, m.hips[2]])`)
  await shot('lean-back', 'Luta bakåt')
  await ev(`${home}; if (me.state !== 'seated') me.go('seated'); d.step(1.5); me.go('sleeping'); d.step(9); const m = d.metrics(); d.view(me.yaw - 1.5, 0.3, 2.4, [m.hips[0], 0.9, m.hips[2]])`)
  await shot('sleep', 'Sover vid bordet (skärmsläckare)')
  await ev(`${home}; d.press('KeyE'); d.release('KeyE'); d.step(0.1); for (let i = 0; i < 300 && me.state !== 'idle'; i++) d.step(1/30); d.step(0.5)`)

  // Z close-up on the monitor, Esc back
  await ev(`h.zoomScreen(true); d.step(1.6)`)
  await shot('zoom', 'Z: närbild på skärmen')
  await ev(`h.zoomScreen(false); d.step(1.6)`)

  // the room from the front, the side and behind (facade, sand, sea)
  await ev(`me.reset(-0.6, 0.5, 0.3); d.chairHome(); d.place(0.2, 0.4, 0); d.press('KeyE'); d.release('KeyE'); for (let i = 0; i < 600 && me.state !== 'seated'; i++) d.step(1/30); for (let i = 0; i < 3; i++) { me.lastInput = me.clock; me.idleSince = me.clock; d.step(1) }`)
  const rc = await ev('return me.desk.group.position.toArray()')
  await ev(`d.view(-0.35, 0.18, 4.2, [${rc[0]}, 1.25, ${rc[2]}]); d.step(0.6)`)
  await shot('room-front', 'Rummet framifrån (vit vägg, fönster, ljusinsläpp)')
  await ev(`d.view(-0.35 - 1.35, 0.2, 6.5, [${rc[0]}, 1.1, ${rc[2]}]); d.step(0.6)`)
  await shot('room-side', 'Rummet från sidan (smyg, djup)')
  await ev(`d.view(-0.35 + Math.PI, 0.35, 4.6, [${rc[0]}, 1.3, ${rc[2]}]); d.step(0.6)`)
  await shot('room-back', 'Bakifrån: fasad, in genom fönstret')
  await ev(`d.view(-0.35 + Math.PI - 0.8, 0.28, 8, [${rc[0]}, 1.0, ${rc[2]}]); d.step(0.6)`)
  await shot('room-back-wide', 'Bakifrån snett: sand mot havet')
  await ev(`me.desk.window.setOutside(false); d.step(0.6)`)
  await shot('room-back-off', 'Bakifrån med outside:false (rummet tonar ut)')
  await ev(`me.desk.window.setOutside(true); ${home}; d.press('KeyE'); d.release('KeyE'); for (let i = 0; i < 300 && me.state !== 'idle'; i++) d.step(1/30); d.step(0.5)`)

  // window open, view off
  await ev(`h.openWindow(true); d.step(1.5); const c = me.desk.group.position; d.view(-0.35, 0.15, 3.4, [c.x, 1.4, c.z])`)
  await shot('window-open', 'V: fönstret öppet')
  await ev(`h.setView(false); d.step(0.2)`)
  await shot('view-off', 'Utsikt av (sidan syns genom fönstret)')
  await ev(`h.setView(true); h.openWindow(false); ${home}; d.step(1.5)`)

  // standing emotes, each from the front at the same spot
  const standAt = `me.reset(-0.6, 0.6, 0.4); me.lastInput = -99; d.step(0.6)`
  const front = `d.view(me.yaw * 0 + 0.1, 0.1, 3.6, [me.pos.x, 0.95, me.pos.z])`
  for (const [name, label, code, wait] of [
    ['stand', 'Står still: rak, tittar i kameran', '', 3],
    ['wave', 'Vinka', `h.emote('wave')`, 1.0],
    ['look', 'Titta hit', `h.emote('look')`, 1.5],
    ['dance', 'Dansa', `h.emote('dance')`, 1.8],
    ['coffee', 'Kaffe stående', `h.emote('coffee')`, 4.4],
    ['lie', 'Ligg ner', `h.emote('lie')`, 2.5],
    ['side-lie', 'Ligg på sidan', `h.emote('sideLie')`, 5],
    ['handstand', 'Handstående (mitt i)', `h.emote('handstand')`, 1.4],
  ]) {
    await ev(`${standAt}; ${code}; d.step(${wait}); ${front}`)
    await shot(`emote-${name}`, label)
  }
  await ev(`${standAt}; h.toggleWheel(); d.step(0.6)`)
  await page.waitForTimeout(500)
  await shot('wheel', 'T: känslohjulet')
  await ev('h.toggleWheel()')
  await ctx.close()
}

// ---------------------------------------------------------------- phone
{
  const { page, ctx, ev, shot } = await open('mode=mobile', { width: 390, height: 844 }, true)
  await shot('mobile-start', 'Mobil 390: start')
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 260 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await ev('d.step(0.5)')
  await shot('mobile-play', 'Mobil: spelläge')
  await ev(`me.chair.position.copy(me.chair.home); h.emote('sit'); for (let i = 0; i < 600 && me.state !== 'seated'; i++) d.step(1/30); d.step(3)`)
  await shot('mobile-seated', 'Mobil: vid bordet')
  await ctx.close()
}

// ---------------------------------------------------------------- contact sheet
{
  const page = await browser.newPage({ viewport: { width: 1500, height: 200 } })
  const img = (f) => `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`
  await page.setContent(`<body style="margin:0;padding:8px;font:13px system-ui;background:#fff;display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${shots
    .map(([f, l]) => `<figure style="margin:0"><img style="width:100%;display:block;border:1px solid #ddd;max-height:300px;object-fit:contain;background:#f6f3fc" src="${img(f)}"><figcaption>${path.basename(f, '.png')} · ${l}</figcaption></figure>`)
    .join('')}</body>`)
  await page.screenshot({ path: path.join(OUT, 'sheet.png'), fullPage: true })
}

await browser.close()
console.log(`${shots.length} shots → ${OUT}/sheet.png`)
if (errors.length) {
  console.log('page errors:', errors)
  process.exit(1)
}
