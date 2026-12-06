// Regression pass for the features that existed before multiplayer, run the same
// way against: the build before (BASE_URL), this build with multiplayer off, with
// multiplayer on and online, and on but "Play offline".
//
//   BASE_URL=http://localhost:4798/ NEW_URL=http://localhost:4797/ node scripts/mp-regress.mjs  → qa/regress/*.png
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const BASE = process.env.BASE_URL ?? 'http://localhost:4798/'
const NEW = process.env.NEW_URL ?? 'http://localhost:4797/'
const PARTY = process.env.PARTY ?? 'localhost:1999'
const OUT = path.resolve(process.env.OUT ?? 'qa/regress')
fs.mkdirSync(OUT, { recursive: true })

const variants = [
  { key: 'before', url: `${BASE}?test=1` },
  { key: 'mp-off', url: `${NEW}?test=1` },
  { key: 'mp-online', url: `${NEW}?test=1&mp=1&party=${PARTY}`, lobby: 'play' },
  { key: 'mp-offline', url: `${NEW}?test=1&mp=1&party=${PARTY}`, lobby: 'offline' },
]

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const results = {}
let fails = 0

for (const v of variants) {
  const r = (results[v.key] = {})
  for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844, mobile: true }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, hasTouch: !!vp.mobile, isMobile: !!vp.mobile })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
    await page.goto(v.url)
    await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
    if (v.lobby) {
      await page.waitForFunction(() => !document.querySelector('#mp-lobby button[type=submit]')?.disabled, null, { timeout: 30000 }).catch(() => {})
      await page.screenshot({ path: path.join(OUT, `${v.key}-${vp.w}-lobby.png`) })
      if (v.lobby === 'play') {
        await page.fill('#mp-name', `R${vp.w}`)
        await page.click('#mp-lobby button[type=submit]')
        await page.waitForFunction(() => window.__net?.id, null, { timeout: 15000 })
      } else await page.click('#mp-lobby .mp-row .menu-btn:last-child')
      await page.waitForTimeout(800)
    }
    const ev = (code) => page.evaluate(`(async () => { const G = window.__game; const wait = (ms) => new Promise(r => setTimeout(r, ms)); ${code} })()`)
    const tag = vp.mobile ? 'mobile' : 'desktop'
    await page.waitForTimeout(1500)
    await page.screenshot({ path: path.join(OUT, `${v.key}-${vp.w}.png`) })
    if (vp.mobile) {
      r[`${tag}: no sideways scroll`] = await ev('return document.documentElement.scrollWidth <= innerWidth')
      r[`${tag}: touch bar shown`] = await ev(`return getComputedStyle(document.getElementById('mobile-bar')).display !== 'none'`)
      r[`${tag}: joystick shown`] = await ev(`return getComputedStyle(document.getElementById('mobile-controls')).display !== 'none'`)
      r[`${tag}: no page errors`] = errors.length === 0
      await ctx.close()
      continue
    }
    const chat = async (text) => {
      await page.keyboard.press('Enter'); await page.keyboard.type(text); await page.keyboard.press('Enter'); await page.waitForTimeout(250)
    }
    // emotes via chat and the E panel
    await ev('G.player.position.set(12, 0, 12); await wait(200)')
    await chat('/dance')
    await page.waitForTimeout(2500)
    r['emote /dance plays'] = await ev(`return G.character.currentState === 'emote:/dance'`)
    await chat('/stop')
    r['/stop ends it'] = await ev(`return !G.character.currentState.startsWith('emote:')`)
    await page.keyboard.press('KeyE'); await page.waitForTimeout(200)
    r['E opens the emote panel'] = await ev(`return !document.getElementById('emote-panel').classList.contains('hidden')`)
    await page.keyboard.press('KeyE'); await page.waitForTimeout(200)
    // chat commands stay local
    await chat('/say hej')
    r['/say: speech bubble + log'] = await ev(`return !document.getElementById('speech-bubble').classList.contains('hidden') && /says: hej/.test(document.getElementById('chat-log').textContent)`)
    await chat('/help')
    r['/help lists commands'] = await ev(`return /Commands:/.test(document.getElementById('chat-log').textContent)`)
    // prone
    await page.keyboard.press('KeyZ'); await page.waitForTimeout(900)
    r['Z: prone'] = await ev(`return G.player.isProne && G.character.currentState === 'prone'`)
    await page.keyboard.press('KeyZ'); await page.waitForTimeout(300)
    // camera modes: Tab cycles free → classic → FPS → free; F toggles FPS
    const modes = []
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(150); modes.push(await ev('return G.cam.thirdPerson')) }
    r['Tab cycles camera modes (third person flags)'] = modes.join()
    await page.keyboard.press('KeyF'); await page.waitForTimeout(150)
    const fps = await ev('return !G.cam.thirdPerson')
    await page.keyboard.press('KeyF'); await page.waitForTimeout(150)
    r['F toggles FPS'] = fps && (await ev('return G.cam.thirdPerson'))
    // riding the skateboard
    // online you spawn holding the railgun: G drops it first, as it always has with something in hand
    if (await ev('return G.weapon.holding')) { await page.keyboard.press('KeyG'); await page.waitForTimeout(300); r['online: G drops the railgun first'] = await ev('return !G.weapon.holding') }
    await ev(`const b = G.interactions.items.find(i => i.config.name === 'Skateboard'); G.player.velocity.set(0, 0, 0); G.player.position.copy(b.model.position).setY(0); G.player.position.x += 0.6; await wait(400)`)
    await page.keyboard.press('KeyG'); await page.waitForTimeout(400)
    const riding = await ev('return G.interactionState.isRiding')
    await ev(`G.keys['KeyW'] = true; await wait(500); G.keys['KeyW'] = false`)
    await page.screenshot({ path: path.join(OUT, `${v.key}-ride.png`) })
    await page.keyboard.press('KeyG'); await page.waitForTimeout(300)
    r['G: ride the skateboard and get off'] = riding && !(await ev('return G.interactionState.isRiding'))
    // pick up and throw the ball
    await ev(`const b = G.interactions.items.find(i => i.config.name === 'Ball'); b.model.position.set(-7, 0.25, -2); G.props[0].vel.set(0,0,0); G.player.velocity.set(0, 0, 0); G.player.position.set(-6.2, 0, -2); await wait(400)`)
    const nearest = await ev(`return G.interactions.nearestItem?.config.name`)
    if (nearest === 'Ball') {
      await page.keyboard.press('KeyG'); await page.waitForTimeout(300)
      const held = await ev(`return G.interactions.activeItem?.config.name === 'Ball'`)
      await ev('G.throwHeld(); await wait(200)')
      r['G picks up the ball, throw'] = held && (await ev('return !G.interactions.activeItem'))
    } else r['G picks up the ball, throw'] = `nearest was ${nearest}` // multiplayer spawns with the rifle in hand
    // Esc menu
    await page.keyboard.press('Escape'); await page.waitForTimeout(200)
    r['Esc opens the menu'] = await ev(`return !document.getElementById('game-menu').classList.contains('hidden')`)
    await page.keyboard.press('Escape')
    r['desktop: no page errors'] = errors.length === 0 || errors
    await ctx.close()
  }
}
await browser.close()

const keys = [...new Set(Object.values(results).flatMap((r) => Object.keys(r)))]
console.log(['check', ...variants.map((v) => v.key)].join(' | '))
for (const k of keys) {
  const row = variants.map((v) => results[v.key][k])
  const before = row[0]
  // a regression: anything that differs from how the build before behaved
  for (const [i, x] of row.entries()) if (i > 0 && before !== undefined && JSON.stringify(x) !== JSON.stringify(before)) fails++
  console.log([k, ...row.map((x) => (x === true ? 'ok' : x === false ? 'FAIL' : JSON.stringify(x)))].join(' | '))
}
console.log(fails ? `\n${fails} regressions` : '\nno regressions')
process.exit(fails ? 1 : 0)
