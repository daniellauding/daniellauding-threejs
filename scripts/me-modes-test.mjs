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
  check('strip: emote wheel without chair emotes', items.join() === 'Dansa,Kaffe,Vinka,Titta hit,Ligg ner,Ligg på sidan,Handstående', items)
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

// ---------------------------------------------------------------- hero: drag to walk, speech bubble, wave, lie
{
  const { page, ctx, ev, metrics } = await open('mode=hero', { width: 1280, height: 800 })
  await ev('d.step(1)')
  let m = await metrics()
  // press on the floor right of him, drag further right → walks right; long drag runs
  const [fx, fy] = await ev('return d.screenOf(me.pos.x + 1.2, 0, me.pos.z)')
  await page.mouse.move(fx, fy)
  await page.mouse.down()
  await page.mouse.move(fx + 60, fy, { steps: 3 })
  await ev('d.step(1)')
  let m2 = await metrics()
  check('hero: drag on the floor → walks that way', m2.state === 'walk' && m2.pos[0] > m.pos[0] + 0.5, { from: m.pos[0], to: m2.pos[0], state: m2.state })
  await page.mouse.move(fx + 260, fy, { steps: 3 })
  await ev('d.step(0.5)')
  check('hero: long drag → runs', (await metrics()).state === 'run', (await metrics()).state)
  await page.mouse.up()
  await ev('d.step(0.6)')
  check('hero: let go → stops', (await metrics()).state === 'idle', (await metrics()).state)

  // free roam: far out past the old room, the camera follows, he stays in the picture
  await ev(`me.reset(0, 0.3, -Math.PI / 2); d.view(0, 0.17, 7.6); d.press('KeyA'); d.press('ShiftLeft'); d.step(3.5); d.release('KeyA'); d.release('ShiftLeft'); d.step(1.5)`)
  m = await metrics()
  const rr = await ev('return d.canvasRect()')
  const inPic = (p) => p[0] > rr[0] && p[0] < rr[0] + rr[2] && p[1] > rr[1] && p[1] < rr[1] + rr[3]
  check('hero: walks freely far out (no wall at the old room / frame)', m.pos[0] < -8, m.pos[0])
  check('hero: camera follows – still in the picture', inPic(m.headScreen) && inPic(m.feetScreen), { head: m.headScreen, feet: m.feetScreen })
  await page.screenshot({ path: path.join(OUT, 'hero-0-roam.png') })
  await ev(`for (let i = 0; i < 20; i++) { d.press('Minus'); d.release('Minus') } d.step(1)`)
  check('hero: - zooms far out (MMO style)', (await ev('return me.rig.distT')) > 20, await ev('return me.rig.distT'))
  await ev(`me.rig.reset(); me.reset(-0.9, 0.3, 0.25); d.step(1.5)`)

  // focus ring: not on click, yes on keyboard (Tab)
  await page.mouse.click(60, 60)
  const ringClick = await page.evaluate(() => getComputedStyle(document.getElementById('me')).outlineStyle)
  await page.evaluate(() => { document.activeElement.blur(); })
  await page.keyboard.press('Tab')
  const ringTab = await page.evaluate(() => [document.activeElement.id, getComputedStyle(document.getElementById('me')).outlineStyle])
  check('focus ring: none after a click, shown after Tab', ringClick === 'none' && ringTab[0] === 'me' && ringTab[1] === 'solid', { ringClick, ringTab })

  // speech bubble: stands still facing the camera, bubble above him
  await ev(`me.reset(-0.9, 0.3, -1.4); me.steer = new d.three.Vector3(1, 0, 0.3); h.say('Hej! Välkommen in.', 3); d.step(1.5)`)
  m = await metrics()
  const camYaw = await ev('return me.faceCamera()')
  const bub = await page.evaluate(() => { const b = document.querySelector('.me-bubble'); return { shown: !b.hidden, text: b.textContent } })
  check('say: bubble shown', bub.shown && bub.text.startsWith('Hej'), bub)
  check('say: stops (walk target dropped) and faces the camera', m.state === 'idle' && !m.steer && Math.abs(Math.atan2(Math.sin(m.yaw - camYaw), Math.cos(m.yaw - camYaw))) < 0.25, { state: m.state, yaw: m.yaw, camYaw })
  await ev('d.view(0, 0.17, 7.6, [0.2, 0.85, -0.3])')
  await page.screenshot({ path: path.join(OUT, 'hero-1-say.png') })
  await ev('d.step(2)')
  check('say: bubble goes away by itself', await page.evaluate(() => document.querySelector('.me-bubble').hidden))

  // wave via the wheel: upper arm stays at/below the wing limit
  await ev(`h.emote('wave')`)
  const elev = await ev(`
    let max = -9
    for (let i = 0; i < 100; i++) { d.step(1/50); const av = me.avatar, T = d.three
      const up = av.torsoUp(new T.Vector3()); for (const s of ['Left', 'Right']) {
        const a = av.boneWorld(s + 'Arm', new T.Vector3()), b = av.boneWorld(s + 'ForeArm', new T.Vector3())
        max = Math.max(max, Math.asin(b.sub(a).normalize().dot(up))) } }
    return max`)
  check('wave: upper arm never above the wing limit (0.12 rad + 0.02)', elev < 0.14, +elev.toFixed(3))
  await ev('d.view(me.yaw, 0.12, 3.4, [me.pos.x, 1.0, me.pos.z]); d.step(0.01)')
  await page.screenshot({ path: path.join(OUT, 'hero-2-wave.png') })

  // standing still → stands tall, faces the camera, knees straighter, feet closer
  await ev(`me.reset(-0.6, 0.4, 1.2); d.step(0.4)`)
  const wide = await metrics()
  await ev('me.lastInput = -99; d.step(3.5)')
  const tall = await metrics()
  const gap = (m) => Math.hypot(m.feet[0][0] - m.feet[1][0], m.feet[0][2] - m.feet[1][2])
  const camYaw2 = await ev('return me.faceCamera()')
  check('stand tall: feet closer together', gap(tall) < gap(wide) - 0.04, { wide: +gap(wide).toFixed(3), tall: +gap(tall).toFixed(3) })
  check('stand tall: hips higher (straighter knees)', tall.hips[1] > wide.hips[1] + 0.02, { wide: wide.hips[1], tall: tall.hips[1] })
  check('stand tall: feet stay on the floor', Math.max(tall.feet[0][1], tall.feet[1][1]) < 0.16, tall.feet)
  check('stand tall: faces the camera', Math.abs(Math.atan2(Math.sin(tall.yaw - camYaw2), Math.cos(tall.yaw - camYaw2))) < 0.3, { yaw: tall.yaw, camYaw2 })
  for (const [name, off] of [['front', 0], ['side', Math.PI / 2]]) {
    await ev(`d.view(me.yaw + ${off}, 0.1, 3.4, [me.pos.x, 0.95, me.pos.z])`)
    await page.screenshot({ path: path.join(OUT, `hero-3-stand-${name}.png`) })
  }
  await ev('d.view(0, 0.17, 7.6, [0.2, 0.85, -0.3])')

  // coffee: a mug in the drinking hand, gone afterwards
  await ev(`h.emote('coffee'); d.step(4.4)`)
  const mug = await ev(`const T = d.three; const p = me.mug.getWorldPosition(new T.Vector3()); const head = me.avatar.boneWorld('Head', new T.Vector3()); return { vis: me.mug.visible, toHead: +p.distanceTo(head).toFixed(3) }`)
  check('coffee: mug in hand, at the mouth while drinking', mug.vis && mug.toHead < 0.3, mug)
  await ev('d.view(me.yaw + 0.5, 0.05, 2.0, [me.pos.x, 1.3, me.pos.z])')
  await page.screenshot({ path: path.join(OUT, 'hero-4-coffee.png') })
  await ev('d.step(6)')
  check('coffee: mug gone after the clip', !(await ev('return me.mug.visible')), await ev('return me.state'))

  // the monitor and the bubble follow what he does
  await ev(`d.view(0, 0.17, 7.6, [0.2, 0.85, -0.3]); d.chairHome(); d.place(0.2, 0.4, 0); d.press('KeyE'); d.release('KeyE')`)
  await ev(`for (let i = 0; i < 600 && me.state !== 'seated'; i++) d.step(1/30); for (let i = 0; i < 6; i++) { me.lastInput = me.clock; me.idleSince = me.clock; d.step(1) }`)
  const sc = await ev('return [me.desk.screen.scene, h.activity().activity]')
  check('screen: editor while typing', sc[0] === 'editor' && sc[1] === 'typing', sc)
  await ev(`h.say(h.line())`)
  const line = await page.evaluate(() => document.querySelector('.me-bubble').textContent)
  check('say: line() matches typing and names the case', /kod|komponent|klart/.test(line) && /Odyssey|Spintr|Qasa|Vromm/.test(line), line)
  const c = await ev('return me.desk.group.position.toArray()')
  await ev(`d.view(-0.35, 0.12, 1.9, [${c[0]}, 1.05, ${c[2]}])`)
  await page.screenshot({ path: path.join(OUT, 'hero-5-screen-editor.png') })
  await ev(`me.go('sleeping'); d.step(0.5)`)
  check('bubble closes when he falls asleep', await page.evaluate(() => document.querySelector('.me-bubble').hidden))
  await ev(`h.say('Testing with a user…')`)
  check('asleep: say() only shows Zzz…', (await page.evaluate(() => document.querySelector('.me-bubble').textContent)) === 'Zzz…')
  check('screen: saver (clock) while asleep', (await ev('return me.desk.screen.scene')) === 'saver')
  await ctx.close()
}

// ---------------------------------------------------------------- hero on a portfolio-like page: text, room, computer
{
  const { page, ctx, ev, metrics } = await open('page=1', { width: 1440, height: 900 })
  await ev('d.step(1)')
  const letters = await page.evaluate(() => document.querySelectorAll('.hero-text h1 span span').length)
  check('page: headline split into letter spans, accessible name kept', letters >= 12 && (await page.evaluate(() => document.querySelector('.hero-text h1').getAttribute('aria-label'))) === 'Daniel Lauding', letters)
  // walk into the text: letters near him move, the line does not re-wrap
  const h1Before = await page.evaluate(() => document.querySelector('.hero-text h1').getBoundingClientRect().height)
  await ev(`me.reset(-1.6, 0.6, -1.57); d.step(0.3); d.press('ArrowLeft'); d.step(1.0); d.release('ArrowLeft'); d.step(0.1)`)
  const moved = await page.evaluate(() => [...document.querySelectorAll('.hero-text span span')].filter((s) => s.style.transform).length)
  check('page: walking into the text pushes letters aside', moved > 2, moved)
  await ev(`d.press('Space'); d.step(0.05); d.release('Space'); d.step(0.2)`)
  const loose = await page.evaluate(() => [...document.querySelectorAll('.hero-text span span')].filter((s) => /rotate\((?!0\.0|-0\.0)/.test(s.style.transform)).length)
  check('page: a hop by the headline knocks letters loose', loose > 4, loose)
  await ev('d.step(1.2); me.reset(-0.9, 0.3, 0.25); d.step(4)')
  const settled = await page.evaluate(() => [...document.querySelectorAll('.hero-text span span')].filter((s) => s.style.transform).length)
  const h1After = await page.evaluate(() => document.querySelector('.hero-text h1').getBoundingClientRect().height)
  check('page: letters settle back, layout unchanged', settled === 0 && Math.abs(h1After - h1Before) < 1, { settled, h1Before, h1After })
  // past the edge: the camera follows and the page text slides along
  await ev(`me.reset(-0.9, 0.3, -1.57); d.view(0, 0.17, 7.6, [0.2, 0.85, -0.3]); d.press('ArrowLeft'); d.press('ShiftLeft'); d.step(2.5); d.release('ArrowLeft'); d.release('ShiftLeft'); d.step(1.5)`)
  const pan = await page.evaluate(() => document.querySelector('.hero-text').style.transform)
  check('page: far left → the page text slides with the scene', /translateX\(\d/.test(pan), pan)
  await ev(`me.reset(-0.9, 0.3, 0.25); d.step(4)`)
  check('page: back home → text back in place', (await page.evaluate(() => document.querySelector('.hero-text').style.transform)) === '')

  // V window, view toggle remembered, Z close-up hides him, O computer callback
  await page.keyboard.press('KeyV')
  await ev('d.step(1.5)')
  check('V opens the window', await ev('return me.desk.window.isOpen'))
  await ev('h.setView(false)')
  check('view off is remembered', (await page.evaluate(() => localStorage.getItem('me-view'))) === 'off' && !(await ev('return me.desk.window.view.visible')))
  await ev('h.setView(true)')
  await ev(`d.place(0.2, 0.4, 0); h.zoomScreen(true); d.step(1.5)`)
  check('Z: camera at the monitor, he is hidden from the close-up', (await ev('return [me.rig.focusAmount > 0.95, me.avatar.root.visible]')).join() === 'true,false')
  await ev('h.zoomScreen(false); d.step(1.5)')
  check('Z again: back, he is visible', await ev('return me.rig.focusAmount < 0.05 && me.avatar.root.visible'))
  await page.keyboard.press('KeyO')
  check('O near the desk → onComputer()', (await page.evaluate(() => document.body.dataset.computer)) === '1')

  // E near the desk with the chair kicked away: it rolls back to the desk, he sits facing the screen
  await ev(`d.placeChair(1.6, 1.3, 0.5); d.place(0.3, 0.5, 0); d.step(0.2); d.press('KeyE'); d.release('KeyE'); for (let i = 0; i < 600 && me.state !== 'seated'; i++) d.step(1/30); for (let i = 0; i < 4; i++) { me.lastInput = me.clock; me.idleSince = me.clock; d.step(1) }`)
  let m = await metrics()
  check('E near the desk: chair back at the desk, seated, typing upright', m.chair.home && m.state === 'seated' && m.typing > 0.9 && m.clip === 'work', { home: m.chair.home, state: m.state, typing: m.typing, clip: m.clip })
  // Space seated: chair + him hop together
  await ev(`d.press('Space'); d.release('Space'); d.step(0.2)`)
  const hop = await ev('return [me.chair.lift, me.avatar.root.position.y]')
  check('Space seated: chair and rider hop together', hop[0] > 0.2 && hop[1] > 0.2, hop)
  await ev('d.step(1.5)')
  check('…and land seated', (await metrics()).state === 'seated')

  // new emotes
  await ev(`d.press('KeyE'); d.release('KeyE'); for (let i = 0; i < 300 && me.state !== 'idle'; i++) d.step(1/30); me.reset(-0.6, 0.6, 0.4)`)
  for (const [emote, state] of [['lie', 'lying'], ['sideLie', 'sideLying'], ['handstand', 'handstand']]) {
    await ev(`me.reset(-0.6, 0.6, 0.4); d.step(0.3); h.emote('${emote}'); d.step(1)`)
    check(`emote ${emote} → ${state}`, (await metrics()).state === state, (await metrics()).state)
  }
  await ev('d.step(4)')
  check('handstand ends standing', (await metrics()).state === 'idle', (await metrics()).state)

  // only explicit input ends an emote: 20 mouse moves over the scene leave him lying
  await ev(`me.reset(-0.6, 0.6, 0.4); d.step(0.3); h.emote('lie'); d.step(1.5)`)
  for (let i = 0; i < 20; i++) {
    await page.mouse.move(500 + ((i * 47) % 800), 200 + ((i * 83) % 600))
    await ev('d.step(0.05)')
  }
  check('lying + 20 mouse moves → still lying', (await metrics()).state === 'lying', (await metrics()).state)
  await ev(`h.emote('sideLie'); d.step(1)`)
  for (let i = 0; i < 20; i++) {
    await page.mouse.move(1300 - ((i * 53) % 800), 150 + ((i * 61) % 650))
    await ev('d.step(0.05)')
  }
  check('side lying + 20 mouse moves → still side lying', (await metrics()).state === 'sideLying', (await metrics()).state)
  await ev(`me.go('idle'); d.step(1)`)

  // right-click: the object's own menu; on empty floor the emote wheel
  const seatXY = await ev('const s = me.chair.seatPoint(new d.three.Vector3()); return d.screenOf(s.x, s.y, s.z)')
  await page.mouse.click(seatXY[0], seatXY[1], { button: 'right' })
  const chairMenu = await page.evaluate(() => { const m = document.querySelector('.me-menu'); return m && !m.hidden ? [...m.querySelectorAll('button')].map((b) => b.textContent) : null })
  check('right-click the chair → its menu (Sätt dig …)', !!chairMenu && chairMenu.includes('Sätt dig'), chairMenu)
  await page.screenshot({ path: path.join(OUT, 'hero-6-chair-menu.png') })
  await page.keyboard.press('Escape')
  const mon = await ev('const T = d.three; const c = new T.Vector3(), n = new T.Vector3(); me.desk.monitor(c, n); return d.screenOf(c.x, c.y, c.z)')
  await page.mouse.click(mon[0], mon[1], { button: 'right' })
  const pcMenu = await page.evaluate(() => [...document.querySelectorAll('.me-menu button')].map((b) => b.textContent))
  check('right-click the computer → close-up / open the computer', pcMenu.includes('Närbild på skärmen') && pcMenu.includes('Öppna datorn'), pcMenu)
  await page.mouse.click(5, 5)
  await page.mouse.click(1250, 830, { button: 'right' })
  check('right-click empty floor → emote wheel', await page.evaluate(() => !document.querySelector('.me-wheel').hidden && document.querySelector('.me-menu').hidden))
  await page.keyboard.press('Escape')

  // the chair never ends up inside the desk or the wall
  await ev(`d.chairHome(); d.step(0.2); const T = d.three; const g = me.desk.group; const p = new T.Vector3(0, 0, 0).applyMatrix4(g.matrixWorld); me.chair.position.set(p.x, 0, p.z); d.step(0.1)`)
  const inDesk = await ev('return me.desk.heightUnder(me.chair.position.x, me.chair.position.z, 0.22) > 0.6')
  check('chair pushed into the desk → back out at once', !inDesk, await ev('return me.chair.position.toArray()'))

  // the room from behind: facade fades in, the inside window parts stay (seen through the window)
  const c = await ev('return me.desk.group.position.toArray()')
  await ev(`d.view(-0.35 + Math.PI, 0.3, 4, [${c[0]}, 1.3, ${c[2]}]); d.step(0.5)`)
  check('behind the wall: the facade outside is shown', await ev('return me.desk.window.outside.visible'))
  await ev(`d.view(0, 0.17, 7.6, [0.2, 0.85, -0.3]); d.step(0.5)`)
  check('in front: no facade, sand or sea', !(await ev('return me.desk.window.outside.visible')))
  await ev(`me.desk.window.setOutside(false); d.view(-0.35 + Math.PI, 0.3, 4, [${c[0]}, 1.3, ${c[2]}]); d.step(0.5)`)
  check('outside off + behind: window parts fade away (nothing floats)', await ev('return !me.desk.window.inside.visible && !me.desk.window.outside.visible'))
  await ev(`me.desk.window.setOutside(true); d.view(0, 0.17, 7.6, [0.2, 0.85, -0.3]); d.step(0.5)`)
  await ctx.close()
}

// ---------------------------------------------------------------- full-width hero: close-up, page sections, lights
{
  const { page, ctx, ev, metrics } = await open('page=full', { width: 1440, height: 900 })
  await ev('d.step(1)')
  // walk towards the camera: he comes up close, the head stays in the picture
  await ev(`d.press('ArrowDown'); d.step(4.1); d.release('ArrowDown'); d.step(0.8)`)
  let m = await metrics()
  const dist = await ev('const c = me.rig.camera.position; return Math.hypot(me.pos.x - c.x, me.pos.z - c.z)')
  const rect = await ev('return d.canvasRect()')
  check('close-up: he comes right up to the camera (1.6 m)', dist < 1.75 && dist > 1.5, +dist.toFixed(2))
  check('close-up: the head is in the picture', m.headScreen[1] > rect[1] + 10 && m.headScreen[1] < rect[1] + rect[3] * 0.6, { head: m.headScreen, rect })
  await page.screenshot({ path: path.join(OUT, 'hero-7-closeup.png') })
  // walking on into the camera never scrolls the page (nor makes him hop)
  await ev(`d.press('ArrowDown'); d.step(3)`)
  await sleep(600)
  await ev(`d.step(1); d.release('ArrowDown'); d.step(0.5)`)
  check('walking on at the front: no scroll, no hop', (await page.evaluate(() => scrollY)) === 0 && (await metrics()).state === 'idle', { scrollY: await page.evaluate(() => scrollY), state: (await metrics()).state })
  // Space at the front: he grabs the edge and pulls the next section up
  const workTop = await page.evaluate(() => document.getElementById('work').getBoundingClientRect().top + scrollY)
  await page.keyboard.press('Space')
  await ev('d.step(0.1)')
  check('Space at the front: he pulls (grabs the edge), no hop', (await metrics()).state === 'pulling', (await metrics()).state)
  await sleep(450)
  await ev('d.step(0.3)')
  await page.screenshot({ path: path.join(OUT, 'hero-8-pull.png') })
  await sleep(1000)
  check('…and the page is at the next section', Math.abs((await page.evaluate(() => scrollY)) - workTop) < 3, { scrollY: await page.evaluate(() => scrollY), workTop })
  await ev('h.prevSection()')
  await sleep(1100)
  check('prevSection → back to the top', (await page.evaluate(() => scrollY)) === 0, await page.evaluate(() => scrollY))
  await page.keyboard.press('KeyN')
  await sleep(1300)
  check('N → next section', Math.abs((await page.evaluate(() => scrollY)) - workTop) < 3)
  await page.evaluate(() => scrollTo(0, 0))
  await sleep(200)
  // lights out (L): night, the page is told
  await ev(`me.reset(1.2, 0.2, 0); d.step(0.3)`)
  await page.keyboard.press('KeyL')
  await ev('d.step(1.5)')
  check('L → lights out, onLights(false) (page dark)', await page.evaluate(() => document.body.classList.contains('dark')))
  await page.screenshot({ path: path.join(OUT, 'hero-9-night.png') })
  await page.keyboard.press('KeyL')
  await ev('d.step(1.5)')
  check('L again → lights on', !(await page.evaluate(() => document.body.classList.contains('dark'))))
  await ctx.close()
}

// ---------------------------------------------------------------- monitor close-up with a framed hero: the screen stays in the picture
for (const [w, h] of [[1440, 900], [1920, 1080], [1280, 1400]]) {
  const { page, ctx, ev } = await open('page=full', { width: w, height: h })
  await ev('d.step(1); h.zoomScreen(true)')
  for (const t of [0.5, 3]) {
    await ev(`d.step(${t === 0.5 ? 0.5 : 2.5})`)
    const v = await ev(`const T = d.three; const c = new T.Vector3(), n = new T.Vector3(); me.desk.monitor(c, n);
      // the monitor's four corners on screen
      const g = me.desk.group, out = []
      for (const [x, y] of [[-0.42, -0.2], [0.42, -0.2], [-0.42, 0.2], [0.42, 0.2]]) {
        const p = new T.Vector3(0.05 + x, 1.16 + y, -0.08).applyMatrix4(g.matrixWorld).project(me.rig.camera); out.push([+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(3)]) }
      return out`)
    const inPic = v.every(([x, y, z]) => Math.abs(x) < 1 && Math.abs(y) < 1 && z < 1)
    check(`zoomScreen ${w}×${h} after ${t}s: the whole monitor is in the picture`, inPic, v)
    await page.screenshot({ path: path.join(OUT, `zoom-${w}x${h}-${t}s.png`) })
  }
  check(`zoomScreen ${w}×${h}: onZoom(true) – the page hides its text`, await page.evaluate(() => document.body.classList.contains('zoomed')))
  await ev('h.zoomScreen(false); d.step(2)')
  check(`zoomScreen ${w}×${h}: onZoom(false)`, !(await page.evaluate(() => document.body.classList.contains('zoomed'))))
  check(`zoomScreen ${w}×${h}: back to the framed view`, await ev('return me.rig.focusAmount < 0.01 && me.rig.camera.view && me.rig.camera.view.enabled'))
  await ctx.close()
}

// ---------------------------------------------------------------- scrollOnWalk without sections: Space at the front = one screen down
{
  const { page, ctx, ev, metrics } = await open('scroll=1', { width: 1280, height: 800 })
  await ev(`d.press('ArrowDown'); d.step(5); d.release('ArrowDown'); d.step(0.5)`)
  check('no sections: walking to the front does not scroll', (await page.evaluate(() => scrollY)) === 0)
  await page.keyboard.press('Space')
  await sleep(1200)
  const y = await page.evaluate(() => scrollY)
  check('no sections: Space at the front → one screen down', y > 500, y)
  // away from the front Space is a hop as always
  await page.evaluate(() => scrollTo(0, 0))
  await sleep(300) // the scene is back on screen (keys listen only while it is)
  await ev(`me.reset(-0.9, 0.3, 0.25); d.step(0.5)`)
  await page.keyboard.press('Space')
  await ev('d.step(0.1)')
  check('Space elsewhere: a hop', (await metrics()).state === 'jump', (await metrics()).state)
  await ctx.close()
}

// ---------------------------------------------------------------- mobile (touch, game pad)
{
  const { page, ctx, ev, metrics } = await open('mode=mobile', { width: 390, height: 844 }, true)
  const cdp = await ctx.newCDPSession(page)
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i })) })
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
  const centre = (sel) => page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }, sel)
  const playing = () => page.evaluate(() => document.getElementById('me').classList.contains('me-playing'))

  await ev('d.step(1)')
  let m = await metrics()
  const rect = await ev('return d.canvasRect()')
  const inside = (p) => p[0] > rect[0] && p[0] < rect[0] + rect[2] && p[1] > rect[1] && p[1] < rect[1] + rect[3]
  const deskEnd = await ev('const T = d.three; const g = me.desk.group; const b = me.desk.deskBox; const p = new T.Vector3(b.max.x, 0.8, b.min.z).applyMatrix4(g.matrixWorld); return d.screenOf(p.x, p.y, p.z)')
  check('mobile: he is in frame (head + feet)', inside(m.headScreen) && inside(m.feetScreen), { head: m.headScreen, feet: m.feetScreen, rect })
  check('mobile: the desk is in frame (far corner)', inside(deskEnd), deskEnd)
  check('mobile: starts as part of the page (pan-y, "Tryck för att styra")', !(await playing()) && await page.evaluate(() => getComputedStyle(document.querySelector('#me canvas')).touchAction === 'pan-y' && getComputedStyle(document.querySelector('.me-start')).display !== 'none'))
  await page.screenshot({ path: path.join(OUT, 'mobile-0-start.png') })

  // before play mode: a vertical drag on the scene scrolls the page, nothing else happens
  const sy0 = await page.evaluate(() => scrollY)
  await drag([200, rect[1] + rect[3] * 0.7], [200, rect[1] + rect[3] * 0.25], 160, 8)
  await sleep(400)
  const sy1 = await page.evaluate(() => scrollY)
  check('mobile: before play mode a vertical drag scrolls the page', sy1 > sy0 + 60 && !(await playing()), { sy0, sy1 })
  await page.evaluate(() => scrollTo(0, 0))
  await sleep(200)

  // a tap on the scene starts play mode
  await tap(200, rect[1] + rect[3] * 0.4)
  check('mobile: tap → play mode (touch-action none, controls shown)', (await playing()) && await page.evaluate(() => getComputedStyle(document.querySelector('#me canvas')).touchAction === 'none'))
  const btnInfo = await page.evaluate(() => [...document.querySelectorAll('.me-arc button')].map((b) => {
    const r = b.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return [b.getAttribute('aria-label'), Math.round(r.width), b.contains(top)]
  }))
  check('mobile: arc buttons on top, thumb-sized (≥ 52 px; ⟲ may be smaller)', btnInfo.every(([l, w, top]) => top && (w >= 52 || /Återställ/.test(l))), btnInfo)

  // left thumb: joystick where it lands. Up = into the room (away from the camera)
  m = await metrics()
  let z0 = m.pos[2]
  const L = [90, rect[1] + rect[3] * 0.72]
  await touch('touchStart', [L])
  await touch('touchMove', [[L[0], L[1] - 20]])
  await touch('touchMove', [[L[0], L[1] - 26]])
  await sleep(80) // pointermoves are delivered per frame
  await ev('d.step(1.2)')
  m = await metrics()
  check('mobile: small push up → walks into the room', m.state === 'walk' && m.pos[2] < z0 - 0.4, { state: m.state, z0, z: m.pos[2] })
  await touch('touchMove', [[L[0], L[1] - 66]])
  await touch('touchMove', [[L[0], L[1] - 70]])
  await page.waitForFunction(() => window.__me.me.pad && window.__me.me.pad.run, null, { timeout: 2000 }).catch(() => {})
  await ev('d.step(0.4)')
  check('mobile: full push → runs', (await metrics()).state === 'run', { state: (await metrics()).state, pad: await ev('return me.pad') })
  await page.screenshot({ path: path.join(OUT, 'mobile-1-stick.png') })
  await touch('touchEnd', [])
  await ev('d.step(0.6)')
  check('mobile: let go → stops', (await metrics()).state === 'idle', (await metrics()).state)
  await ev('me.reset(-0.45, 0.35, 0.3); d.step(0.3)')

  // keep pushing right: stops at the frame edge
  await touch('touchStart', [L])
  await touch('touchMove', [[L[0] + 30, L[1]]])
  await sleep(80)
  await ev('d.step(9)')
  m = await metrics()
  await touch('touchEnd', [])
  check('mobile: walking stops at the frame edge (feet + head in view)', inside(m.feetScreen) && inside(m.headScreen), { feet: m.feetScreen, head: m.headScreen, state: m.state })
  await page.screenshot({ path: path.join(OUT, 'mobile-2-edge.png') })
  await ev('me.reset(-0.45, 0.35, 0.3); d.chairHome(); d.step(0.5)')

  // right thumb: drag = turn the camera (he does not walk)
  const yaw0 = await ev('return me.rig.yawT')
  const x0 = (await metrics()).pos[0]
  await drag([300, rect[1] + rect[3] * 0.35], [200, rect[1] + rect[3] * 0.4], 300, 8)
  await ev('d.step(0.5)')
  const yaw1 = await ev('return me.rig.yawT')
  check('mobile: right-half drag turns the camera, no walking', Math.abs(yaw1 - yaw0) > 0.5 && Math.abs((await metrics()).pos[0] - x0) < 0.05, { yaw0, yaw1 })

  // pinch: zoom, clamped
  const d0 = await ev('return me.rig.distT')
  const c = [195, rect[1] + rect[3] * 0.4]
  await touch('touchStart', [[c[0] - 40, c[1]], [c[0] + 40, c[1]]])
  for (let i = 1; i <= 8; i++) { const r = 40 + i * 14; await touch('touchMove', [[c[0] - r, c[1]], [c[0] + r, c[1]]]); await sleep(20) }
  await touch('touchEnd', [])
  const d1 = await ev('return me.rig.distT')
  await touch('touchStart', [[c[0] - 120, c[1]], [c[0] + 120, c[1]]])
  for (let i = 1; i <= 8; i++) { const r = 120 - i * 14; await touch('touchMove', [[c[0] - r, c[1]], [c[0] + r, c[1]]]); await sleep(20) }
  await touch('touchEnd', [])
  const d2 = await ev('return me.rig.distT')
  const home = await ev('return me.rig.distT') // after pinch in
  check('mobile: pinch zooms within limits (never tiny, never into him)', d1 < d0 && d1 >= d0 * 0.59 && d2 > d1 && d2 <= d0 * 1.31, { d0, d1, d2 })
  await ev('d.step(1)')
  await page.screenshot({ path: path.join(OUT, 'mobile-3-pinch.png') })
  await tap(...(await centre('.me-b-reset')))
  await ev('d.step(1.5)')
  check('mobile: ⟲ resets the view', Math.abs((await ev('return me.rig.distT')) - d0) < 0.01 && Math.abs((await ev('return me.rig.yawT')) - yaw0) < 0.01)

  // Hop, Sit ⇄ Stand, Emotes
  await tap(...(await centre('.me-b-hop')))
  await ev('d.step(0.1)')
  check('mobile: ⬆ → hop', (await metrics()).state === 'jump', (await metrics()).state)
  await ev('d.step(1.5)')
  await tap(...(await centre('.me-b-sit')))
  await ev(`for (let i = 0; i < 600 && me.state !== 'seated'; i++) d.step(1/30); d.step(3)`)
  m = await metrics()
  const sitLabel = await page.evaluate(() => document.querySelector('.me-b-sit').getAttribute('aria-label'))
  check('mobile: 🪑 → seated at the desk, typing; button now "Res dig"', m.state === 'seated' && m.typing > 0.9 && sitLabel === 'Res dig', { state: m.state, typing: m.typing, sitLabel })
  await page.screenshot({ path: path.join(OUT, 'mobile-4-seated.png') })
  // seated: the stick rides the chair
  await touch('touchStart', [L]); await touch('touchMove', [[L[0], L[1] + 30]])
  await sleep(80)
  await ev('d.step(0.6)')
  check('mobile: seated + stick → rides the chair', (await metrics()).state === 'ridingChair', (await metrics()).state)
  await touch('touchEnd', [])
  await ev('d.step(1.5)')
  await tap(...(await centre('.me-b-sit')))
  await ev('d.step(0.1)')
  check('mobile: 🧍 → stands up', (await metrics()).state === 'standingUp', (await metrics()).state)
  await ev(`for (let i = 0; i < 300 && me.state !== 'idle'; i++) d.step(1/30); d.step(0.3)`)

  await tap(...(await centre('.me-b-emo')))
  await sleep(500) // the ring animates out from the centre
  const wheelItems = await page.evaluate(() => { const w = document.querySelector('.me-wheel'); return w.hidden ? null : [...w.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')) })
  check('mobile: 😊 opens the emote wheel (incl. Titta hit, Ligg ner, Vinka)', !!wheelItems && ['Titta hit', 'Ligg ner', 'Vinka'].every((x) => wheelItems.includes(x)), wheelItems)
  await page.screenshot({ path: path.join(OUT, 'mobile-5-wheel.png') })
  const lie = await page.evaluate(() => { const b = [...document.querySelectorAll('.me-wheel button')].find((b) => b.getAttribute('aria-label') === 'Ligg ner'); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })
  await tap(...lie)
  await ev('d.step(3)')
  m = await metrics()
  check('mobile: Ligg ner → lying on the floor', m.state === 'lying' && m.hips[1] < 0.2, { state: m.state, hips: m.hips })
  await page.screenshot({ path: path.join(OUT, 'mobile-6-lying.png') })
  await tap(...(await centre('.me-b-hop')))
  await ev('d.step(1.2)')
  check('mobile: ⬆ while lying gets him up', (await metrics()).state !== 'lying', (await metrics()).state)

  // Done → page scrolls again
  await tap(...(await centre('.me-done')))
  check('mobile: Klar → back to scrolling', !(await playing()) && await page.evaluate(() => getComputedStyle(document.querySelector('#me canvas')).touchAction === 'pan-y'))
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
  await ev('d.step(1.5)')
  // horizontal swipe in the strip's band → walks that way; vertical is left to the page
  const cdp = await ctx.newCDPSession(page)
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i })) })
  let x0 = (await metrics()).pos[0]
  const by = bar[0] + 40
  await touch('touchStart', [[120, by]]); await touch('touchMove', [[220, by + 4]]); await touch('touchMove', [[300, by + 6]]); await touch('touchEnd', [])
  await ev('d.step(3)')
  let m = await metrics()
  check('strip on phone: swipe right → walks right', m.pos[0] > x0 + 1, { from: x0, to: m.pos[0] })
  x0 = m.pos[0]
  await touch('touchStart', [[200, by]]); await touch('touchMove', [[204, by - 80]]); await touch('touchMove', [[206, by - 160]]); await touch('touchEnd', [])
  await ev('d.step(2)')
  check('strip on phone: vertical drag does not walk', Math.abs((await metrics()).pos[0] - x0) < 0.05, (await metrics()).pos[0])
  await ev('h.walkTo(0.1); d.step(8)')
  m = await metrics()
  check('walkTo(0.1) → near the left of the strip', m.pos[0] < m.bounds.minX + (m.bounds.maxX - m.bounds.minX) * 0.2, { x: m.pos[0], b: m.bounds })
  x0 = m.pos[0]
  await ev('h.step(1); d.step(3)')
  check('step(1) → a step right', (await metrics()).pos[0] > x0 + 0.8, (await metrics()).pos[0])
  await ev('d.step(3)')
  const tall = await metrics()
  check('strip: standing still he stands tall facing the viewer', Math.abs(tall.yaw) < 0.3, tall.yaw)
  await page.screenshot({ path: path.join(OUT, 'strip-5-phone.png'), clip: { x: 0, y: bar[0] - 20, width: 390, height: bar[1] - bar[0] + 20 } })
  await ctx.close()
}

fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
console.log(`\n${report.length - fails}/${report.length} checks ok → ${OUT}`)
await browser.close()
process.exit(fails ? 1 : 0)
