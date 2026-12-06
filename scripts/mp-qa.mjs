// QA for multiplayer (src/net, party/): two players and a spectator against a
// local arena server (wrangler dev). Join with names and characters, see each other move,
// chat, a railgun frag, scoreboard, respawn, leaving.
//
//   npm run arena:dev &                        (wrangler dev on :8787)
//   npm run build && npx vite preview --port 4797 &
//   node scripts/mp-qa.mjs                      → qa/mp/*.png
//
//   SCENE_URL (default http://localhost:4797/)   PARTY (default localhost:8787)
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const BASE = process.env.SCENE_URL ?? 'http://localhost:4797/'
const PARTY = process.env.PARTY ?? 'localhost:8787'
const OUT = path.resolve(process.env.OUT ?? 'qa/mp')
fs.mkdirSync(OUT, { recursive: true })
const url = `${BASE}?test=1&mp=1&party=${encodeURIComponent(PARTY)}`

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const errors = []

async function open(label, viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(`${label}: ${e.message}`) })
  page.on('console', (m) => { if (m.type() === 'error' && !/pointer lock|WebSocket/i.test(m.text())) errors.push(`${label}: ${m.text()}`) })
  await page.goto(url)
  await page.waitForSelector('#mp-lobby:not(.hidden)', { timeout: 30000 })
  page.ev = (code) => page.evaluate(`(async () => { const G = window.__game, N = window.__net, T = G.THREE; const wait = (ms) => new Promise(r => setTimeout(r, ms)); ${code} })()`)
  page.shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })
  return page
}

async function join(page, name, character, mode = 'play') {
  await page.fill('#mp-name', name)
  await page.click(`.mp-char[data-id="${character}"]`)
  await page.waitForFunction(() => !document.querySelector('#mp-lobby button[type=submit]').disabled, null, { timeout: 120000 })
  if (mode === 'play') await page.click('#mp-lobby button[type=submit]')
  else await page.click('#mp-lobby .mp-row .menu-btn:first-child')
  await page.waitForFunction(() => window.__net && window.__net.id, null, { timeout: 20000 })
}

// ---- lobby
const a = await open('A')
check('lobby shows on load', await a.isVisible('#mp-lobby'))
await a.waitForFunction(() => /arena/i.test(document.querySelector('.mp-status').textContent), null, { timeout: 10000 }).catch(() => {})
check('lobby reports the server', /arena/i.test(await a.textContent('.mp-status')), await a.textContent('.mp-status'))
await a.waitForFunction(() => !document.querySelector('#mp-lobby button[type=submit]').disabled, null, { timeout: 120000 })
await a.fill('#mp-name', 'Alice')
await a.click('.mp-char[data-id="daniel-red"]')
await a.shot('01-lobby')
// typing WASD in the name field must not walk the player
const before = await a.ev('return G.player.position.toArray()')
await a.focus('#mp-name')
await a.keyboard.press('KeyW')
await wait(300)
const after = await a.ev('return G.player.position.toArray()')
check('typing in the lobby does not move the player', Math.hypot(after[0] - before[0], after[2] - before[2]) < 0.01)
await a.fill('#mp-name', 'Alice')
await a.click('#mp-lobby button[type=submit]')
await a.waitForFunction(() => window.__net && window.__net.id, null, { timeout: 20000 })
check('A joined', !!(await a.ev('return N.id')))
await a.waitForFunction(() => window.__game.weapon.holding, null, { timeout: 10000 }).catch(() => {})
check('A spawns with the railgun', await a.ev('return G.weapon.holding'))

const b = await open('B')
await join(b, 'Bob', 'daniel-blue')
check('B joined', !!(await b.ev('return N.id')))
await b.waitForFunction(() => window.__game.weapon.holding && !window.__net.spawning, null, { timeout: 10000 }).catch(() => {})

// ---- see each other
await a.waitForFunction(() => window.__net.remotes.map.size === 1, null, { timeout: 10000 }).catch(() => {})
await b.waitForFunction(() => window.__net.remotes.map.size === 1, null, { timeout: 10000 }).catch(() => {})
check('A sees B', await a.ev('return N.remotes.map.size === 1 && [...N.remotes.map.values()][0].info.name === "Bob"'))
check('B sees A', await b.ev('return N.remotes.map.size === 1 && [...N.remotes.map.values()][0].info.name === "Alice"'))

// place them 8 m apart, facing each other, cameras behind
await a.ev('G.player.position.set(0, 0, 8); G.player.facingYaw = Math.PI; G.cam.yaw = 0; G.cam.pitch = 0.25; await wait(50)')
await b.ev('G.player.position.set(0, 0, 0); G.player.facingYaw = 0; G.cam.yaw = Math.PI; G.cam.pitch = 0.25; await wait(50)')
await wait(1200)
const seen = await b.ev('const r = [...N.remotes.map.values()][0]; return [r.pos.x, r.pos.z, r.root.visible]')
check('B sees A where A stands', Math.hypot(seen[0] - 0, seen[1] - 8) < 0.6 && seen[2], seen)
// A walks sideways: B sees it move
await a.ev(`G.keys['KeyD'] = true; await wait(900); G.keys['KeyD'] = false; await wait(200)`)
const aNow = await a.ev('return G.player.position.toArray()')
await wait(600)
const seen2 = await b.ev('const r = [...N.remotes.map.values()][0]; return [r.pos.x, r.pos.z, r.anim]')
check('B sees A move (within 0.8 m)', Math.hypot(seen2[0] - aNow[0], seen2[1] - aNow[2]) < 0.8 && Math.abs(aNow[0]) > 2, { a: aNow, seenByB: seen2 })
await a.ev('G.player.position.set(0, 0, 8); G.player.facingYaw = Math.PI; await wait(50)')
await wait(800)
await a.shot('02-a-sees-b')
await b.shot('02-b-sees-a')
const tag = await b.ev(`const t = document.querySelector('.mp-tag'); return t && t.style.display !== 'none' ? t.textContent : null`)
check('name tag over A on B\'s screen', tag === 'Alice', tag)

// ---- collision: A walks straight into B: never inside B (slides around, like round props)
await a.ev('G.player.position.set(0, 0, 3); G.player.facingYaw = Math.PI; await wait(50)')
await wait(500)
const minDist = await a.ev(`const r = [...N.remotes.map.values()][0]; let min = 99
  G.keys['ArrowUp'] = true
  for (let i = 0; i < 18; i++) { await wait(50); min = Math.min(min, Math.hypot(G.player.position.x - r.pos.x, G.player.position.z - r.pos.z)) }
  G.keys['ArrowUp'] = false; await wait(200); return min`)
const bStill = await b.ev('return G.player.position.toArray()')
check('A cannot walk through B (closest > 0.6 m), B is not shoved', minDist > 0.6 && Math.hypot(bStill[0], bStill[2]) < 0.05, { minDist, b: bStill })

// ---- chat
await a.keyboard.press('Enter')
await a.keyboard.type('hello arena <b>x</b>')
await a.keyboard.press('Enter')
await b.waitForFunction(() => /Alice: hello arena/.test(document.getElementById('chat-log').textContent), null, { timeout: 5000 }).catch(() => {})
check('chat reaches B with the sender name', await b.ev(`return /Alice: hello arena <b>x<\\/b>/.test(document.getElementById('chat-log').textContent) && !document.querySelector('#chat-log b')`))
check('local /commands still work (A: /fps toggles)', await (async () => {
  await a.keyboard.press('Enter'); await a.keyboard.type('/fps'); await a.keyboard.press('Enter'); await wait(200)
  const fps = await a.ev('return !G.cam.thirdPerson')
  await a.keyboard.press('Enter'); await a.keyboard.type('/fps'); await a.keyboard.press('Enter'); await wait(200)
  return fps && (await a.ev('return G.cam.thirdPerson'))
})())
await b.shot('03-chat')

// ---- frag: A (FPS) aims at B's chest and fires
await a.ev('G.player.position.set(0, 0, 8); G.player.velocity.set(0, 0, 0); await wait(50)')
await b.ev('G.player.position.set(0, 0, 0); G.player.velocity.set(0, 0, 0); await wait(50)')
await wait(800)
await a.ev(`G.toggleFpsMode(); await wait(300)
  const d = 8; G.cam.yaw = 0; G.cam.pitch = Math.atan2(1.1 - 1.7, d); await wait(300)`)
const fired = await a.ev('return G.weapon.shoot()')
check('A fired', fired)
await a.waitForFunction(() => /You fragged Bob/.test(document.getElementById('mp-center').textContent), null, { timeout: 5000 }).catch(() => {})
check('A: "You fragged Bob"', /You fragged Bob/.test(await a.textContent('#mp-center')))
check('A: kill feed shows it', /Alice.*RAIL.*Bob/.test(await a.textContent('#mp-feed')))
await b.waitForFunction(() => window.__net.dead, null, { timeout: 3000 }).catch(() => {})
check('B: dead, death screen', await b.ev(`return N.dead && !document.getElementById('mp-death').classList.contains('hidden')`))
const deadAt = await b.ev('return G.player.position.toArray()')
await a.shot('04-frag-a')
await b.shot('04-frag-b')
// scoreboard (hold `)
await a.ev('await wait(1200)')
await a.keyboard.down('Backquote')
await wait(200)
const board = await a.textContent('#mp-score')
check('scoreboard: Alice 1 frag, Bob 1 death', /Alice\s*1\s*0/.test(board) && /Bob\s*0\s*1/.test(board), board)
await a.shot('05-scoreboard')
await a.keyboard.up('Backquote')
check('scoreboard hides on release', await a.ev(`return document.getElementById('mp-score').classList.contains('hidden')`))
check('corner shows 2 online and top 3', /2 online/.test(await a.textContent('#mp-corner')) && /1\. Alice/.test(await a.textContent('#mp-corner')))
// respawn after 2 s at a spawn point
await b.waitForFunction(() => !window.__net.dead, null, { timeout: 5000 }).catch(() => {})
const respawned = await b.ev('return [N.dead, G.player.position.toArray(), G.player.isProne]')
check('B respawned at a spawn point, standing', !respawned[0] && Math.hypot(respawned[1][0] - deadAt[0], respawned[1][2] - deadAt[2]) > 3 && !respawned[2], respawned)
await wait(800)
const seenResp = await a.ev('const r = [...N.remotes.map.values()][0]; return [r.pos.x, r.pos.z, r.info.alive]')
check('A sees B at the respawn point', Math.hypot(seenResp[0] - respawned[1][0], seenResp[1] - respawned[1][2]) < 1 && seenResp[2], seenResp)
await b.shot('06-respawn-b')
await a.ev('G.toggleFpsMode(); await wait(100)')

// ---- spectator (phone-sized)
const c = await open('C', { width: 390, height: 844 })
await join(c, 'Cleo', 'daniel', 'spectate')
await c.waitForFunction(() => window.__net.remotes.map.size === 2, null, { timeout: 8000 }).catch(() => {})
check('spectator sees both players', await c.ev('return N.remotes.map.size === 2'))
check('players do not see the spectator as a body', await a.ev('return N.remotes.map.size === 1'))
await c.keyboard.press('Space')
await wait(1200)
await c.shot('07-spectate-mobile')

// ---- leaving
await b.context().close()
await a.waitForFunction(() => window.__net.remotes.map.size === 0, null, { timeout: 5000 }).catch(() => {})
check('B left: gone for A', await a.ev('return N.remotes.map.size === 0'))
check('A: leave message in chat', /Bob left/.test(await a.textContent('#chat-log')))
await a.shot('08-after-leave')

// ---- server down: Play offline is the game exactly as without multiplayer
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const d = await ctx.newPage()
  d.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(`D: ${e.message}`) })
  await d.goto(`${BASE}?test=1&mp=1&party=localhost:1998`)
  await d.waitForFunction(() => /unreachable/i.test(document.querySelector('.mp-status')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {})
  check('server down: lobby says so', /unreachable/i.test(await d.textContent('.mp-status')))
  await d.screenshot({ path: path.join(OUT, '09-offline-lobby.png') })
  await d.click('#mp-lobby .mp-row .menu-btn:last-child')
  await d.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
  const p0 = await d.evaluate(() => window.__game.player.position.toArray())
  await d.evaluate(async () => { const G = window.__game; G.keys['KeyW'] = true; await new Promise((r) => setTimeout(r, 700)); G.keys['KeyW'] = false })
  const p1 = await d.evaluate(() => window.__game.player.position.toArray())
  check('offline: lobby gone, player walks, no multiplayer HUD', (await d.isHidden('#mp-lobby')) && Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) > 1 && !(await d.$('#mp-corner')) && !(await d.evaluate(() => !!window.__net)))
  await ctx.close()
}

check('no page errors', errors.length === 0, errors.slice(0, 5))
await browser.close()
console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
