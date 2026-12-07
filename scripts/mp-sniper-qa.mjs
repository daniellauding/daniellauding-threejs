// Multiplayer check for features 4: a scoped sniper head hit goes to the server as fire w:'sn'
// head and frags the other player; a 20 m fall online is a death of his own (kill feed FALL).
//
//   npx wrangler dev --port 2001 &   npm run build && npx vite preview --port 4813 &
//   SCENE_URL=http://localhost:4813/ PARTY=localhost:2001 node scripts/mp-sniper-qa.mjs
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
check('server speaks features 4 (sniper, pistol, knife, falls)', await a.ev(`return N.features >= 4`))

// A has a sniper (given: the playground places none), 30 m from B, scoped at B's head
await a.ev(`A['take']({ kind: 'weapon', weapon: 'sn', amount: 5 }); await wait(1200)
  G.player.position.set(0, 0, 30); G.player.facingYaw = Math.PI; G.toggleFpsMode(); await wait(400)
  document.getElementById('canvas').dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true })); await wait(900); G.keys.ShiftLeft = true`)
await b.ev(`G.player.position.set(0, 0, 0); G.player.velocity.set(0, 0, 0); G.player.facingYaw = 0; await wait(50)`)
await new Promise((r) => setTimeout(r, 1500))
await a.ev(`const r = [...N.remotes.map.values()][0]; for (let i = 0; i < 3; i++) { const e = G.camera.getWorldPosition(new T.Vector3()); const d = r.pos.clone().add(new T.Vector3(0, 1.58, 0)).sub(e).normalize(); G.cam.yaw = Math.atan2(-d.x, -d.z); G.cam.pitch = Math.asin(d.y); await wait(150) }
  window.__fireSent = []; const s = N.client.send.bind(N.client); N.client.send = (m) => { if (m.t === 'fire') window.__fireSent.push(m); return s(m) }
  const scoped = A.scope?.on; G.weapon.shoot(); G.keys.ShiftLeft = false; await wait(1500); window.__scoped = scoped`)
const sn = await b.ev(`return { dead: N.dead, hp: A.health.hp, feed: document.getElementById('mp-feed').textContent }`)
const sent = await a.ev(`return { sent: window.__fireSent, head: A.lastSniper.head, hit: A.lastSniper.hit, scoped: window.__scoped, cur: A.current }`)
check('sniper: a head hit goes as fire w:sn head and the server frags B ("SNIPER" in the feed)', sent.sent.some((m) => m.w === 'sn' && m.head) && /Ann.*SNIPER.*Ben/.test(sn.feed), { sn, sent })

// B falls 20 m once back: the server takes it as a death of his own
await b.ev(`await new Promise(r => { const t = setInterval(() => { if (!N.dead) { clearInterval(t); r() } }, 100) }); await wait(1500)
  G.player.position.set(20, 20, 20); G.player.velocity.set(0, 0, 0); A.fall.reset(G.player.position); await new Promise(r => { const t = setInterval(() => { if (G.player.isGrounded) { clearInterval(t); r() } }, 50) }); await wait(1500)`)
const fall = await b.ev(`return { dead: N.dead, hp: A.health.hp, feed: document.getElementById('mp-feed').textContent, me: N.players.get(N.id) }`)
check('fall: 20 m online is a death without a frag ("FALL" in the feed)', /FALL/.test(fall.feed) && (fall.dead || fall.hp === 100), { dead: fall.dead, feed: fall.feed, frags: fall.me?.frags })

check('no page errors', errors.length === 0, errors.slice(0, 5))
await browser.close()
console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
