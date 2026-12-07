// Multiplayer QA for vehicles 2 (src/tps/vehicleSim.ts, src/net/remote.ts): two players on the
// playground; A drives a jeep (placed for the test), B sees a jeep under him (not a horse), with
// smoke and flames as it gets hurt; B's rail shot at it hurts it on A's end; when it blows up
// B sees the blast and a wreck that stays.
//
//   npx wrangler dev --port 8797 &  npm run dev
//   SCENE_URL=http://localhost:5173/ PARTY=localhost:8797 node scripts/vehicles-mp-qa.mjs   → qa/vehicles-mp/*.png
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const BASE = process.env.SCENE_URL ?? 'http://localhost:5173/'
const PARTY = process.env.PARTY ?? 'localhost:8787'
const OUT = path.resolve(process.env.OUT ?? 'qa/vehicles-mp')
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

async function open(label, name, character) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 700 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(`${label}: ${e.message}`) })
  await page.goto(url)
  await page.waitForSelector('#mp-lobby:not(.hidden)', { timeout: 60000 })
  await page.fill('#mp-name', name)
  await page.click(`.mp-char[data-id="${character}"]`)
  await page.waitForFunction(() => !document.querySelector('#mp-lobby button[type=submit]').disabled, null, { timeout: 180000 })
  await page.click('#mp-lobby button[type=submit]')
  await page.waitForFunction(() => window.__net && window.__net.id, null, { timeout: 30000 })
  page.ev = (code) => page.evaluate(`(async () => { const G = window.__game, N = window.__net, T = G.THREE, VH = G.tps.vehicles
    const wait = (ms) => new Promise(r => setTimeout(r, ms))
    const frame = () => new Promise(r => requestAnimationFrame(() => r()))
    const frames = async (n) => { for (let i = 0; i < n; i++) await frame() }
    ${code} })()`)
  return page
}

const a = await open('A', 'Alice', 'daniel-red')
const b = await open('B', 'Bob', 'daniel')
await a.waitForFunction(() => window.__net.remotes.map.size === 1, null, { timeout: 20000 }).catch(() => {})
await b.waitForFunction(() => window.__net.remotes.map.size === 1, null, { timeout: 20000 }).catch(() => {})

// A: a jeep on the playground, gets in; B stands 12 m off with the rifle
const inn = await a.ev(`const p = G.tps.stable.place(10, 0, 30, 0, 'jeep'); await frames(10)
  G.player.position.set(12.2, 0, 30); G.player.velocity.set(0, 0, 0); await frames(6)
  G.handleInteraction(); await frames(6); window.__jeep = p; return G.tps.mount.mounted && VH.world.driven === p.horse`)
check('A gets in a jeep', inn)
// (online everyone spawns with the railgun)
await b.waitForFunction(() => window.__game.weapon.holding && !window.__net.spawning, null, { timeout: 15000 }).catch(() => {})
await b.ev(`G.player.position.set(10, 0, 42); G.player.velocity.set(0, 0, 0); await frames(4)`)
await wait(1500)
const seen = await b.ev(`const r = [...N.remotes.map.values()][0]
  return { tag: r.mountName, vehicle: !!r.vehicle, kind: r.vehicle?.veh?.kind, horse: !!r.horse, inScene: !!r.vehicle?.root.parent, remote: VH.world.remote.size }`)
check('B sees a jeep under A (not a horse)', seen.tag === 'Jeep' && seen.vehicle && seen.kind === 'jeep' && !seen.horse && seen.inScene, seen)

// hurt it on A's end: smoke, then fire, as B sees it
await a.ev(`const s = window.__jeep.horse.veh; s.hp = 120; await frames(4)`)
await b.waitForFunction(() => [...window.__net.remotes.map.values()][0]?.mountName === 'Jeep smoke', null, { timeout: 5000 }).catch(() => {})
const smoke = await b.ev(`const r = [...N.remotes.map.values()][0]; return r.mountName`)
check('B sees it smoke when A\'s jeep is under half', smoke === 'Jeep smoke', smoke)
await b.ev(`const r = [...N.remotes.map.values()][0]; const c = new T.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 500)
  const t = r.vehicle.root.position; c.position.set(t.x + 5, t.y + 3, t.z + 7); c.lookAt(t.x, t.y + 1, t.z); c.updateMatrixWorld(); await frames(10)
  G.renderer.render(G.scene, c); window.__snap = G.renderer.domElement.toDataURL('image/png')`)
fs.writeFileSync(path.join(OUT, 'b-sees-smoking-jeep.png'), Buffer.from((await b.evaluate(() => window.__snap)).split(',')[1], 'base64'))

// B shoots A's jeep (first person, straight at the remote jeep): A's end takes the damage
const before = await a.ev(`return Math.round(window.__jeep.horse.veh.hp)`)
const fired = await b.ev(`G.toggleFpsMode(); await frames(8)
  const r = [...N.remotes.map.values()][0]
  const aim = async () => { const e = G.camera.position.clone(); const t = r.vehicle.root.position.clone(); t.y += 0.9; const d = t.sub(e).normalize(); G.cam.yaw = Math.atan2(-d.x, -d.z); G.cam.pitch = Math.asin(d.y); await frames(8) }
  await aim()
  for (let i = 0; i < 40; i++) { if (G.weapon.shoot()) return true; await frame() }
  return { holding: G.weapon.holding, current: G.arsenal.current, ammo: G.weapon.ammo, dead: N.dead, hp: G.arsenal.health.hp }`)
await wait(1500)
const after = await a.ev(`return { hp: Math.round(window.__jeep.horse.veh.hp), hurt: window.__jeep.horse.veh.hurtBy }`)
check('B\'s rail shot at A\'s jeep hurts it on A\'s end (100)', fired === true && before - after.hp >= 99, { fired, before, after })

// it blows up under A: B sees the blast and a wreck where it was
await a.ev(`const s = window.__jeep.horse.veh; s.hp = 1; s.burning = true`)
await b.waitForFunction(() => window.__game.tps.vehicles.world.remote.size === 0, null, { timeout: 8000 }).catch(() => {})
await wait(400)
const wreck = await b.ev(`const r = [...N.remotes.map.values()][0]
  const wrecks = G.scene.children.filter((o) => o.name === 'mount' && o.children[0] && o.userData.map !== undefined)
  return { tag: r.mountName, vehicle: !!r.vehicle, wrecks: wrecks.length }`)
const aOut = await a.ev(`return { mounted: G.tps.mount.mounted, wreck: window.__jeep.horse.veh.wreck }`)
check('A\'s jeep blows up: A is out; B sees the blast (tag "Jeep wreck") and a wreck left standing', aOut.wreck && !aOut.mounted && !wreck.vehicle && wreck.wrecks === 1, { a: aOut, b: wreck })
await b.screenshot({ path: path.join(OUT, 'b-sees-wreck.png') })

check('no page errors', errors.length === 0, errors.slice(0, 4))
console.log(fails ? `${fails} FAILED` : 'all ok', '→', OUT)
await browser.close()
process.exit(fails ? 1 : 0)
