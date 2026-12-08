// QA: fists (0) and the knife (7) from empty hands, and the reloads. Fists and knife draw at
// once from spawn (never the railgun he has not got), show in first person, hit what is in
// reach (fists 25, knife 50) through the shared hit hook. Reloads: R and an empty magazine
// start one, no shots during it, the magazine drops out and back in, sprinting or a switch
// puts it off; the railgun reloads by itself after its last round.
//
//   npm run build && npx vite preview --port 4831 &
//   SCENE_URL=http://localhost:4831/?test=1 node scripts/melee-reload-qa.mjs   → qa/melee/*.png
//   env: SCENE_URL, OUT, PLAYWRIGHT_CORE, CHROME
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:4831/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/melee')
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
await page.goto(URL_ + (URL_.includes('?') ? '&' : '?') + 'mp=0')
await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 300000 })
const ev = (code) => page.evaluate(`(async () => {
  const G = window.__game, T = G.THREE, AR = G.arsenal
  const frame = () => new Promise(r => requestAnimationFrame(() => r()))
  const game = async (s) => { let t = 0, last = performance.now(); while (t < s) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now } }
  const until = async (fn, s = 15) => { let t = 0, last = performance.now(); while (!fn() && t < s) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now } return fn() }
  const key = (c, o = {}) => { document.dispatchEvent(new KeyboardEvent('keydown', { code: c, ...o })); document.dispatchEvent(new KeyboardEvent('keyup', { code: c, ...o })) }
  const vis = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true }
  ${code}
})()`)
const shot = (n) => page.screenshot({ path: path.join(OUT, `${n}.png`) })

// ---- fists and knife from empty hands
const start = await ev(`return { holding: G.weapon.holding, owned: [...AR.owned], rail: AR.owned.has('rail') }`)
check('spawn: empty hands; fists, knife and pistol are his, the railgun is not', !start.holding && ['fi', 'kn', 'pi'].every((w) => start.owned.includes(w)) && !start.rail, start)
const fists = await ev(`key('Digit0'); await frame(); const first = AR.current
  const ok = await until(() => AR.current === 'fi' && G.weapon.holding && AR['switchT'] >= 1)
  const slot = document.querySelector('.q-slot[data-w="fi"]')
  return { first, ok, slot: !!slot && slot.classList.contains('current'), label: document.querySelector('#weapon-ammo .ammo-label')?.textContent }`)
check('0 draws the fists at once (never shows the railgun on the way), HUD slot 0 lit', fists.first === 'fi' && fists.ok && fists.slot && fists.label === 'FISTS', fists)
const fpFists = await ev(`if (G.cam.thirdPerson) G.toggleFpsMode(); await game(0.7)
  const hands = G.weapon.models.viewGroup.getObjectByName('fps-hands'); return { vm: G.weapon.models.viewGroup.visible, hands: !!hands && vis(hands), rail: G.weapon.models.view.children.some((c) => c.name !== 'w2-holder' && c.visible) }`)
check('first person: both fists in view, no railgun', fpFists.vm && fpFists.hands && !fpFists.rail, fpFists)
await shot('1p-fists')

// a damageable just in front of him: a punch (25), then the knife (50)
const hits = await ev(`
  const box = new T.Mesh(new T.BoxGeometry(0.8, 1.8, 0.4), new T.MeshBasicMaterial({ color: 0x884422 }))
  const d = new T.Vector3(); G.camera.getWorldDirection(d); d.y = 0; d.normalize()
  box.position.copy(G.player.position).addScaledVector(d, 1.1); box.position.y += 1.2; G.scene.add(box); box.updateMatrixWorld()
  G.cam.pitch = 0; await game(0.3)
  const got = []; const off = G.damage.damageables.add({ root: box, onHit: (e) => got.push([e.weapon, e.damage]) })
  G.weapon.shoot(); await game(0.15); const mid = G.weapon.models.viewGroup.getObjectByName('fps-hands').children[0].position.z
  await game(0.6)
  key('Digit7'); await until(() => AR.current === 'kn' && AR['switchT'] >= 1); await game(0.2)
  const kn = { vm: G.weapon.models.viewGroup.visible, blade: vis(G.weapon.models.view.getObjectByName('weapon-kn')) }
  G.weapon.shoot(); await game(0.7)
  off(); box.removeFromParent()
  return { got, punchReach: +mid.toFixed(2), kn }`)
check('fists: a punch in reach hits for 25 through the hit hook (weapon fi)', hits.got[0]?.[0] === 'fi' && hits.got[0]?.[1] === 25, hits)
check('knife (7): in view in first person, a stab hits for 50', hits.kn.vm && hits.kn.blade && hits.got[1]?.[0] === 'kn' && hits.got[1]?.[1] === 50, hits)
await shot('1p-knife')

// third person: the punch thrusts the arm out
const tp = await ev(`G.toggleFpsMode(); await game(0.6); key('Digit0'); await until(() => AR.current === 'fi' && AR['switchT'] >= 1); await game(0.6)
  const b = G.character.model.getObjectByName('RightHand') ?? (() => { let r = null; G.character.model.traverse((o) => { if (!r && /RightHand$/.test(o.name)) r = o }); return r })()
  const p0 = b.getWorldPosition(new T.Vector3()).distanceTo(G.player.position)
  G.weapon.shoot(); await game(0.13); const p1 = b.getWorldPosition(new T.Vector3()).distanceTo(G.player.position)
  return { rest: +p0.toFixed(2), punch: +p1.toFixed(2) }`)
check('third person: the punch pushes the right hand out (> 0.15 m further)', tp.punch - tp.rest > 0.15, tp)

// ---- reloads
const rel = await ev(`AR.owned.add('mg'); AR.reserve.mg = 80; key('Digit2'); await until(() => AR.current === 'mg' && AR['switchT'] >= 1); await game(0.3)
  AR.mag.mg = 3; key('KeyR'); await frame()
  const started = AR['reloadT'] >= 0
  const blocked = !G.weapon.shoot()
  await game(0.5); const mag = G.weapon.models.world.getObjectByName('mg-mag'); const magOut = mag ? +mag.position.y.toFixed(3) : null
  const pose = +G.weapon.reloadPose.toFixed(2)
  await until(() => AR['reloadT'] < 0, 4)
  return { started, blocked, magOut, pose, mag: AR.mag.mg, magBack: mag ? +mag.position.y.toFixed(3) : null }`)
check('R starts the reload; no shot during it; the magazine drops (and is back after); 3P reload pose; full again', rel.started && rel.blocked && rel.magOut < rel.magBack - 0.05 && rel.pose > 0.3 && rel.mag === 40, rel)
const empty = await ev(`AR.mag.mg = 1; await game(0.2); G.weapon.shoot(); await game(0.1); return { reloading: AR['reloadT'] >= 0, mag: AR.mag.mg }`)
check('the last round: the reload starts by itself', empty.reloading, empty)
const cancel = await ev(`await game(0.2); G.keys.KeyW = true; G.keys.ShiftLeft = true; await until(() => G.player.isSprinting, 2); await game(0.1); const off = AR['reloadT'] < 0; G.keys.KeyW = false; G.keys.ShiftLeft = false; await game(0.4); return { off, mag: AR.mag.mg }`)
check('sprinting puts the reload off (magazine not refilled)', cancel.off && cancel.mag === 0, cancel)
const sw = await ev(`key('KeyR'); await game(0.2); const on = AR['reloadT'] >= 0; key('Digit6'); await game(0.4); return { on, off: AR['reloadT'] < 0, cur: AR.current }`)
check('a weapon switch puts the reload off', sw.on && sw.off && sw.cur === 'pi', sw)

// the railgun: after the last round it reloads by itself
const rail = await ev(`const r = G.interactions.items.find((i) => i.config.name === 'Rifle')
  if (G.weapon.holding) { await G.handleInteraction(); await game(0.5) }
  const p = r.model.position; G.player.position.set(p.x + 0.9, 0, p.z); await game(0.4); await G.handleInteraction(); await until(() => G.weapon.holding, 10)
  key('Digit1'); await until(() => AR.current === 'rail' && AR['switchT'] >= 1, 5); await game(0.3)
  G.weapon.ammo = 1; await game(0.6); const shot = G.weapon.shoot(); await game(0.1)
  return { shot, reloading: G.weapon.reloading, pose: +G.weapon.reloadPose.toFixed(2) }`)
check('railgun: the last round starts the reload by itself', rail.shot && rail.reloading, rail)

// ---- test mode: spawn with all weapons (?loadout=all, Esc menu toggle, saved), offline only
{
  const p2 = await browser.newPage({ viewport: { width: 1000, height: 700 } })
  p2.setDefaultTimeout(600000)
  p2.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
  await p2.goto(URL_ + (URL_.includes('?') ? '&' : '?') + 'mp=0&loadout=all')
  await p2.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 300000 })
  const all = await p2.evaluate(`(async () => {
    const G = window.__game, AR = G.arsenal
    const wait = (ms) => new Promise(r => setTimeout(r, ms))
    await wait(800)
    const owned = [...AR.owned].sort().join(',')
    const full = AR.mag.mg === 40 && AR.reserve.mg === 200 && AR.mag.sn === 5 && AR.reserve.gr === 10
    AR.mag.mg = 0; AR.reserve.mg = 0; AR.health.damage(500); await wait(300)
    for (let i = 0; i < 150 && AR.health.dead; i++) await wait(100)
    const after = { mg: AR.mag.mg, reserve: AR.reserve.mg, alive: !AR.health.dead }
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' })); await wait(500)
    const btn = document.querySelector('#game-menu [data-action="loadout-all"]')
    const label = btn.textContent
    btn.click(); await wait(200)
    return { owned, full, after, label, afterClick: btn.textContent, saved: localStorage.getItem('gubbe-loadout') }
  })()`)
  check('?loadout=all: every weapon (fists to sniper) with full magazines and reserves', all.owned === 'fi,gr,kn,mg,pi,rail,rl,sn' && all.full, all)
  check('test mode: a respawn after a death refills everything', all.after.alive && all.after.mg === 40 && all.after.reserve === 200, all)
  check('Esc menu: "Spawn with all weapons: On" toggles off (and is saved)', all.label === 'Spawn with all weapons: On' && all.afterClick === 'Spawn with all weapons: Off' && all.saved === '', all)
  await p2.close()
}

check('no page errors', errors.length === 0, errors.slice(0, 3))
console.log(fails ? `${fails} FAILED` : 'all ok', '→', OUT)
await browser.close()
process.exit(fails ? 1 : 0)
