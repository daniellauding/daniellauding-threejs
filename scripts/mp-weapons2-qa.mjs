// Multiplayer check for weapons 2: machinegun damage, a rocket's splash (server-side),
// the explosion seen by the other player, a horse under a mounted player, health in the HUD.
//
//   npx wrangler dev --port 2001 &   npm run build && npx vite preview --port 4813 &
//   SCENE_URL=http://localhost:4813/ PARTY=localhost:2001 node scripts/mp-weapons2-qa.mjs
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const BASE = process.env.SCENE_URL ?? 'http://localhost:4813/'
const PARTY = process.env.PARTY ?? 'localhost:2001'
const OUT = path.resolve(process.env.OUT ?? 'qa/w2')
fs.mkdirSync(OUT, { recursive: true })
const url = `${BASE}?test=1&mp=1&party=${encodeURIComponent(PARTY)}`
let fails = 0
const check = (name, ok, info) => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`) }
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const errors = []

async function join(name, character) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(`${name}: ${e.message}`) })
  await page.goto(url)
  await page.waitForSelector('#mp-lobby:not(.hidden)', { timeout: 30000 })
  await page.fill('#mp-name', name)
  await page.click(`.mp-char[data-id="${character}"]`)
  await page.waitForFunction(() => !document.querySelector('#mp-lobby button[type=submit]').disabled, null, { timeout: 120000 })
  await page.click('#mp-lobby button[type=submit]')
  await page.waitForFunction(() => window.__net && window.__net.id && window.__game.weapon.holding && !window.__net.spawning, null, { timeout: 30000 })
  page.ev = (code) => page.evaluate(`(async () => { const G = window.__game, N = window.__net, T = G.THREE, A = G.arsenal; const wait = (ms) => new Promise(r => setTimeout(r, ms)); ${code} })()`)
  return page
}

const a = await join('Ann', 'daniel-red')
const b = await join('Ben', 'daniel-blue')
await a.waitForFunction(() => window.__net.remotes.map.size === 1, null, { timeout: 10000 }).catch(() => {})
check('server speaks weapons 2 (features 1); health is the server\'s', await a.ev(`return N.features >= 1 && A.health.server && !document.getElementById('q-hud').classList.contains('hidden')`))

// A gets the machinegun and rockets (pickups), stands 8 m from B
await a.ev(`for (const w of ['mg', 'rl']) { const p = A.pickups.list.find(p => p.kind === 'weapon' && p.weapon === w); G.player.position.set(p.pos.x, 0, p.pos.z); await wait(400) }`)
await a.ev(`G.player.position.set(0, 0, 8); G.player.facingYaw = Math.PI; await wait(50)`)
await b.ev(`G.player.position.set(0, 0, 0); G.player.velocity.set(0,0,0); await wait(50)`)
await new Promise((r) => setTimeout(r, 1200))
await a.ev(`G.toggleFpsMode(); await wait(300); document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2' })); await wait(500); G.cam.yaw = 0; G.cam.pitch = Math.atan2(1.1 - 1.7, 8); await wait(300)`)
const hp0 = await b.ev(`return A.health.hp`)
await a.ev(`A['held'] = true; G.weapon.shoot(); await wait(700); A['held'] = false; await wait(600)`)
const hp1 = await b.ev(`return A.health.hp`)
check('MG bullets hurt B (server-checked, 8 each), B\'s HUD follows', hp1 < hp0 && hp1 % 4 === 0 && (await b.ev(`return document.querySelector('#q-hud .q-hp b').textContent`)) === String(hp1), { hp0, hp1 })

// rocket at B's feet: splash from the server, B sees the blast and is pushed
await b.ev(`window.__booms = 0; const o = A.remoteExplosion.bind(A); A.remoteExplosion = (...x) => { window.__booms++; return o(...x) }`)
await a.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3' })); await wait(600); G.cam.pitch = Math.atan2(0.2 - 1.7, 8); await wait(300); G.weapon.shoot(); await wait(1500)`)
const after = await b.ev(`return { hp: A.health.hp, booms: window.__booms, dead: N.dead }`)
check('rocket: B sees the explosion and takes splash damage (or is fragged)', after.booms >= 1 && (after.hp < hp1 || after.dead), after)
const feed = await a.ev(`return document.getElementById('mp-feed').textContent`)
check('kill feed names the weapon when it frags', !after.dead || /Ann.*(MG|RL).*Ben/.test(feed), feed)

// B on a horse: A sees a horse under B
await b.ev(`await new Promise(r => { const t = setInterval(() => { if (!N.dead) { clearInterval(t); r() } }, 100) }); await wait(500); G.tps.mount.press(); await wait(1600)`)
await new Promise((r) => setTimeout(r, 900))
check('mounted B: others see a horse under him', await a.ev(`const r = [...N.remotes.map.values()][0]; return !!r['horse'] && r.root.position.y > 0.5`))
await a.screenshot({ path: path.join(OUT, 'mp-w2-a.png') })

check('no page errors', errors.length === 0, errors.slice(0, 5))
await browser.close()
console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
