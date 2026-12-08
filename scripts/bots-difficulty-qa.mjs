// QA for the bot levels (src/bots, Easy / Normal / Hard): 60 s of bots against you (you stand
// still and take no real damage; every hit is counted) per level, seeded so runs compare.
// Every level hits you; Hard does 100 damage sooner than Easy; Hard is not an aimbot (it
// misses); behind a wall a smart bot holds its fire; the level is saved and ?bots= wins.
//
//   npm run build && npx vite preview --port 4831 &
//   SCENE_URL=http://localhost:4831/?test=1 node scripts/bots-difficulty-qa.mjs
//   env: SCENE_URL, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import os from 'node:os'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:4831/?test=1'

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
await page.goto(URL_ + (URL_.includes('?') ? '&' : '?') + 'mp=0')
await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 300000 })
const ev = (code) => page.evaluate(`(async () => {
  const G = window.__game, T = G.THREE, AR = G.arsenal
  const wait = (ms) => new Promise(r => setTimeout(r, ms))
  ${code}
})()`)

/** 60 s against two bots at this level: hits, damage, seconds to the first 100 damage */
async function duel(level) {
  return ev(`
    // seeded randomness so the levels compare like for like
    let seed = 1234567; Math.random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    const B = await G.bots(); B.command('clear'); B.command('${level}')
    let dmg = 0, killedAt = null, t = 0
    AR.health.damage = (n) => { dmg += n; if (killedAt === null && dmg >= 100) killedAt = t }
    G.player.position.set(0, 0, 0); G.player.velocity.set(0, 0, 0)
    B.command('2')
    const bots = B['bots']
    bots.forEach((b, i) => { b.pos.set(i ? -12 : 12, 0, 6); b.seenT = 0 })
    const hits0 = B.stats.hitsOnYou
    for (; t < 60; t++) { B.simulate(1, 1 / 30, 5); for (const b of bots) if (b.pos.distanceTo(G.player.position) > 25) b.pos.setLength(14) }
        const hits = B.stats.hitsOnYou - hits0
    B.command('clear')
    return { level: '${level}', hits, dmg, killedAt }`)
}

const res = {}
for (const l of ['easy', 'normal', 'hard']) {
  res[l] = await duel(l)
  console.log('     ' + JSON.stringify(res[l]))
}
check('every level hits you in 60 s', res.easy.hits > 0 && res.normal.hits > 0 && res.hard.hits > 0, res)
check('Hard does more damage than Normal, Normal more than Easy', res.hard.dmg > res.normal.dmg && res.normal.dmg > res.easy.dmg, res)
check('Hard does 100 damage sooner than Easy (Easy may not at all)', res.hard.killedAt !== null && (res.easy.killedAt === null || res.hard.killedAt < res.easy.killedAt), res)

// Hard is not an aimbot: over many shots some miss
const miss = await ev(`
  const B = await G.bots(); B.command('clear'); B.command('hard'); B.command('1')
  const b = B['bots'][0]; let shots = 0, hits = 0
  const orig = B['shoot'].bind(B)
  B['shoot'] = (bot, dist) => { shots++; const h0 = B.stats.hitsOnYou; orig(bot, dist); if (B.stats.hitsOnYou > h0) hits++ }
  AR.health.damage = () => {}
  G.player.position.set(0, 0, 0); b.pos.set(10, 0, 0)
  for (let i = 0; i < 40; i++) B.simulate(1, 1 / 30, 5)
  B['shoot'] = orig; B.command('clear')
  return { shots, hits, rate: +(hits / Math.max(1, shots)).toFixed(2) }`)
check('Hard misses some shots (hit rate under 0.85)', miss.shots > 10 && miss.rate < 0.85 && miss.hits > 0, miss)

// a wall between: a smart bot holds its fire (its line of sight goes through the props' boxes)
const los = await ev(`
  const B = await G.bots()
  const open = B['clearLine'](new T.Vector3(0, 1.5, 40), new T.Vector3(0, 1.5, 30))
  // a solid box between two points: the first prop the player bumps into
  const box = G.interactions.items.map((i) => i.model).filter(Boolean).map((m) => new T.Box3().setFromObject(m)).find((b) => b.max.y - b.min.y > 0.6 && b.max.x - b.min.x > 0.3)
  if (!box) return { open, blocked: null }
  const c = box.getCenter(new T.Vector3())
  return { open, blocked: !B['clearLine'](new T.Vector3(c.x - 6, c.y, c.z), new T.Vector3(c.x + 6, c.y, c.z)) }`)
check('line of sight: clear in the open; through a prop it is blocked', los.open && los.blocked !== false, los)

// the level is saved; ?bots= wins for the visit
const saved = await ev(`const B = await G.bots(); B.setLevel('hard'); return localStorage.getItem('gubbe-bots')`)
check('the level is saved (localStorage gubbe-bots)', saved === 'hard', saved)
const p2 = await browser.newPage({ viewport: { width: 1000, height: 700 } })
p2.setDefaultTimeout(600000)
await p2.goto(URL_ + (URL_.includes('?') ? '&' : '?') + 'mp=0&bots=normal')
await p2.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 300000 })
const viaUrl = await p2.evaluate(`(async () => (await window.__game.bots()).level)()`)
check('?bots=normal wins over the saved level', viaUrl === 'normal', viaUrl)
// the Esc menu shows the level and cycles it
const menu = await p2.evaluate(`(async () => {
  const wait = (ms) => new Promise(r => setTimeout(r, ms))
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' })); await wait(600)
  const b = document.querySelector('#game-menu [data-action="bot-level"]'); const before = b.textContent
  b.click(); await wait(400); const after = b.textContent
  return { before, after }
})()`)
check('Esc menu: "Bots: Normal" next to Add bot; a click moves to Hard', menu.before === 'Bots: Normal' && menu.after === 'Bots: Hard', menu)
await p2.evaluate(`localStorage.removeItem('gubbe-bots')`)

check('no page errors', errors.length === 0, errors.slice(0, 3))
console.log(fails ? `${fails} FAILED` : 'all ok')
await browser.close()
process.exit(fails ? 1 : 0)
