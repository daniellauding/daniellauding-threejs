// QA for the sniper rifle (slot 5), the pistol (6) and the knife (7), the shared hit hook
// (src/weapon/damage.ts) and fall damage (src/weapon/fall.ts).
//
//   arena1: the rifle on both sniper ledges (mirrored), picked up there, drawn with 5, in his hands
//   in third and first person, 5 rounds + spare, the bolt between shots, reload, the ammo box, the
//   scope on ADS (overlay, FOV 14 → 7 with the wheel, sway, Shift holds the breath, prone steadier,
//   out again), a body hit (80) and a head hit (frag) on a bot, the HUD (slot 5 only once owned,
//   SNIPER 5 / n, zoom); pistol and knife from the start, switching 1–7 and Q, pistol 12 rounds,
//   reload, light ADS zoom; knife 50 from the front, a backstab frags; a damageable gets onHit;
//   Longshot towers; Sommardal: rifles on both hunting stands and the lookout tower, a scoped round
//   that reaches a bot 150+ m away; falls: a jump, the 2.4 m ledge and stairs do nothing, the 7 m
//   tower hurts, 20 m kills, water saves you; the layout at 390.
//
// Waits are in game time (frames × the loop's dt, ≤ 0.1 s a frame), so a slow machine only
// makes it take longer.
//
//   npm run build && npx vite preview --port 4831 &
//   SCENE_URL='http://localhost:4831/?test=1&mp=0' node scripts/sniper-qa.mjs   → OUT (qa/sniper)
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:4831/?test=1&mp=0'
const OUT = path.resolve(process.env.OUT ?? 'qa/sniper')
const ONLY = process.env.ONLY ?? '' // e.g. ONLY=falls,phone
fs.mkdirSync(OUT, { recursive: true })

const errors = []
let fails = 0
/** checks of the section running now (printed when it completes, so a retry does not count twice) */
let buffer = []
const check = (name, ok, info) => buffer.push({ name, ok, info })
const want = (part) => !ONLY || ONLY.split(',').includes(part)
let browser = null

/**
 * One part of the run in its own browser. On a loaded machine headless Chrome is sometimes
 * closed under us (memory); the part is then run again from the start (twice at most).
 */
async function section(name, fn) {
  if (process.env.SECTION && !name.includes(process.env.SECTION)) return
  for (let attempt = 1; attempt <= 3; attempt++) {
    buffer = []
    browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
    try {
      await fn()
      for (const c of buffer) {
        if (!c.ok) fails++
        console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.info !== undefined ? '  ' + JSON.stringify(c.info) : ''}`)
      }
      await browser.close().catch(() => {})
      return
    } catch (e) {
      await browser.close().catch(() => {})
      const closed = /closed|crash|Target/i.test(String(e?.message ?? e))
      console.log(`     ${name}: ${closed ? 'browser closed' : 'error'} (attempt ${attempt}): ${String(e?.message ?? e).split('\n')[0]}`)
      if (!closed || attempt === 3) { fails++; console.log(`FAIL ${name}: did not complete`); return }
    }
  }
}

async function open(viewport, map) {
  const page = await browser.newPage({ viewport })
  page.setDefaultTimeout(600000)
  page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
  page.on('console', (m) => { if (m.type() === 'error' && !/pointer lock|WebSocket|ERR_CONNECTION/i.test(m.text())) errors.push(m.text()) })
  await page.goto(`${URL_}${URL_.includes('?') ? '&' : '?'}map=${map}`)
  await page.waitForFunction((m) => window.__game && !document.getElementById('loading') && window.__game.maps.currentMap() === m, map, { timeout: 300000 })
  page.ev = (code) => page.evaluate(`(async () => {
    const G = window.__game, T = G.THREE, AR = G.arsenal
    const wait = (ms) => new Promise(r => setTimeout(r, ms))
    const frame = () => new Promise(r => requestAnimationFrame(() => r()))
    const frames = async (n) => { for (let i = 0; i < n; i++) await frame() }
    /** wait this much game time (the loop's dt is capped at 0.1 s a frame) */
    const game = async (s) => { let t = 0, last = performance.now(); while (t < s) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now } }
    /** until fn() is true, at most this much game time */
    const until = async (fn, s = 10) => { let t = 0, last = performance.now(); while (!fn() && t < s) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now } return fn() }
    const D = await G.maps.debug()
    const A = D.anchor
    const W = (x, y, z) => new T.Vector3(x + A.x, y + A.y, z + A.z)
    const L = (p) => [+(p.x - A.x).toFixed(2), +(p.y - A.y).toFixed(2), +(p.z - A.z).toFixed(2)]
    const gy = (x, z) => D.map.terrain ? D.map.terrain.at(x, z) : 0
    const key = (c) => { document.dispatchEvent(new KeyboardEvent('keydown', { code: c })); document.dispatchEvent(new KeyboardEvent('keyup', { code: c })) }
    const canvas = document.getElementById('canvas')
    const aim = async (on) => { canvas.dispatchEvent(new MouseEvent(on ? 'mousedown' : 'mouseup', { button: 2, bubbles: true })); await game(0.45) }
    const put = async (x, y, z) => { for (const k in G.keys) G.keys[k] = false; G.player.position.copy(W(x, y ?? gy(x, z), z)); G.player.velocity.set(0, 0, 0); AR.fall.reset(G.player.position); await frames(3) }
    /** point the camera at a world point (first person: from the eye) */
    const look = async (p) => { for (let i = 0; i < 3; i++) { const e = G.camera.getWorldPosition(new T.Vector3()); const d = p.clone().sub(e).normalize(); G.cam.yaw = Math.atan2(-d.x, -d.z); G.cam.pitch = Math.asin(d.y); await frames(2) } }
    const draw = async (w, slot) => { if (AR.current !== w || !G.weapon.holding) key('Digit' + slot); return until(() => AR.current === w && G.weapon.holding && AR['switchT'] >= 1, 20) }
    const bots = async (n) => { const B = await G.bots(); B.debug.peaceful = true; B.command(String(n)); await until(() => B.list.length === n, 10); B['thinkMap'] = () => {}; return B }
    const remote = (B, b) => B['remotes'].map.get(b.info.id)
    ${code}
  })()`)
  page.shot = async (name) => { const f = path.join(OUT, `${name}.png`); await page.screenshot({ path: f }); console.log('     ' + f) }
  return page
}

const SETUP_SNIPER = `const p = AR.pickups.list.find(p => p.weapon === 'sn' && p.kind === 'weapon' && p.pos.z < A.z); const l = L(p.pos); await put(l[0], l[1], l[2]); await until(() => AR.owned.has('sn'), 5); await draw('sn', 5)`
const FPS = `if (G.cam.thirdPerson) { G.toggleFpsMode(); await game(0.6) }`

// ================= arena1: sniper =================
if (want('arena')) await section('arena: pickups, draw, fire', async () => {
  const page = await open({ width: 1280, height: 800 }, 'arena1')
  const ev = page.ev

  const spots = await ev(`return AR.pickups.list.filter(p => !p.off && p.weapon === 'sn').map(p => ({ kind: p.kind, at: L(p.pos) }))`)
  const guns = spots.filter((s) => s.kind === 'weapon')
  check('arena1: a sniper rifle on each team\'s sniper ledge (2.4 m up, mirrored north/south)',
    guns.length === 2 && guns.every((g) => Math.abs(g.at[1] - 2.4) < 0.01 && Math.abs(Math.abs(g.at[2]) - 18.1) < 0.01) && guns[0].at[2] === -guns[1].at[2], guns)
  check('arena1: a sniper ammo box on each ledge', spots.filter((s) => s.kind === 'ammo' && Math.abs(s.at[1] - 2.4) < 0.01).length === 2, spots)
  const start = await ev(`const s = document.querySelector('.q-slot[data-w="sn"]'); return { snHidden: !!s && getComputedStyle(s).display === 'none', hud: document.getElementById('q-hud').classList.contains('hidden'), pi: AR.owned.has('pi'), kn: AR.owned.has('kn'), picked: AR.picked() }`)
  check('start: pistol and knife are his, the HUD stays hidden until there is something to show, no slot 5', start.snHidden && start.hud && start.pi && start.kn && start.picked === 0, start)

  // the pickup on the ledge, seen from the field below
  await ev(`const p = AR.pickups.list.find(p => p.weapon === 'sn' && p.kind === 'weapon' && p.pos.z < A.z); await put(-14, 0, -11.5); G.cam.distance = G.cam.currentDistance = 3.5
    const e = G.camera.getWorldPosition(new T.Vector3()); const d = p.pos.clone().sub(e); G.cam.yaw = Math.atan2(d.x, d.z) + Math.PI; G.cam.pitch = -0.12; await game(0.6)`)
  await page.shot('sn-pickup-ledge')

  const took = await ev(`const p = AR.pickups.list.find(p => p.weapon === 'sn' && p.kind === 'weapon' && p.pos.z < A.z); const l = L(p.pos); await put(l[0], l[1], l[2]); await until(() => AR.owned.has('sn'), 5)
    return { owned: AR.owned.has('sn'), gone: !p.root.visible, mag: AR.mag.sn, reserve: AR.reserve.sn }`)
  check('pickup on the ledge: sniper owned, the pickup gone until it respawns, 5 in the magazine + 5 spare', took.owned && took.gone && took.mag === 5 && took.reserve === 5, took)
  const drawn = await ev(`const ok = await draw('sn', 5); await game(0.3)
    const slot = document.querySelector('.q-slot[data-w="sn"]')
    return { ok, cur: AR.current, slot: getComputedStyle(slot).display !== 'none' && slot.classList.contains('current'), label: document.querySelector('#weapon-ammo .ammo-label').textContent,
      count: document.querySelector('#weapon-ammo .ammo-count').textContent, hint: document.querySelector('#weapon-ammo .ammo-hint').textContent }`)
  check('5 draws the sniper rifle: in hand, slot 5 shown and lit, ammo panel SNIPER 5 / 5', drawn.ok && drawn.slot && drawn.label === 'SNIPER' && drawn.count === '5' && drawn.hint.startsWith('/ 5'), drawn)

  await ev(`await put(-15.5, 2.4, -17.4); G.cam.yaw = 2.6; G.cam.pitch = 0.05; G.cam.distance = G.cam.currentDistance = 2.2; G.cam.frontView = true; await game(0.9)`)
  check('third person: the sniper model is the one on the rifle', await ev(`const m = G.weapon.models.world.getObjectByName('weapon-sn'); return !!m && m.visible && m.parent.visible`))
  await page.shot('sn-3p-hands')
  await ev(`G.cam.frontView = false; await game(0.2)`)

  const fire = await ev(`await put(-14, 2.4, -17.6); G.cam.yaw = 0; G.cam.pitch = 0.1; await game(0.3); const p0 = G.cam.pitch
    const a = G.weapon.shoot(); const p1 = G.cam.pitch; const b = G.weapon.shoot(); await game(0.6); const bolt = G.weapon.models.world.getObjectByName('sn-bolt').rotation.x
    await game(0.8); const c = G.weapon.shoot(); await frames(2)
    return { a, b, c, mag: AR.mag.sn, fired: AR.fired.sn, kick: +(p0 - p1).toFixed(3), bolt: +bolt.toFixed(2), count: document.querySelector('#weapon-ammo .ammo-count').textContent }`)
  check('fire: one round per bolt cycle (a second shot at once does nothing), 5 → 3, HUD counts', fire.a && !fire.b && fire.c && fire.mag === 3 && fire.fired === 2 && fire.count === '3', fire)
  check('fire: the bolt is worked between shots, the aim kicks up', fire.bolt < -0.3 && Math.abs(fire.kick) > 0.005, fire)

})

if (want('arena')) await section('arena: first person and the scope', async () => {
  const page = await open({ width: 1280, height: 800 }, 'arena1')
  const ev = page.ev
  await ev(SETUP_SNIPER + `; await put(-14, 2.4, -17.6)`)
  // first person and the scope
  await ev(`G.toggleFpsMode(); await game(0.6); G.cam.yaw = Math.PI; G.cam.pitch = -0.05; await game(0.6)`)
  const fp = await ev(`return { vm: G.weapon.models.viewGroup.visible, model: G.weapon.models.view.getObjectByName('weapon-sn')?.visible, hands: G.weapon.models.viewGroup.getObjectByName('fps-hands')?.visible }`)
  check('first person: viewmodel sniper and hands', fp.vm && fp.model && fp.hands, fp)
  await page.shot('sn-1p-hands')
  const sc = await ev(`await aim(true); await until(() => AR.scope.on, 5); const s = AR.scope; const el = document.getElementById('sniper-scope')
    return { on: s.on, fov: +G.camera.fov.toFixed(1), overlay: getComputedStyle(el).opacity === '1' && getComputedStyle(el).visibility === 'visible',
      cross: getComputedStyle(document.getElementById('weapon-crosshair')).visibility, vm: G.weapon.models.viewGroup.visible, hint: document.querySelector('#weapon-ammo .ammo-hint').textContent,
      zoom: el.querySelector('.sc-zoom').textContent }`)
  check('scope on ADS: overlay up, FOV 14°, viewmodel and crosshair hidden, zoom ×8 in the scope and the ammo panel', sc.on && Math.abs(sc.fov - 14) < 0.6 && sc.overlay && sc.cross === 'hidden' && !sc.vm && /×8/.test(sc.hint) && sc.zoom === '×8', sc)
  await page.shot('sn-scope')
  const sway = await ev(`const s = AR.scope; const amp = async (sec) => { let m = 0, t = 0, last = performance.now(); while (t < sec) { await frame(); const now = performance.now(); t += Math.min((now - last) / 1000, 0.1); last = now; m = Math.max(m, Math.hypot(s.sway.x, s.sway.y)) } return m }
    s.breath = 1; const stand = await amp(1.5)
    G.keys.ShiftLeft = true; await game(0.2); const holding = s.holding; const breath = await amp(1.5); G.keys.ShiftLeft = false; await game(0.1)
    s.breath = 1; s['tired'] = 0; G.player.isProne = true; await game(0.3); const prone = await amp(1.5); G.player.isProne = false; await game(0.3)
    return { stand: +stand.toFixed(5), breath: +breath.toFixed(5), holding, prone: +prone.toFixed(5) }`)
  check('scope: the sight sways a little; Shift holds the breath (much steadier); prone steadier', sway.stand > 0.001 && sway.stand < 0.012 && sway.holding && sway.breath < sway.stand * 0.4 && sway.prone < sway.stand * 0.6, sway)
  // on the canvas, where the camera's own wheel zoom listens (first person keeps the orbit distance: thirdPerson is the flag)
  const zoom = await ev(`const C = G.renderer.domElement; C.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })); await game(0.4); const a = +G.camera.fov.toFixed(1); const z2 = document.querySelector('#sniper-scope .sc-zoom').textContent
    C.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })); await game(0.4); const b = +G.camera.fov.toFixed(1)
    return { zoomIn: a, z2, zoomOut: b, stillFps: !G.cam.thirdPerson }`)
  check('scope: the wheel steps the zoom 14° ↔ 7° (×8 ↔ ×16) and does not leave first person', Math.abs(zoom.zoomIn - 7) < 0.5 && zoom.z2 === '×16' && Math.abs(zoom.zoomOut - 14) < 0.6 && zoom.stillFps, zoom)
  const out = await ev(`await aim(false); await game(0.3); return { on: AR.scope.on, fov: +G.camera.fov.toFixed(1), vm: G.weapon.models.viewGroup.visible, overlay: getComputedStyle(document.getElementById('sniper-scope')).visibility }`)
  check('scope off when the aim is let go: FOV back to 90, viewmodel back', !out.on && Math.abs(out.fov - 90) < 1 && out.vm && out.overlay === 'hidden', out)

  const rel = await ev(`AR.mag.sn = 0; AR.reserve.sn = 5; G.weapon.reload(); await frames(2); const during = document.querySelector('#weapon-ammo .ammo-count').textContent; const ok = await until(() => AR.mag.sn === 5, 6)
    return { during, ok, mag: AR.mag.sn, reserve: AR.reserve.sn }`)
  check('reload: refills the magazine from the spare rounds (2.6 s)', rel.during === '–' && rel.ok && rel.reserve === 0, rel)
  const box = await ev(`const p = AR.pickups.list.find(p => p.weapon === 'sn' && p.kind === 'ammo' && p.pos.z < A.z); const l = L(p.pos); const r0 = AR.reserve.sn; await put(l[0], l[1], l[2]); await until(() => !p.root.visible, 5); return { r0, reserve: AR.reserve.sn, gone: !p.root.visible }`)
  check('ammo box on the ledge: +5 sniper rounds', box.reserve === box.r0 + 5 && box.gone, box)

})

if (want('arena')) await section('arena: body and head hits', async () => {
  const page = await open({ width: 1280, height: 800 }, 'arena1')
  const ev = page.ev
  await ev(SETUP_SNIPER + '; ' + FPS)
  const hits = await ev(`const B = await bots(1); const b = B.list[0]
    await put(0, 0, 14); b.pos.copy(W(0, 0, -12)); b.info.hp = 100; await game(0.5)
    await aim(true); await until(() => AR.scope.on, 5); G.keys.ShiftLeft = true; await game(0.2)
    await look(remote(B, b).pos.clone().add(new T.Vector3(0, 1.0, 0))); await game(0.1); G.weapon.shoot(); await frames(2)
    const body = { hp: b.info.hp, head: AR.lastSniper.head, dist: AR.lastSniper.dist, hit: AR.lastSniper.hit }
    b.info.hp = 100; await game(1.3)
    await look(remote(B, b).pos.clone().add(new T.Vector3(0, 1.58, 0))); await game(0.1); G.weapon.shoot(); await frames(2)
    const head = { alive: b.info.alive, head: AR.lastSniper.head, damage: AR.lastSniper.damage, feed: document.getElementById('mp-feed')?.textContent ?? '' }
    G.keys.ShiftLeft = false; await aim(false)
    return { body, head }`)
  check('body hit (scoped): 80 damage, not a frag', hits.body.hp === 20 && !hits.body.head && hits.body.hit === 'player', hits.body)
  check('head hit (scoped): 150 damage, a frag (kill feed "You SNIPER Bot")', !hits.head.alive && hits.head.head && hits.head.damage === 150 && /SNIPER/.test(hits.head.feed), hits.head)

})

if (want('arena')) await section('arena: pistol, knife, hit hook', async () => {
  const page = await open({ width: 1280, height: 800 }, 'arena1')
  const ev = page.ev
  await ev(SETUP_SNIPER + '; ' + FPS)
  // ---- pistol and knife ----
  const sw = await ev(`const order = []; for (const [w, n] of [['pi', 6], ['kn', 7], ['sn', 5], ['pi', 6]]) { await draw(w, n); order.push(AR.current) }
    key('KeyQ'); await until(() => AR['switchT'] >= 1, 3); order.push(AR.current)
    return order`)
  check('switching: 6 pistol, 7 knife, 5 sniper, 6 pistol, Q back to the last', sw.join() === 'pi,kn,sn,pi,sn', sw)
  const pi = await ev(`await draw('pi', 6); await game(0.2); const label = document.querySelector('#weapon-ammo .ammo-label').textContent, hint = document.querySelector('#weapon-ammo .ammo-hint').textContent
    AR.mag.pi = 12; let n = 0; for (let i = 0; i < 3; i++) { if (G.weapon.shoot()) n++; await game(0.25) }
    const auto = G.weapon.shoot() && G.weapon.shoot()
    const mag = AR.mag.pi; AR.mag.pi = 0; G.weapon.reload(); const r = await until(() => AR.mag.pi === 12, 3)
    await aim(true); await game(0.3); const fov = +G.camera.fov.toFixed(1); const sc = AR.scope.on; await aim(false); await game(0.3)
    return { label, hint, n, auto, mag, r, fov, sc, slot: document.querySelector('.q-slot[data-w="pi"]').classList.contains('owned') }`)
  check('pistol: PISTOL 12 / ∞, semi-auto (one round per shot, not two at once), reload, light ADS zoom (FOV 55, no scope)', pi.label === 'PISTOL' && pi.hint === '/ ∞' && pi.n === 3 && !pi.auto && pi.mag <= 9 && pi.r && Math.abs(pi.fov - 55) < 1 && !pi.sc && pi.slot, pi)
  await page.shot('pi-1p')
  const kn = await ev(`await draw('kn', 7); await game(0.2); const label = document.querySelector('#weapon-ammo .ammo-label').textContent
    const B = await bots(1); const b = B.list[0]
    // the bot from the head shot respawns first (a respawn turns it to its spawn's yaw)
    await until(() => b.info.alive && b.info.hp === 100, 8)
    // in front of it, facing it (it faces +Z)
    b.pos.copy(W(-12, 0, 8)); b.yaw = 0; await game(0.4)
    await put(-12, 0, 9.4); await game(0.3); await look(remote(B, b).pos.clone().add(new T.Vector3(0, 1.2, 0))); G.weapon.shoot(); await frames(2)
    const front = { hp: b.info.hp, back: AR.lastStab.back, hit: AR.lastStab.hit }
    await game(0.6); b.info.hp = 100
    // behind it: he stands at −Z looking along +Z, the way it faces
    // (round the side: a teleport through it would leave the first-person camera a frame behind)
    await put(-10, 0, 8); await game(0.3); await put(-12, 0, 6.6); await game(0.4); await look(remote(B, b).pos.clone().add(new T.Vector3(0, 1.2, 0))); await game(0.1); G.weapon.shoot(); await frames(2)
    const back = { alive: b.info.alive, back: AR.lastStab.back, damage: AR.lastStab.damage, hit: AR.lastStab.hit, yaw: +remote(B, b).yaw.toFixed(2), feed: document.getElementById('mp-feed')?.textContent ?? '' }
    B.command('0'); await game(0.3)
    return { label, front, back }`)
  check('knife: KNIFE in the ammo panel; a stab from the front: 50 damage', kn.label === 'KNIFE' && kn.front.hp === 50 && !kn.front.back && kn.front.hit === 'player', kn)
  check('knife: from behind it is a frag (backstab, "KNIFE" in the kill feed)', !kn.back.alive && kn.back.back && kn.back.damage === 200 && /KNIFE/.test(kn.back.feed), kn.back)
  const dm = await ev(`const box = new T.Mesh(new T.BoxGeometry(2, 2, 2), new T.MeshStandardMaterial()); box.position.copy(W(0, 1, 6)); G.scene.add(box); box.updateMatrixWorld()
    const got = []; let hp = 100
    const off = G.damage.damageables.add({ root: box, alive: () => hp > 0, onHit: (e) => { hp -= e.damage; got.push([e.weapon, e.damage, e.kind, e.splash]) } })
    const heard = []; const stop = G.damage.onHit((e) => heard.push(e.kind))
    await draw('pi', 6); await put(0, 0, 14); await look(box.position.clone()); await game(0.2); G.weapon.shoot(); await frames(2)
    off(); stop(); box.removeFromParent()
    return { got, hp, heard }`)
  check('hit hook: a registered damageable gets onHit (pistol, 20, kind damageable), onHit listeners hear it', dm.got.length === 1 && dm.got[0][0] === 'pi' && dm.got[0][1] === 20 && dm.got[0][2] === 'damageable' && dm.hp === 80 && dm.heard.includes('damageable'), dm)

})

if (want('arena')) await section('longshot, arena1 ledge falls', async () => {
  const page = await open({ width: 960, height: 600 }, 'arena1')
  const ev = page.ev
  await ev(`await G.maps.switchMap('longshot'); await game(0.5)`)
  const ls = await ev(`return AR.pickups.list.filter(p => !p.off && p.weapon === 'sn').map(p => ({ kind: p.kind, at: L(p.pos) }))`)
  check('longshot: a sniper rifle up in each tower (4 m), mirrored west/east, ammo on the ridge', ls.filter((s) => s.kind === 'weapon' && s.at[1] === 4 && Math.abs(Math.abs(s.at[0]) - 49.6) < 0.01).length === 2 && ls.filter((s) => s.kind === 'ammo').length === 2, ls)

  const ledge = await ev(`await G.maps.switchMap('arena1'); await game(0.5); AR.health.hp = 100
    // (in front of the ledge, from the ground: a teleport off it would be swept back through the railing)
    await put(-14, 0, -15.2); await game(0.2); await put(-14, 2.45, -15.2); await until(() => G.player.isGrounded && L(G.player.position)[1] < 0.5, 8); await game(0.2)
    const a = { hp: AR.health.hp, h: +AR.fall.last.h.toFixed(2), y: L(G.player.position)[1] }
    await put(15.5, 0, -12); G.cam.yaw = Math.PI; G.cam.pitch = 0.2; G.keys.KeyW = true; await until(() => L(G.player.position)[1] > 2.3, 6); G.keys.KeyW = false; await game(0.5)
    const top = L(G.player.position)
    G.player.velocity.y = 8; G.player.isGrounded = false; await until(() => G.player.isGrounded, 3); await game(0.2)
    return { ledge: a, stairs: AR.health.hp, top, jump: +AR.fall.last.h.toFixed(2) }`)
  check('falls: stepping off the 2.4 m ledge, walking up the stairs to the catwalk and a jump do not hurt', ledge.ledge.hp === 100 && ledge.ledge.h > 1.5 && ledge.stairs === 100 && ledge.top[1] > 2.3 && ledge.jump > 1, ledge)
})

// ================= Sommardal =================
if (want('sommardal')) await section('sommardal: pickups and the long shot', async () => {
  const page = await open({ width: 960, height: 600 }, 'sommardal')
  const ev = page.ev
  const sd = await ev(`return AR.pickups.list.filter(p => !p.off && p.weapon === 'sn').map(p => ({ kind: p.kind, at: L(p.pos), ground: +gy(L(p.pos)[0], L(p.pos)[2]).toFixed(2) }))`)
  const stands = sd.filter((s) => s.kind === 'weapon')
  check('sommardal: sniper rifles on both hunting stands (4 m up) and the lookout tower (7 m up)',
    stands.length === 3 && stands.filter((s) => Math.abs(s.at[1] - s.ground - 4) < 0.05).length === 2 && stands.some((s) => s.at[0] === 8 && s.at[2] === 9 && Math.abs(s.at[1] - s.ground - 7) < 0.05), stands)
  check('sommardal: ammo on both hills', sd.filter((s) => s.kind === 'ammo').length === 2, sd)

  // the long shot: from Kullen's stand at a bot 150+ m away with a clear line (found by a ray)
  const far = await ev(`const p = AR.pickups.list.find(p => p.weapon === 'sn' && p.kind === 'weapon' && p.pos.x > A.x + 30); const l = L(p.pos); await put(l[0], l[1], l[2]); await until(() => AR.owned.has('sn'), 5)
    if (!AR.owned.has('sn')) return { err: 'not taken' }
    await draw('sn', 5); AR.mag.sn = 5
    if (!G.cam.thirdPerson) {} else { G.toggleFpsMode(); await game(0.5) }
    const eye = G.camera.getWorldPosition(new T.Vector3())
    const list = G.weapon.collectHitList([]); const ray = new T.Raycaster()
    let spot = null
    for (const [x, z] of [[-50, -60], [-60, -52], [-45, -70], [-30, -75], [-20, -85], [-70, -30], [-5, -88], [-55, -75], [10, -92], [-80, -10], [-40, -60]]) {
      const t = W(x, gy(x, z) + 1.1, z); const d = t.clone().sub(eye); const dist = d.length(); if (dist < 165) continue
      ray.set(eye, d.normalize()); ray.far = dist; const h = ray.intersectObjects(list, true)[0]
      if (!h || h.distance > dist - 0.6) { spot = [x, z, +dist.toFixed(1)]; break }
    }
    if (!spot) return { err: 'no clear line found' }
    const B = await bots(1); const b = B.list[0]; b.pos.copy(W(spot[0], gy(spot[0], spot[1]), spot[1])); b.info.hp = 100; await game(0.5)
    await aim(true); await until(() => AR.scope.on, 5); G.keys.ShiftLeft = true; await game(0.2)
    let shots = 0
    for (let i = 0; i < 3 && b.info.hp === 100; i++) { await look(remote(B, b).pos.clone().add(new T.Vector3(0, 1.0, 0))); await game(0.05); if (G.weapon.shoot()) shots++; await frames(2); if (b.info.hp === 100) await game(1.3) }
    G.keys.ShiftLeft = false
    return { spot, dist: AR.lastSniper.dist, apart: +G.player.position.distanceTo(remote(B, b).pos).toFixed(1), hit: AR.lastSniper.hit, hp: b.info.hp, alive: b.info.alive, shots }`)
  check('sommardal: a scoped round reaches a bot 150+ m away (from Kullen\'s stand) and hurts it', far.dist >= 150 && far.apart >= 150 && far.hit === 'player' && (far.hp < 100 || !far.alive), far)
  await page.shot('sn-sommardal-long-scope')
  await ev(`await aim(false); const B = await G.bots(); B.command('0'); await game(0.3)`)

})

if (want('sommardal')) await section('sommardal: falls', async () => {
  const page = await open({ width: 640, height: 400 }, 'sommardal')
  const ev = page.ev
  // falls
  // (from the ground beside it: a teleport off the deck would be swept back through the railing)
  const tower = await ev(`AR.health.hp = 100; const top = gy(8, 9) + 7; await put(11.6, undefined, 9); await game(0.3); const hp0 = AR.health.hp
    if (G.cam.thirdPerson === false) { G.toggleFpsMode(); await game(0.3) }
    await put(11.6, top + 0.05, 9); G.cam.yaw = Math.PI / 2; G.cam.pitch = 0.35; await until(() => G.player.isGrounded && L(G.player.position)[1] < top - 3, 20); await game(0.15)
    return { hp0, hp: AR.health.hp, h: +AR.fall.last.h.toFixed(2), dmg: AR.fall.last.damage, vignette: +getComputedStyle(document.getElementById('q-vignette')).opacity, hud: document.querySelector('.q-hp b').textContent }`)
  check('falls: off the 7 m lookout tower hurts (≈ 40 hp), the HUD shows it', tower.hp0 === 100 && tower.hp < 75 && tower.hp > 35 && tower.h > 6 && tower.hud === String(tower.hp), tower)
  await page.shot('fall-tower')
  const deadly = await ev(`await game(0.3); AR.health.hp = 100; await put(-10, gy(-10, 2) + 20, 2); await until(() => AR.health.dead || G.player.isGrounded, 20); await frames(2)
    return { dead: AR.health.dead, h: +AR.fall.last.h.toFixed(2), msg: document.getElementById('q-center').textContent }`)
  check('falls: 20 m kills (a death of your own, no frag)', deadly.dead && /fell/.test(deadly.msg), deadly)
  await ev(`await until(() => !AR.health.dead, 10); await game(0.3)`)
  const water = await ev(`const w = D.map.water[0]; const c = w.box.getCenter(new T.Vector3()); const x = c.x - A.x, z = c.z - A.z
    // a point of the river away from the bridges
    let px = x, pz = z; for (const [qx, qz] of [[-50, -34], [-78, -30], [48, -40], [-105, -14]]) { const p = W(qx, 0, qz); if (D.map.water.some(v => p.x > v.box.min.x && p.x < v.box.max.x && p.z > v.box.min.z && p.z < v.box.max.z)) { px = qx; pz = qz; break } }
    AR.health.hp = 100; await put(px, w.top + 12, pz); await until(() => G.player.isGrounded, 20); await game(0.3)
    return { at: [px, pz], hp: AR.health.hp, water: AR.fall.last.water, h: +AR.fall.last.h.toFixed(2) }`)
  check('falls: 12 m into the river does not hurt', water.hp === 100 && water.water, water)
})

// ================= phone =================
if (want('phone')) await section('phone', async () => {
  const ph = await open({ width: 390, height: 844 }, 'arena1')
  const mob = await ph.ev(`const p = AR.pickups.list.find(p => p.weapon === 'sn' && p.kind === 'weapon' && p.pos.z < A.z); const l = L(p.pos); await put(l[0], l[1], l[2]); await until(() => AR.owned.has('sn'), 5)
    await draw('sn', 5); await game(0.3)
    const hud = document.getElementById('q-hud').getBoundingClientRect(); const slots = [...document.querySelectorAll('.q-slot')].filter(s => getComputedStyle(s).display !== 'none').length
    await aim(true); await until(() => AR.scope.on, 5)
    const info = document.querySelector('#sniper-scope .sc-info').getBoundingClientRect()
    return { on: AR.scope.on, slots, hud: [Math.round(hud.left), Math.round(hud.right)], info: [Math.round(info.left), Math.round(info.top), Math.round(info.right), Math.round(info.bottom)], vw: innerWidth, vh: innerHeight }`)
  check('390: the HUD (only the weapons he has on a phone) fits, the scope and its info are on screen', mob.on && mob.slots >= 3 && mob.hud[0] >= 0 && mob.hud[1] <= mob.vw && mob.info[0] >= 0 && mob.info[2] <= mob.vw && mob.info[3] <= mob.vh, mob)
  await ph.shot('sn-390-scope')
})

if (errors.length) fails++
console.log(`${errors.length ? 'FAIL' : 'ok  '} no page errors${errors.length ? '  ' + JSON.stringify(errors.slice(0, 5)) : ''}`)
console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
