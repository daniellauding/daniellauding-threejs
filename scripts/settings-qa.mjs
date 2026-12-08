// QA for Esc → Settings (src/input/settings.ts, src/ui/settingsPanel.ts): mouse sensitivity
// turns the view in proportion, invert Y flips it, the FOV slider sets first person's view,
// a rebound key does the action (and the old key no longer does), a clash is flagged, the
// hint line follows the keys, everything survives a reload, and Reset puts it all back.
//
//   npm run build && npx vite preview --port 4831 &
//   SCENE_URL=http://localhost:4831/?test=1 node scripts/settings-qa.mjs   → qa/settings/*.png
//   env: SCENE_URL, OUT, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:4831/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/settings')
fs.mkdirSync(OUT, { recursive: true })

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
const load = async () => {
  await page.goto(URL_ + (URL_.includes('?') ? '&' : '?') + 'mp=0')
  await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 300000 })
}
await load()
await page.evaluate(() => localStorage.removeItem('gubbe-settings'))
await load()
const ev = (code) => page.evaluate(`(async () => {
  const G = window.__game
  const frame = () => new Promise(r => requestAnimationFrame(() => r()))
  const game = async (s) => { let t = 0, last = performance.now(); while (t < s) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now } }
  const C = document.getElementById('canvas')
  const move = async (dx, dy) => { for (let i = 0; i < 10; i++) { C.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: dx / 10, movementY: dy / 10 })); await frame() } }
  const panel = () => document.querySelector('.settings-panel')
  const setRange = (id, v) => { const i = document.getElementById(id); i.value = String(v); i.dispatchEvent(new Event('input', { bubbles: true })) }
  ${code}
})()`)

// first person, so the mouse always looks
await ev(`if (G.cam.thirdPerson) G.toggleFpsMode(); await game(0.6)`)

// ---- open Settings from the Esc menu
await page.keyboard.press('Escape'); await page.waitForTimeout(400)
await page.click('#game-menu [data-action="settings"]'); await page.waitForTimeout(300)
const open = await ev(`return { panel: !!panel() && !panel().hidden, main: document.querySelector('#game-menu .menu-panel:not(.settings-panel)').hidden, rows: panel().querySelectorAll('.set-key').length }`)
check('Esc → Settings opens the panel in place of the menu, with a key row per action', open.panel && open.main && open.rows >= 19, open)
await page.screenshot({ path: path.join(OUT, '1-settings.png') })

// ---- sensitivity: 2× turns twice as far
const turn = async () => ev(`const y0 = G.cam.yaw; await move(100, 0); return G.cam.yaw - y0`)
await page.keyboard.press('Escape'); await page.waitForTimeout(200); await page.keyboard.press('Escape'); await page.waitForTimeout(300)
const t1 = await turn()
await ev(`document.querySelector('#game-menu').classList.remove('hidden'); setRange('set-sens', 2); document.querySelector('#game-menu').classList.add('hidden')`)
const t2 = await turn()
check('mouse sensitivity 2×: the same move turns twice as far', Math.abs(t2 / t1 - 2) < 0.05, { t1, t2 })
// ---- invert Y
const pitch = async () => ev(`const p0 = G.cam.pitch; await move(0, -60); const d = G.cam.pitch - p0; await move(0, 60); return d`)
const up = await pitch()
await ev(`setRange('set-sens', 1); const c = document.getElementById('set-invert'); c.checked = true; c.dispatchEvent(new Event('change'))`)
const upInv = await pitch()
check('invert Y: mouse up now looks down', Math.sign(up) === -Math.sign(upInv) && Math.abs(up) > 0.05, { up, upInv })
await ev(`const c = document.getElementById('set-invert'); c.checked = false; c.dispatchEvent(new Event('change'))`)
// ---- FOV
const fov = await ev(`setRange('set-fov', 100); await game(1.2); return Math.round(G.camera.fov)`)
check('FOV 100: first person shows 100°', Math.abs(fov - 100) <= 1, fov)

// ---- rebind jump to J: J jumps, Space does not
await ev(`G.toggleFpsMode(); await game(0.5)`)
await page.keyboard.press('Escape'); await page.waitForTimeout(300)
await page.click('#game-menu [data-action="settings"]'); await page.waitForTimeout(200)
const jumpRow = await ev(`const rows = [...panel().querySelectorAll('.set-key')]; const i = rows.findIndex((r) => r.firstChild.textContent === 'Jump'); rows[i].querySelector('button').setAttribute('data-test', 'jump'); return i`)
await page.click('[data-test="jump"]'); await page.keyboard.press('KeyJ'); await page.waitForTimeout(200)
const label = await ev(`return document.querySelector('[data-test="jump"]').textContent`)
check('rebinding: click Jump, press J: it shows J', label === 'J', label)
await page.keyboard.press('Escape'); await page.waitForTimeout(200); await page.keyboard.press('Escape'); await page.waitForTimeout(300)
const jumpBy = async (k) => { await ev(`G.player.velocity.set(0, 0, 0); await game(0.6)`); await page.keyboard.down(k); const v = await ev(`let m = 0; for (let i = 0; i < 10; i++) { await frame(); m = Math.max(m, G.player.velocity.y) } return +m.toFixed(1)`); await page.keyboard.up(k); await ev(`await game(1)`); return v }
const vj = await jumpBy('KeyJ')
const vs = await jumpBy('Space')
check('J jumps now, Space no longer does', vj > 2 && vs < 0.5, { vj, vs })
const hint = await ev(`return document.getElementById('instructions').textContent`)
check('the hint line says J jump', /\bJ jump\b/.test(hint), hint)

// ---- a clash: Move forward on J too
await page.keyboard.press('Escape'); await page.waitForTimeout(300)
await page.click('#game-menu [data-action="settings"]'); await page.waitForTimeout(200)
await ev(`const rows = [...panel().querySelectorAll('.set-key')]; rows.find((r) => r.firstChild.textContent === 'Move forward').querySelector('button').setAttribute('data-test', 'fwd')`)
await page.click('[data-test="fwd"]'); await page.keyboard.press('KeyJ'); await page.waitForTimeout(200)
const clash = await ev(`return [...panel().querySelectorAll('.set-warn')].filter((w) => !w.hidden).map((w) => w.textContent)`)
check('a clash is flagged on the action that loses the key', clash.length === 1 && /Also Move forward/.test(clash[0]), clash)
await page.screenshot({ path: path.join(OUT, '2-clash.png') })
await page.click('[data-test="fwd"]'); await page.keyboard.press('KeyW'); await page.waitForTimeout(200)

// ---- it survives a reload
await ev(`setRange('set-sens', 1.5)`)
await load()
const kept = await ev(`const s = JSON.parse(localStorage.getItem('gubbe-settings')); return { sens: s.sens, jump: s.keys.jump, hint: document.getElementById('instructions').textContent.includes('J jump') }`)
check('after a reload: sensitivity 1.5 and J for jump are still set (and in the hint line)', kept.sens === 1.5 && kept.jump === 'KeyJ' && kept.hint, kept)

// ---- Reset to default
await page.keyboard.press('Escape'); await page.waitForTimeout(300)
await page.click('#game-menu [data-action="settings"]'); await page.waitForTimeout(200)
await page.click('.settings-panel >> text=Reset to default'); await page.waitForTimeout(200)
const def = await ev(`return { hint: document.getElementById('instructions').textContent, sens: document.getElementById('set-sens').value }`)
check('Reset to default: keys and sliders back (the hint line as shipped)', def.sens === '1' && def.hint.startsWith('Click mouse look | Right aim | WASD move') && def.hint.includes('Space jump'), def)
await page.evaluate(() => localStorage.removeItem('gubbe-settings'))

check('no page errors', errors.length === 0, errors.slice(0, 3))
console.log(fails ? `${fails} FAILED` : 'all ok', '→', OUT)
await browser.close()
process.exit(fails ? 1 : 0)
