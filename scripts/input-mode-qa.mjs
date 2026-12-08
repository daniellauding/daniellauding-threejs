// QA for the input mode (src/input/inputMode.ts) on a touch-capable desktop: a Windows
// laptop with a touch screen and a mouse (Chrome, wide screen). The mouse gets the desktop UI:
// pointer lock on a click (raw movementX, so turning never stops at the screen edge),
// "Click to play" after the lock is lost, the fullscreen button / Shift+Enter / Esc menu entry,
// fullscreen also takes the mouse; no joystick. The first touch switches to the touch UI, the
// mouse switches back. The browser APIs are stubbed (headless cannot lock or go fullscreen).
//
//   npm run build && npx vite preview --port 4831 &
//   SCENE_URL=http://localhost:4831/?test=1 node scripts/input-mode-qa.mjs   → qa/input-mode/*.png
//   env: SCENE_URL, OUT, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:4831/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/input-mode')
fs.mkdirSync(OUT, { recursive: true })
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 2000, height: 1000 }, hasTouch: true, userAgent: UA })
page.setDefaultTimeout(600000)
const errors = []
page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
await page.goto(URL_)
await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 300000 })
const ev = (code) => page.evaluate(`(async () => {
  const G = window.__game
  const wait = (ms) => new Promise(r => setTimeout(r, ms))
  const C = document.getElementById('canvas')
  const vis = (sel) => { const e = document.querySelector(sel); return !!e && !e.hidden && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0 }
  ${code}
})()`)
const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })

const device = await ev(`return { coarse: matchMedia('(pointer: coarse)').matches, anyFine: matchMedia('(any-pointer: fine)').matches, touchPoints: navigator.maxTouchPoints }`)
console.log('     device:', JSON.stringify(device))

// stub the lock and fullscreen (headless refuses both)
await ev(`
  window.__lockCalls = 0; window.__fsCalls = 0; window.__kbLock = 0
  C.requestPointerLock = () => { window.__lockCalls++; return Promise.resolve() }
  let fakeLock = null
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => fakeLock })
  window.__setLock = (on) => { fakeLock = on ? C : null; document.dispatchEvent(new Event('pointerlockchange')) }
  document.exitPointerLock = () => window.__setLock(false)
  let fs = null
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fs })
  document.documentElement.requestFullscreen = () => { window.__fsCalls++; fs = document.documentElement; document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve() }
  document.exitFullscreen = () => { fs = null; document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve() }
  if (navigator.keyboard) navigator.keyboard.lock = () => { window.__kbLock++; return Promise.resolve() }`)

// ---- the mouse: desktop UI
await page.mouse.move(1000, 500); await page.mouse.move(1040, 520); await page.waitForTimeout(300)
const desk = await ev(`return { touchUi: document.documentElement.classList.contains('touch-ui'), joystick: vis('#mobile-controls'), bar: vis('#mobile-bar'), hints: vis('#instructions'), fsBtn: vis('#fullscreen-btn') }`)
check('mouse on a touch-capable screen: desktop UI (no joystick or touch bar, key hints, fullscreen button)', !desk.touchUi && !desk.joystick && !desk.bar && desk.hints && desk.fsBtn, desk)
await shot('1-mouse-desktop-ui')

// first person by key, then a click on the view takes the lock
await page.keyboard.press('KeyF'); await page.waitForTimeout(500)
await ev(`window.__lockCalls = 0`)
await page.mouse.click(1000, 500); await page.waitForTimeout(300)
const lock = await ev(`return { calls: window.__lockCalls, fp: !G.cam.thirdPerson }`)
check('first person: a click on the view asks for the pointer lock', lock.fp && lock.calls >= 1, lock)

// locked: moving left keeps turning left however far (raw movementX, no screen edge)
await ev(`window.__setLock(true)`)
const turn = await ev(`const y0 = G.cam.yaw
  for (let i = 0; i < 60; i++) { C.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: -40, movementY: 0, clientX: 0, clientY: 500 })); await wait(5) }
  return { turned: +(G.cam.yaw - y0).toFixed(2) }`)
check('locked: 60 moves to the left at the screen edge keep turning left (yaw grows ~7 rad)', turn.turned > 5, turn)

// the browser takes the lock (Alt-Tab, Esc): "Click to play", and the click takes it back
await ev(`window.__setLock(false); await wait(150)`)
const lost = await ev(`const o = document.getElementById('play-overlay'); return { overlay: !!o && !o.classList.contains('hidden') }`)
check('lock lost: "Click to play" shows', lost.overlay, lost)
await shot('2-click-to-play')
await ev(`window.__lockCalls = 0`)
await page.mouse.click(1000, 500); await page.waitForTimeout(300)
const back = await ev(`return { calls: window.__lockCalls }`)
check('"Click to play": the click asks for the lock again', back.calls >= 1, back)
await ev(`window.__setLock(true)`)

// fullscreen: the button, Shift+Enter and the Esc menu; going fullscreen also takes the mouse and Esc
await ev(`window.__setLock(false); window.__lockCalls = 0`)
await page.click('#fullscreen-btn'); await page.waitForTimeout(400)
const fsr = await ev(`return { fs: window.__fsCalls, lock: window.__lockCalls, kb: window.__kbLock, hasKb: !!navigator.keyboard }`)
check('fullscreen button: requestFullscreen, then the pointer lock (and Esc kept by the keyboard lock where there is one)', fsr.fs === 1 && fsr.lock >= 1 && (!fsr.hasKb || fsr.kb >= 1), fsr)
await ev(`await document.exitFullscreen()`)
await page.keyboard.press('Shift+Enter'); await page.waitForTimeout(300)
const viaKey = await ev(`return { fs: window.__fsCalls, chat: document.getElementById('chat-input')?.classList.contains('active') }`)
check('Shift+Enter: fullscreen (the chat stays shut)', viaKey.fs === 2 && !viaKey.chat, viaKey)
await ev(`await document.exitFullscreen(); window.__setLock(false)`)
const menuFs = await ev(`const m = document.querySelector('#game-menu [data-action="fullscreen"]'); return { entry: !!m && !m.hidden }`)
check('Esc menu: the Fullscreen entry is there', menuFs.entry, menuFs)

// ---- a touch: the touch UI; the mouse again: back
await page.touchscreen.tap(900, 600); await page.waitForTimeout(400)
const tch = await ev(`return { touchUi: document.documentElement.classList.contains('touch-ui'), joystick: vis('#mobile-controls'), fsBtn: vis('#fullscreen-btn'), wantsLockOff: true }`)
check('first touch: the touch UI (joystick and action bar), no fullscreen button', tch.touchUi && tch.joystick && !tch.fsBtn, tch)
await shot('3-touch-ui')
await page.mouse.move(1200, 500); await page.mouse.move(1260, 520); await page.waitForTimeout(300)
const again = await ev(`return { touchUi: document.documentElement.classList.contains('touch-ui'), joystick: vis('#mobile-controls'), fsBtn: vis('#fullscreen-btn') }`)
check('the mouse again: back to the desktop UI', !again.touchUi && !again.joystick && again.fsBtn, again)

// first person on desktop shows a weapon (the pistol, drawn with 6)
await page.keyboard.press('Digit6')
const fp = await ev(`for (let i = 0; i < 150 && !(G.arsenal.current === 'pi' && G.weapon.holding); i++) await wait(100)
  if (G.cam.thirdPerson) G.toggleFpsMode(); await wait(800); return { cur: G.arsenal.current, vm: G.weapon.models.viewGroup.visible }`)
check('first person on desktop: 6 draws the pistol and it is on screen', fp.cur === 'pi' && fp.vm, fp)
await shot('4-fp-pistol-2000')

check('no page errors', errors.length === 0, errors.slice(0, 3))
console.log(fails ? `${fails} FAILED` : 'all ok', '→', OUT)
await browser.close()
process.exit(fails ? 1 : 0)
