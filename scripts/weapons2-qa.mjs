// QA for weapons 2 (src/weapon/arsenal.ts and friends): every weapon fires, knockback
// by material (ball, polyhedron), crates break, rocket splash, grenade bounce + blast,
// HUD values, hands in first person, weapon switching, pickups, health/death, the
// Fortnite-style third-person aim, horses standing in the arena, bots, and the
// layout at 1280, 1440 and 390 (nothing overlapping).
//
//   npm run build && npx vite preview --port 4813 &
//   SCENE_URL=http://localhost:4813/?test=1 node scripts/weapons2-qa.mjs   → qa/w2/*.png
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const URL_ = process.env.SCENE_URL ?? 'http://localhost:4813/?test=1'
const OUT = path.resolve(process.env.OUT ?? 'qa/w2')
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const errors = []
let fails = 0
const shots = []
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

async function open(viewport, extra = {}) {
  const page = await browser.newPage({ viewport, ...extra })
  page.on('pageerror', (e) => { if (!/pointer lock/i.test(e.message)) errors.push(e.message) })
  page.on('console', (m) => { if (m.type() === 'error' && !/pointer lock/i.test(m.text())) errors.push(m.text()) })
  await page.goto(URL_)
  await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 })
  page.ev = (code) => page.evaluate(`(async () => { const G = window.__game, T = G.THREE, A = G.arsenal; const wait = (ms) => new Promise(r => setTimeout(r, ms)); const until = async (f, ms) => { const t0 = performance.now(); while (!f() && performance.now() - t0 < ms) await wait(30); return f() }; ${code} })()`)
  page.shot = async (name) => { const f = path.join(OUT, `${name}.png`); await page.screenshot({ path: f }); shots.push(f) }
  return page
}

/** Overlap of two visible rects (px²) */
const overlapJs = `const vis = (id) => { const e = typeof id === 'string' ? document.querySelector(id) : id; if (!e) return null; const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return null; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? r : null }
  const ov = (a, b) => !a || !b ? 0 : Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))`

const page = await open({ width: 1280, height: 800 })
const ev = page.ev
const rifle = `G.interactions.items.find((i) => i.config.name === 'Rifle')`
/** Point the camera (FPS) at a world point */
const aimAt = (p) => `{ const e = G.camera.position.clone(); const d = new T.Vector3(${p}).sub(e).normalize(); G.cam.yaw = Math.atan2(-d.x, -d.z); G.cam.pitch = Math.asin(d.y); await wait(250) }`

// ---- start: nothing changed for the plain playground
check('start: HUD hidden (full health, no weapons), key hints shown', await ev(`return document.getElementById('q-hud').classList.contains('hidden') && getComputedStyle(document.getElementById('instructions')).opacity === '1'`))
check('pickups and horses placed in the arena', await ev(`return A.pickups.list.length >= 9 && G.tps.stable.horses.length === 2`))

// ---- railgun as before, then the HUD shows
await ev(`const p = ${rifle}.model.position; G.player.position.set(p.x + 0.9, 0, p.z); G.player.facingYaw = Math.PI; G.cam.yaw = 0; G.cam.distance = G.cam.currentDistance = 3.2; G.cam.pitch = 0.15; await wait(500); await G.handleInteraction(); await wait(1200)`)
check('rifle picked up = railgun in slot 1', await ev(`return G.weapon.holding && A.current === 'rail' && A.owned.has('rail')`))
check('HUD shown: 100 health, slot 1 lit with 10 rounds', await ev(`const q = document.getElementById('q-hud'); return !q.classList.contains('hidden') && q.querySelector('.q-hp b').textContent === '100' && q.querySelector('.q-slot.current').dataset.w === 'rail' && q.querySelector('.q-slot.current .q-n').textContent === '10'`))
check('no weapon you do not have: 2 does nothing', await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2' })); await wait(100); return A.current === 'rail'`))

// ---- weapon pickups (walk through them): auto-switch to the new one
for (const [w, key] of [['mg', 'Machinegun'], ['rl', 'Rocket launcher'], ['gr', 'Grenade']]) {
  const r = await ev(`const p = A.pickups.list.find(p => p.kind === 'weapon' && p.weapon === '${w}'); G.player.position.set(p.pos.x, 0, p.pos.z); await wait(400); return { owned: A.owned.has('${w}'), cur: A.current, gone: !p.root.visible }`)
  check(`pickup: ${key} taken, in hand, pickup gone until it respawns`, r.owned && r.cur === w && r.gone, r)
}
check('HUD: four slots owned, ammo per weapon', await ev(`const s = [...document.querySelectorAll('.q-slot')].filter(b => getComputedStyle(b).display !== 'none').map(b => [b.dataset.w, b.classList.contains('owned'), b.querySelector('.q-n').textContent]); return s.every(x => x[1]) && s.find(x => x[0] === 'mg')[2] === String(A.mag.mg + A.reserve.mg)`))
await page.shot('w2-tp-grenade-arc')

// ---- switching: keys, Q, gamepad hook, HUD tap
const sw = await ev(`const k = (c) => { document.dispatchEvent(new KeyboardEvent('keydown', { code: c })); document.dispatchEvent(new KeyboardEvent('keyup', { code: c })) }
  k('Digit1'); await wait(50); const a = A.current; k('Digit3'); await wait(50); const b = A.current; k('KeyQ'); await wait(50); const c = A.current
  A.cycle(1); const d = A.current; document.querySelector('.q-slot[data-w="mg"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await wait(50)
  return [a, b, c, d, A.current, document.getElementById('weapon-ammo').querySelector('.ammo-label').textContent, document.getElementById('weapon-crosshair').dataset.w]`)
check('switch: 1 → rail, 3 → rockets, Q → last, D-pad next, HUD tap → MG; ammo panel and reticle follow', sw.join() === 'rail,rl,rail,mg,mg,MG,mg', sw)

// ---- third person (Fortnite-style): weapon out → faces the crosshair while walking
const strafe = await ev(`G.player.position.set(0, 0, 12); G.cam.yaw = 0.8; G.keys.KeyD = true; await wait(700); const f = G.player.facingYaw; G.keys.KeyD = false; await wait(200)
  const want = G.cam.yaw + Math.PI; let d = f - want; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI
  return { off: +Math.abs(d).toFixed(3), shoulder: +G.tps.rig.shoulder.toFixed(2) }`)
check('third person, weapon out: faces the aim while strafing, camera over the shoulder', strafe.off < 0.05 && strafe.shoulder > 0.9, strafe)

// ---- FPS: hands on the viewmodel
await ev(`G.player.position.set(0, 0, 4); G.player.velocity.set(0, 0, 0); G.cam.yaw = 0; G.toggleFpsMode(); await wait(700)`)
const hands = await ev(`const h = A.hands.group; let vis = true; for (let o = h; o; o = o.parent) vis = vis && o.visible
  const ndc = []; h.traverse(o => { if (o.isMesh && o.geometry.type === 'BoxGeometry') { const n = o.getWorldPosition(new T.Vector3()).project(G.camera); ndc.push(Math.abs(n.x) < 1 && Math.abs(n.y) < 1 && n.z < 1) } })
  return { vis, onScreen: ndc.filter(Boolean).length }`)
check('FPS: hands and sleeves drawn, both hands on screen (MG)', hands.vis && hands.onScreen >= 4, hands)
await page.shot('w2-fps-hands-mg')

// ---- machinegun: hold to fire, spread reticle blooms, ball and polyhedron knocked away
const ball = `G.interactions.items.find(i => i.config.name === 'Ball')`
const mg = await ev(`const b = ${ball}; b.model.position.set(0, 0.25, -1.5); G.props[0].vel.set(0,0,0); await wait(300)
  ${aimAt('0, 0.25, -1.5')}
  const s0 = parseFloat(getComputedStyle(document.getElementById('weapon-crosshair')).getPropertyValue('--s')) || 0
  const before = b.model.position.clone(); const ammo0 = A.mag.mg
  const c = document.getElementById('canvas')
  // pointer lock is refused headless: hold the fire button through the arsenal's own flag
  A['held'] = true; G.weapon.shoot(); await wait(450); const s1 = parseFloat(getComputedStyle(document.getElementById('weapon-crosshair')).getPropertyValue('--s')); A['held'] = false
  await wait(600)
  return { fired: ammo0 - A.mag.mg, moved: +b.model.position.distanceTo(before).toFixed(2), s0, s1 }`)
check('MG: holding fire keeps firing (fast), spread circle grows', mg.fired >= 4 && mg.s1 > mg.s0, mg)
check('MG: the ball is knocked away', mg.moved > 0.5, mg)
await page.shot('w2-fps-mg-fired')

const poly = await ev(`const o = G.scene.children.find(m => m.isMesh && m.geometry.type === 'OctahedronGeometry'); G.player.position.set(-4, 0, -12); await wait(300)
  const p0 = o.position.clone(); ${aimAt('-4, 0.6, -18')}
  A['held'] = true; G.weapon.shoot(); await wait(600); A['held'] = false; await wait(200)
  const mid = o.position.clone(); await wait(2500)
  return { moved: +mid.distanceTo(p0).toFixed(2), flew: +mid.y.toFixed(2), settled: +Math.abs(o.position.y - 0.6).toFixed(3) }`)
check('knockback: the octahedron flies off along the shots and settles on the floor', poly.moved > 0.3 && poly.settled < 0.02, poly)

// ---- crate breaks under machinegun fire (several hits), bench is static (scorch only)
const crate = await ev(`const t = G.weapon.targets.list.find(t => t.kind === 'crate' && !t.broken); const p = t.root.position
  G.player.position.set(p.x, 0, p.z + 5); await wait(300); ${aimAt('p.x, 0.35, p.z')}
  A.reserve.mg = 100; A.mag.mg = 40
  for (let i = 0; i < 30 && !t.broken; i++) { G.weapon.shoot(); await wait(110) }
  return { broken: t.broken }`)
check('crate (breakable) shatters after a few MG hits', crate.broken, crate)

// ---- rocket: projectile, splash breaks the bottles, knocks the ball
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3' })); await wait(500)`)
const rocket = await ev(`G.player.position.set(-4.6, 0, -8); G.player.velocity.set(0,0,0); await until(() => G.weapon.targets.list.filter(t => t.kind === 'bottle').every(t => !t.broken), 6000); await wait(400)
  const booms = []; const orig = A.explode.bind(A); A.explode = (w, at, own) => { booms.push([w, own]); return orig(w, at, own) }
  ${aimAt('-4.6, 0.85, -14')}
  let flying = 0; const ol = A.projectiles.launch.bind(A.projectiles); A.projectiles.launch = (k, ...r) => { if (k === 'rl') flying++; return ol(k, ...r) }
  const ok = G.weapon.shoot(); A.projectiles.launch = ol
  await until(() => booms.length > 0, 2000); await wait(100)
  A.explode = orig
  return { ok, flying, booms, bottles: G.weapon.targets.list.filter(t => t.kind === 'bottle' && t.broken).length, hp: A.health.hp }`)
check('rocket: fired as a projectile, explodes, splash breaks the bottles, no damage from afar', rocket.ok && rocket.flying === 1 && rocket.booms[0]?.[0] === 'rl' && rocket.bottles >= 2 && rocket.hp === 100, rocket)
await ev(`G.weapon.effects.update = () => {}; await wait(100)`)
await page.shot('w2-fps-rocket-blast')
await ev(`delete G.weapon.effects.update`)

// ---- rocket jump: at the feet, up he goes, a little self-damage
const jump = await ev(`G.player.position.set(10, 0, 10); G.player.velocity.set(0,0,0); A.mag.rl = 4; A['cooldown'] = 0; await wait(900)
  G.cam.pitch = -1.45; await wait(150); G.weapon.shoot(); let vy = 0, y = 0
  for (let i = 0; i < 40; i++) { await wait(25); vy = Math.max(vy, G.player.velocity.y); y = Math.max(y, G.player.position.y) }
  await until(() => G.player.isGrounded, 3000)
  return { vy: +vy.toFixed(1), y: +y.toFixed(2), hp: A.health.hp }`)
check('rocket jump: the blast throws him up (> 1.5 m), costs a little health', jump.y > 1.5 && jump.hp < 100 && jump.hp > 60, jump)
check('HUD: health number and vignette follow', await ev(`return document.querySelector('#q-hud .q-hp b').textContent === String(A.health.hp)`))

// ---- grenade: arc, bounces, goes off after the fuse
await ev(`G.cam.pitch = 0; document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit4' })); await wait(500)`)
check('grenade: throw arc shown, reticle switches', await ev(`return A.fx.arc.visible && document.getElementById('weapon-crosshair').dataset.w === 'gr'`))
const gren = await ev(`G.player.position.set(0, 0, 20); G.cam.yaw = 0; G.cam.pitch = 0.25; await wait(300)
  const booms = []; const orig = A.explode.bind(A); A.explode = (w, at, own) => { booms.push([w, +at.y.toFixed(2)]); return orig(w, at, own) }
  const n0 = A.reserve.gr; const t0 = performance.now(); G.weapon.shoot(); await wait(30)
  const p = A.projectiles.list.find(p => p.kind === 'gr'); let bounces = 0, lastVy = p ? p.vel.y : 0, minY = 9
  while (p && p.alive && performance.now() - t0 < 3500) { await wait(16); if (lastVy < -0.5 && p.vel.y > 0.2) bounces++; lastVy = p.vel.y; minY = Math.min(minY, p.pos.y) }
  const fuse = (performance.now() - t0) / 1000; A.explode = orig
  return { thrown: n0 - A.reserve.gr, bounces, fuse: +fuse.toFixed(2), booms }`)
check('grenade: thrown, bounces on the floor, explodes after the ~2 s fuse', gren.thrown === 1 && gren.bounces >= 1 && gren.fuse > 1.8 && gren.fuse < 2.8 && gren.booms[0]?.[0] === 'gr', gren)
await page.shot('w2-fps-grenade')

// ---- reload (MG): R refills from the reserve, reload bar on the ammo panel
const rel = await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2' })); await wait(500); A.mag.mg = 5; A.reserve.mg = 50
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR' })); document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR' })); await wait(500)
  const bar = document.querySelector('#weapon-ammo .ammo-bar').style.transform; const low = document.getElementById('weapon-ammo').classList.contains('reloading')
  await wait(1200); return { bar, low, mag: A.mag.mg, reserve: A.reserve.mg }`)
check('MG reload: bar fills, magazine refilled from the reserve', /scaleX\(0\.[1-9]/.test(rel.bar) && rel.low && rel.mag === 40 && rel.reserve === 15, rel)

// ---- health pickup heals, ammo box gives rounds
const pick = await ev(`A.health.damage(40); await wait(50); const hp0 = A.health.hp
  const h = A.pickups.list.find(p => p.kind === 'health' && p.root.visible); G.player.position.set(h.pos.x, 0, h.pos.z); await wait(300)
  const a = A.pickups.list.find(p => p.kind === 'ammo' && p.weapon === 'rl'); const r0 = A.reserve.rl; G.player.position.set(a.pos.x, 0, a.pos.z); await wait(300)
  return { hp0, hp: A.health.hp, rl: A.reserve.rl - r0 }`)
check('pickups: medkit +25 health, rocket box +5 rockets', pick.hp === pick.hp0 + 25 && pick.rl === 5, pick)

// ---- death offline: down, back up at the start after 2 s with full health
const death = await ev(`A.health.damage(500); await wait(100); const d = A.health.dead && G.player.isProne && !G.weapon.shoot()
  await until(() => !A.health.dead, 4000); return { died: d, back: !A.health.dead, hp: A.health.hp, at: G.player.position.toArray().map(v => +v.toFixed(1)) }`)
check('offline death: no shots while down, back after 2 s at the start, 100 health', death.died && death.back && death.hp === 100 && Math.hypot(death.at[0], death.at[2]) < 0.5, death)

// ---- horses standing in the arena: G rides, same mounted state, it stays where he got off; X still summons
await ev(`G.toggleFpsMode(); await wait(300)`)
const horse = await ev(`const h = G.tps.stable.horses[0]; const p = h.horse.root.position; G.player.position.set(p.x + 2, 0, p.z); G.cam.distance = G.cam.currentDistance = 6; await wait(400)
  const prompt = document.getElementById('interact-prompt'); const text = prompt.className === 'hidden' ? '' : prompt.textContent
  await G.handleInteraction(); await wait(300)
  const on = G.tps.mount.mounted && G.tps.mount.horse === h.horse && G.weapon.holstered
  G.keys.KeyW = true; await wait(1500); G.keys.KeyW = false; const speed = Math.hypot(G.player.velocity.x, G.player.velocity.z)
  await G.handleInteraction(); await wait(300); const left = h.horse.root.position.clone()
  await wait(500)
  return { text, on, speed: +speed.toFixed(1), off: !G.tps.mount.mounted, stays: left.distanceTo(h.horse.root.position) < 0.05 && left.distanceTo(h.home) > 2, inScene: !!h.horse.root.parent }`)
check('placed horse: "Press G to ride", G mounts (rifle holstered), rides, G gets off, the horse stays put', /G to ride/.test(horse.text) && horse.on && horse.speed > 5 && horse.off && horse.stays && horse.inScene, horse)
await page.shot('w2-horse-left')
const flinch = await ev(`const h = G.tps.stable.horses[1]; const p = h.horse.root.position; G.player.position.set(p.x, 0, p.z + 8); await wait(200)
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1' })); await wait(400)
  const p0 = p.clone(); h.flinchT = 0; G.tps.stable.flinch(h.horse.root.children[0]); return { flinch: h.flinchT > 0, still: p.distanceTo(p0) < 0.01 }`)
check('riderless horse shot: flinches, no knockback', flinch.flinch && flinch.still, flinch)
const summon = await ev(`G.player.position.set(0, 0, -40); await wait(300); G.tps.mount.press(); await wait(1500); const m = G.tps.mount.mounted && G.tps.mount.horse && !G.tps.stable.horses.some(h => h.horse === G.tps.mount.horse); G.tps.mount.press(); await wait(400); return m`)
check('X still summons its own horse', summon)

// ---- bots: /bots 2, they show with tags, take a frag, respawn, shoot back (easy)
const bots = await ev(`const B = await G.bots(); B.command('2'); await wait(1500)
  return { n: B.list.length, tags: [...document.querySelectorAll('.mp-tag')].map(t => t.textContent), corner: document.getElementById('mp-corner')?.textContent ?? '' }`)
check('bots: /bots 2 adds two, name tags, in the corner list', bots.n === 2 && bots.tags.includes('Bot 1') && /You/.test(bots.corner), bots)
const frag = await ev(`const B = await G.bots(); const b = B.list[0]; const think = B['think']; B['think'] = (x) => { x.vel.set(0, 0, 0) } // hold still for the aim (test only)
  G.player.position.set(b.pos.x + 6, 0, b.pos.z); await wait(400)
  G.toggleFpsMode(); await wait(400)
  const anyDead = () => B.list.find(x => !x.info.alive)
  for (let i = 0; i < 12 && !anyDead(); i++) { const p = B['remotes'].map.get(b.info.id).pos; ${aimAt('p.x, p.y + 1.1, p.z')}; G.weapon.shoot(); await wait(500) }
  B['think'] = think
  const v = anyDead(); const dead = !!v; const feed = document.getElementById('mp-feed').textContent
  await until(() => !v || v.info.alive, 5000)
  return { dead, feed, back: !!v && v.info.alive && v.info.hp === 100 }`)
check('bots: railgun frags a bot (kill feed "You RAIL Bot"), it respawns', frag.dead && /You.*RAIL.*Bot/.test(frag.feed) && frag.back, frag)
await page.shot('w2-bots')
const shotAt = await ev(`G.toggleFpsMode(); await wait(200); const B = await G.bots(); A.health.hp = 100; let shots = 0; const orig = A.remoteBullet.bind(A); A.remoteBullet = (o, e) => { shots++; return orig(o, e) }
  const t0 = performance.now(); const hp0 = A.health.hp
  await until(() => A.health.hp < hp0 && shots > 0, 20000); A.remoteBullet = orig
  return { hp: A.health.hp, shots, s: +((performance.now() - t0) / 1000).toFixed(1) }`)
check('bots: shoot at you (slowly, often missing) and hurt you', shotAt.hp < 100, shotAt)
const gone = await ev(`const B = await G.bots(); B.command('remove'); B.command('remove'); await wait(300); return { n: B.list.length, hook: G.weapon.shotHook }`)
check('bots: removed again, the shot hook is free', gone.n === 0 && gone.hook === null, gone)

// ---- layout 1280 and 1440: HUD, ammo, chat, stamina do not overlap
for (const w of [1280, 1440]) {
  await page.setViewportSize({ width: w, height: w === 1280 ? 800 : 900 })
  await ev(`G.player.position.set(0, 0, 6); G.tps.motion.stamina = 0.5; await wait(400)`)
  const lay = await ev(`${overlapJs}
    const hud = vis('#q-hud'), ammo = vis('#weapon-ammo'), chat = vis('#chat-area'), st = vis('#tps-stamina'), hint = vis('#instructions')
    return { hud: !!hud, ammo: !!ammo, overlaps: ov(hud, ammo) + ov(hud, chat) + ov(hud, st) + ov(ammo, st) + ov(hud, hint), inside: hud.left >= 0 && hud.right <= innerWidth && hud.bottom <= innerHeight }`)
  check(`desktop ${w}: HUD, ammo panel, chat, stamina side by side (no overlap)`, lay.hud && lay.ammo && lay.overlaps === 0 && lay.inside, lay)
  await page.shot(`w2-desktop-${w}`)
}

// ---- empty hands: a weapon pickup, then 2 draws it (the rifle comes along; its spot gives the railgun)
{
  const e = await open({ width: 1280, height: 800 })
  const r = await e.ev(`const rp = ${rifle}.model.position.clone()
    const p = A.pickups.list.find(p => p.kind === 'weapon' && p.weapon === 'mg'); G.player.position.set(p.pos.x, 0, p.pos.z); await wait(400)
    const a = { owned: A.owned.has('mg'), holding: G.weapon.holding }
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2' })); await wait(1500)
    a.drawn = G.weapon.holding && A.current === 'mg' && !A.owned.has('rail')
    await G.handleInteraction(); await wait(400)
    a.backAtSpot = ${rifle}.model.position.distanceTo(rp) < 0.05 && !G.weapon.holding
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2' })); await wait(1500)
    G.player.position.set(rp.x, 0, rp.z); await wait(400)
    a.rail = A.owned.has('rail') && G.weapon.holding
    return a`)
  check('empty hands: MG pickup kept, 2 draws it, G puts the rifle back, its spot gives the railgun', r.owned && !r.holding && r.drawn && r.backAtSpot && r.rail, r)
  await e.close()
}

// ---- phone 390: HUD at the top, nothing over the stick, the action bar or the ammo panel; tap an icon to switch
{
  const m = await open({ width: 390, height: 844 }, { hasTouch: true, isMobile: true })
  await m.ev(`const p = ${rifle}.model.position; G.player.position.set(p.x + 0.9, 0, p.z); G.cam.yaw = 0.4; await wait(500); await G.handleInteraction(); await wait(1200)
    for (const w of ['mg', 'rl', 'gr']) { const p = A.pickups.list.find(p => p.kind === 'weapon' && p.weapon === w); G.player.position.set(p.pos.x, 0, p.pos.z); await wait(300) }
    G.player.position.set(0, 0, 6); G.tps.motion.stamina = 0.5; await wait(400)`)
  const lay = await m.ev(`${overlapJs}
    const els = { hud: vis('#q-hud'), ammo: vis('#weapon-ammo'), bar: vis('#mobile-bar'), stick: vis('#joystick-zone'), stamina: vis('#tps-stamina'), prompt: vis('#interact-prompt') }
    const pairs = [['hud', 'ammo'], ['hud', 'bar'], ['hud', 'stick'], ['hud', 'stamina'], ['ammo', 'bar'], ['ammo', 'stick'], ['stamina', 'bar'], ['stamina', 'stick']]
    const bad = pairs.filter(([a, b]) => ov(els[a], els[b]) > 0).map(p => p.join('/'))
    const slot = document.querySelector('.q-slot').getBoundingClientRect()
    return { shown: !!els.hud, bad, slotW: slot.width, slotH: slot.height, noHScroll: document.documentElement.scrollWidth <= innerWidth, inside: els.hud.right <= innerWidth && els.hud.left >= 0 }`)
  check('phone 390: HUD at the top, no overlaps, slots ≥ 44 px, no sideways scroll', lay.shown && lay.bad.length === 0 && lay.slotW >= 44 && lay.slotH >= 44 && lay.noHScroll && lay.inside, lay)
  await m.tap('.q-slot[data-w="rl"]')
  await m.waitForTimeout(200)
  check('phone: tapping a weapon icon switches to it', (await m.ev(`return A.current`)) === 'rl')
  const fireOk = await m.ev(`await wait(400); const n = A.mag.rl; return n`)
  await m.tap('#btn-fire')
  await m.waitForTimeout(150)
  check('phone: FIRE fires the weapon in hand (rocket)', (await m.ev(`return A.mag.rl`)) === fireOk - 1)
  await m.shot('w2-phone')
  await m.close()
}

await browser.close()
if (errors.length) console.log('page errors:', errors.slice(0, 8))
console.log(`\n${fails ? fails + ' failed' : 'all ok'} · shots:\n  ${shots.join('\n  ')}`)
process.exit(fails || errors.length ? 1 : 0)
