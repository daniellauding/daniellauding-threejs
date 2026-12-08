import * as THREE from 'three'
import type { Character } from '../character'
import type { Interactable, InteractionManager } from '../interactable'
import { scene, camera, refreshCollidableFor } from '../scene'
import { keys, cam, isAiming, isFpsMode } from '../input/keyboard'
import { isChatActive } from '../ui/chat'
import { QuakeHud, type SlotState } from '../ui/quakeHud'
import type { Weapon } from './index'
import type { Target } from './targets'
import {
  WEAPONS, ORDER, SELF_DAMAGE, ROCKET_SPEED, GRENADE_SPEED, GRENADE_LIFT, GRENADE_GRAVITY, type WeaponId,
  SNIPER_RANGE, SNIPER_HEAD, HEAD_FROM, KNIFE_BACK,
} from './defs'
import { CHARACTER_HEIGHT } from '../constants'
import { mapHooks } from '../maps/hooks'
import { rig } from '../tps/camera'
import { Scope } from './scope'
import { SniperFx } from './sniperFx'
import { FallTracker, fallDamage, inMapWater } from './fall'
import { damageables, emitHit } from './damage'
import { aimHook } from '../input/aimHook'
import { buildWeaponModel } from './models'
import { FpsHands } from './hands'
import { WeaponFx } from './fx'
import { Projectiles, type Proj } from './projectiles'
import { Physics } from './physics'
import { Health } from './health'
import { Pickups, type Pickup } from './pickups'
import { vehicleHits } from '../tps/vehicleSim'

/**
 * Weapons 2: slots 1–4 on top of the railgun (src/weapon/index.ts, unchanged
 * when the railgun is out). The rifle the player picks up stays the thing in his
 * hands; switching swaps the model on it (third person and viewmodel), so the
 * hold pose, arm IK, ADS, holstering on the mount and the multiplayer snapshot
 * work for every weapon.
 *
 *  - 1 railgun, 2 machinegun (hitscan, spread that blooms), 3 rocket launcher
 *    (projectile, splash, knockback, rocket jumps), 4 grenades (arc, bounce, fuse),
 *    5 sniper rifle (maps only: bolt action, 250 m, head hits frag, scope on ADS)
 *  - keys 1–5, Q = last weapon, gamepad D-pad left/right, touch: the HUD icons
 *  - fall damage (src/weapon/fall.ts) through the same health as weapon damage
 *  - first person: hands and sleeves on the viewmodel
 *  - pickups on the map, health (src/weapon/health.ts), the bottom HUD
 */

const UP = new THREE.Vector3(0, 1, 0)
/**
 * First person: the other weapons sit this far forward and up on the viewmodel
 * (rifle frame, metres), so the hand on the grip is in view (the railgun keeps its place)
 */
const VM_SHIFT = new THREE.Vector3(-0.2, 0.05, 0)
/** Short weapons sit further out (and a little higher) on the viewmodel, so they are in view */
const VM_SHIFTS: Partial<Record<WeaponId, THREE.Vector3>> = {
  pi: new THREE.Vector3(-0.34, 0.08, 0),
  kn: new THREE.Vector3(-0.3, 0.07, 0),
  fi: new THREE.Vector3(-0.3, 0.07, 0),
}
const vmShift = (w: WeaponId) => VM_SHIFTS[w] ?? VM_SHIFT
/** Third person: how far a short weapon is held out, and where the left hand goes (rifle frame X) */
const HOLD: Partial<Record<WeaponId, { forward: number; fore: number }>> = {
  pi: { forward: 0.3, fore: 0.2 },
  kn: { forward: 0.22, fore: 0.32 },
  fi: { forward: 0.18, fore: 0.3 },
}
/** Knife and fists: the stab / punch length (s) */
const STAB_TIME = 0.28
const ZERO2 = new THREE.Vector2()
const SWITCH_TIME = 0.32
const LOW: Record<WeaponId, number> = { rail: 3, mg: 8, rl: 1, gr: 1, sn: 1, pi: 3, kn: -1, fi: -1 }
/** Strength of a hit on loose things (m/s on 1 kg) */
const KNOCK: Record<WeaponId, number> = { rail: 9, mg: 2.2, rl: 10, gr: 6, sn: 12, pi: 3, kn: 4, fi: 3 }
/** Sniper: when in the bolt cycle (fraction of the cooldown) the bolt is worked */
const BOLT_FROM = 0.18
const BOLT_TO = 0.82
/** Breakables: health per kind (the railgun breaks anything at once) */
const TARGET_HP: Record<string, number> = { crate: 30, bottle: 1, board: 20 }

const _o = new THREE.Vector3()
const _d = new THREE.Vector3()
const _m = new THREE.Vector3()
const _e = new THREE.Vector3()
const _n = new THREE.Vector3()
const _v = new THREE.Vector3()
const _c = new THREE.Vector3()
const _p = new THREE.Vector3()
const _muzzle: Record<WeaponId, THREE.Vector3> = {
  rail: new THREE.Vector3(...WEAPONS.rail.muzzle),
  mg: new THREE.Vector3(...WEAPONS.mg.muzzle),
  rl: new THREE.Vector3(...WEAPONS.rl.muzzle),
  gr: new THREE.Vector3(...WEAPONS.gr.muzzle),
  sn: new THREE.Vector3(...WEAPONS.sn.muzzle),
  pi: new THREE.Vector3(...WEAPONS.pi.muzzle),
  kn: new THREE.Vector3(...WEAPONS.kn.muzzle),
  fi: new THREE.Vector3(...WEAPONS.fi.muzzle),
}

const LOADOUT_KEY = 'gubbe-loadout'
function initialLoadoutAll() {
  const q = new URLSearchParams(location.search).get('loadout')
  if (q !== null) return q === 'all'
  try { return localStorage.getItem(LOADOUT_KEY) === 'all' } catch { return false }
}

export interface ArsenalDeps {
  weapon: Weapon
  character: Character
  interactions: InteractionManager
  player: { position: THREE.Vector3; velocity: THREE.Vector3; facingYaw: number; isProne: boolean; isGrounded: boolean }
  /** Put the rifle in his hands as G would (false: busy, nothing to hold) */
  equip: () => Promise<boolean>
  say: (msg: string) => void
  /** Damage knocks him off the mount / interrupts the cast */
  onHurt: () => void
  /** Riding or seated (a horse, a vehicle, a chair): landings do not hurt him (fall damage) */
  carried?: () => boolean
}

export interface HudState { label: string; count: string; hint: string; low: boolean; reload: number }

export class Arsenal {
  /** pistol, knife and fists: always (WeaponDef.always) */
  readonly owned = new Set<WeaponId>(ORDER.filter((id) => WEAPONS[id].always))
  current: WeaponId = 'rail'
  last: WeaponId = 'rail'
  readonly mag: Record<WeaponId, number> = { rail: 0, mg: WEAPONS.mg.mag, rl: WEAPONS.rl.mag, gr: 0, sn: WEAPONS.sn.mag, pi: WEAPONS.pi.mag, kn: 0, fi: 0 }
  readonly reserve: Record<WeaponId, number> = { rail: Infinity, mg: 0, rl: 0, gr: 0, sn: 0, pi: Infinity, kn: 0, fi: 0 }
  /** The sniper's scope and its round (made the first time he has a sniper rifle) */
  scope: Scope | null = null
  private snFx: SniperFx | null = null
  /** Fall damage (src/weapon/fall.ts) */
  readonly fall = new FallTracker()
  /** test hook: the last sniper round (distance, head hit, damage) */
  readonly lastSniper = { dist: 0, head: false, damage: 0, hit: '' }
  readonly physics = new Physics()
  readonly health: Health
  readonly fx = new WeaponFx(scene)
  readonly projectiles: Projectiles
  readonly hands = new FpsHands()
  readonly pickups = new Pickups(scene)
  readonly hud: QuakeHud
  /** multiplayer spectator: no pickups, no HUD */
  spectator = false
  /** A loaded map's spawn points (src/maps); null: back up at the playground's middle */
  spawnHook: (() => { p: THREE.Vector3; yaw: number } | null) | null = null
  private d: ArsenalDeps
  private reloadT = -1
  private cooldown = 0
  private bloom = 0
  private switchT = 1
  private throwT = 0
  private held = false
  private shakeAmt = 0
  private list: THREE.Object3D[] = []
  private bodiesList: THREE.Object3D[] = []
  private ray = new THREE.Raycaster()
  private targetHp = new Map<Target, number>()
  private tpModels = new Map<WeaponId, THREE.Object3D>()
  private vmModels = new Map<WeaponId, THREE.Object3D>()
  private tpOriginals: THREE.Object3D[] = []
  private vmOriginals: THREE.Object3D[] = []
  private shownModel: WeaponId | '' = ''
  private rifle: Interactable | null = null
  /** the rifle taken into his hands for another weapon before he had the railgun */
  private borrowed: { pos: THREE.Vector3; quat: THREE.Quaternion; standIn: THREE.Object3D } | null = null
  private equipping = false
  private crosshair: HTMLElement | null = null
  private crossW = ''
  private crossS = ''
  private hudOut: HudState = { label: '', count: '', hint: '', low: false, reload: 0 }
  private slots: Record<WeaponId, SlotState> = {
    rail: { owned: false, ammo: null, low: false }, mg: { owned: false, ammo: null, low: false },
    rl: { owned: false, ammo: null, low: false }, gr: { owned: false, ammo: null, low: false },
    sn: { owned: false, ammo: null, low: false }, pi: { owned: false, ammo: null, low: false },
    kn: { owned: false, ammo: null, low: false }, fi: { owned: false, ammo: null, low: false },
  }
  /** knife / fists: 0..1 through a stab or punch (0: not at it) */
  private stabT = 0
  private blades: THREE.Object3D[] = []
  /** the pistol's light zoom is written to the aim hook */
  private pistolZoom = false
  private bolts: THREE.Object3D[] = []
  /** magazines on both models ('<id>-mag'): out and back in through a reload */
  private mags: Array<{ id: WeaponId; obj: THREE.Object3D; y: number }> = []
  private reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
  /** test hook: count of shots per weapon */
  readonly fired: Record<WeaponId, number> = { rail: 0, mg: 0, rl: 0, gr: 0, sn: 0, pi: 0, kn: 0, fi: 0 }
  /** test hook: the last knife stab (what it hit, from behind, damage) */
  readonly lastStab = { hit: '', back: false, damage: 0 }

  constructor(deps: ArsenalDeps) {
    this.d = deps
    this.health = new Health({
      player: deps.player,
      spawn: () => this.spawnHook?.() ?? ({ p: new THREE.Vector3(0, 0, 0), yaw: 0 }),
    })
    this.hud = new QuakeHud((w) => this.select(w))
    this.projectiles = new Projectiles(scene, this.fx, {
      hitList: () => this.d.weapon.collectHitList(this.list),
      bodies: () => this.collectBodies(),
      explode: (p, at) => this.ownExplosion(p, at),
    })
    this.health.on((e) => {
      if (e.t === 'damage' && e.amount > 0) { this.hud.hurt(e.amount); this.d.onHurt() }
      if (e.t === 'death') {
        this.hud.message(e.from === 'yourself' ? 'You blew yourself up' : e.from === 'fall' ? 'You fell to your death' : `Fragged by ${e.from}`, 1900)
        this.d.weapon.disabled = true
        this.scope?.drop()
      }
      if (e.t === 'respawn') { this.d.weapon.disabled = false; this.applyLoadout() }
    })
    this.listen()
  }

  /** After the rifle has loaded and the weapon has its viewmodel (src/main.ts) */
  init(rifle: Interactable) {
    this.rifle = rifle
    this.applyLoadout()
    const { world, view, viewGroup, scale } = this.d.weapon.models
    if (world) {
      this.tpOriginals = [...world.children]
      world.add(this.holder(this.tpModels, scale, true))
    }
    if (view) {
      this.vmOriginals = [...view.children]
      view.add(this.holder(this.vmModels, scale, false))
      for (const [id, m] of this.vmModels) m.position.copy(vmShift(id))
    }
    viewGroup.add(this.hands.group)
    this.hands.group.visible = true
  }

  private holder(into: Map<WeaponId, THREE.Object3D>, scale: number, shadows: boolean) {
    const h = new THREE.Group()
    h.name = 'w2-holder'
    h.scale.setScalar(1 / scale)
    for (const id of ORDER) {
      const m = buildWeaponModel(id)
      if (!m) continue
      m.visible = false
      m.traverse((o) => { o.castShadow = shadows; o.receiveShadow = shadows })
      const bolt = m.getObjectByName('sn-bolt')
      if (bolt) this.bolts.push(bolt)
      const blade = m.getObjectByName('kn-blade')
      if (blade) this.blades.push(blade)
      const mag = m.getObjectByName(`${id}-mag`)
      if (mag) this.mags.push({ id, obj: mag, y: mag.position.y })
      h.add(m)
      into.set(id, m)
    }
    return h
  }

  // ---------- input ----------
  private listen() {
    document.addEventListener('keydown', (e) => {
      if (isChatActive() || e.repeat) return
      const n = e.code.startsWith('Digit') ? Number(e.code.slice(5)) : -1 // the fists are on 0
      const w = ORDER.find((id) => WEAPONS[id].slot === n)
      if (w) this.select(w)
      else if (e.code === 'KeyQ') this.select(this.last)
    })
    const canvas = document.getElementById('canvas')
    canvas?.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      this.held = this.d.weapon.holding && !isChatActive() && !(isFpsMode() && document.pointerLockElement !== canvas)
    })
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.held = false })
    window.addEventListener('blur', () => { this.held = false })
    // touch FIRE: hold to keep firing the machinegun
    const fire = document.getElementById('btn-fire')
    fire?.addEventListener('touchstart', () => { this.held = true })
    fire?.addEventListener('touchend', () => { this.held = false })
    fire?.addEventListener('touchcancel', () => { this.held = false })
  }

  /** Gamepad D-pad: next / previous weapon you have */
  cycle(step: 1 | -1) {
    const have = ORDER.filter((id) => this.owned.has(id))
    if (!have.length) return
    const i = have.indexOf(this.current)
    this.select(have[(i + step + have.length) % have.length])
  }

  /** Switch to a weapon (draws the rifle first if his hands are empty) */
  select(id: WeaponId) {
    if (this.d.weapon.disabled) return
    if (!this.owned.has(id)) {
      if (id !== 'rail') this.d.say(`* No ${WEAPONS[id].name.toLowerCase()} yet – find one on the map`)
      return
    }
    if (!this.d.weapon.holding) { void this.draw(id); return }
    if (id === this.current) return
    this.last = this.current
    this.current = id
    this.switchT = 0
    this.reloadT = -1
    this.cooldown = Math.max(this.cooldown, SWITCH_TIME * 0.6)
  }

  /** Empty hands: take the rifle as the thing to hold (it stays put if you never had the railgun) */
  private async draw(id: WeaponId) {
    const rifle = this.rifle
    if (this.equipping || !rifle?.model || this.d.interactions.activeItem) return
    this.equipping = true
    const wasOwned = this.owned.has('rail')
    let standIn: THREE.Object3D | null = null
    const pos = rifle.model.position.clone()
    const quat = rifle.model.quaternion.clone()
    if (!wasOwned) {
      // a look-alike stays where the rifle lies: walk over it for the railgun
      const ud = rifle.model.userData
      rifle.model.userData = {}
      standIn = rifle.model.clone(true)
      rifle.model.userData = ud
      standIn.getObjectByName('w2-holder')?.removeFromParent()
      scene.add(standIn)
    }
    // the chosen weapon at once: equip() waits for the hold clip, and until then the
    // carrier would show (and fire) the railgun he may not even have
    const prev = { last: this.last, current: this.current }
    this.last = this.current
    this.current = id
    this.switchT = 0
    const ok = await this.d.equip()
    this.equipping = false
    if (!ok) {
      standIn?.removeFromParent()
      this.last = prev.last
      this.current = prev.current
      return
    }
    if (standIn) this.borrowed = { pos, quat, standIn }
  }

  // ---------- firing ----------
  /** Weapon.shoot() hands over here for slots 2–4. Returns true if it went off. */
  fire(): boolean {
    const w = this.current
    const def = WEAPONS[w]
    if (this.switchT < 0.6 || this.cooldown > 0 || this.reloadT >= 0) return false
    if (w === 'gr') {
      if (this.reserve.gr <= 0) { this.d.say('* Out of grenades'); return false }
      this.reserve.gr--
    } else if (w === 'kn' || w === 'fi') {
      // the knife and the fists: no rounds
    } else {
      if (this.mag[w] <= 0) { this.reload(); return false }
      this.mag[w]--
    }
    // carry the leftover time so the fire rate holds at low frame rates
    // held machinegun: carry the leftover time so the rate holds at low frame rates (not after a pause)
    const carry = def.auto && this.cooldown < 0 && this.cooldown > -def.cooldown ? this.cooldown : 0
    this.cooldown = carry + def.cooldown
    this.fired[w]++
    this.d.weapon.beginShot()
    if (w === 'mg') this.fireBullet()
    else if (w === 'rl') this.fireRocket()
    else if (w === 'sn') this.fireSniper()
    else if (w === 'pi') this.firePistol()
    else if (w === 'kn' || w === 'fi') this.stab(w)
    else this.throwGrenade()
    if (w !== 'gr' && w !== 'kn' && w !== 'fi' && this.mag[w] === 0) this.reload()
    return true
  }

  reload() {
    const w = this.current
    if (w === 'rail' || w === 'gr' || w === 'kn' || w === 'fi' || !this.d.weapon.holding || this.reloadT >= 0) return
    if (this.mag[w] >= WEAPONS[w].mag || this.reserve[w] <= 0) return
    this.reloadT = 0
  }

  private muzzle(w: WeaponId, out: THREE.Vector3) {
    _o.copy(_muzzle[w])
    if (w !== 'rail' && this.d.weapon.isFirstPerson) _o.add(vmShift(w))
    return this.d.weapon.pointOnWeapon(_o, out)
  }

  /** The world point under the crosshair (and the ray to it) */
  private aimRay(spread = 0, far = 120) {
    camera.updateMatrixWorld()
    this.ray.setFromCamera(ZERO2, camera)
    if (spread > 0) {
      // a random direction inside the cone
      const r = Math.sqrt(Math.random()) * Math.tan(spread)
      const a = Math.random() * Math.PI * 2
      _v.set(Math.cos(a) * r, Math.sin(a) * r, 0).applyQuaternion(camera.quaternion)
      this.ray.ray.direction.add(_v).normalize()
    }
    this.ray.far = far
    const hits = this.ray.intersectObjects(this.d.weapon.collectHitList(this.list), true)
    return hits[0] ?? null
  }

  private currentSpread() {
    const [lo, hi] = WEAPONS.mg.spread!
    const v = this.d.player.velocity
    const move = Math.min(1, Math.hypot(v.x, v.z) / 9)
    const k = Math.min(1, this.bloom + move * 0.6)
    return (lo + (hi - lo) * k) * (isAiming() ? 0.45 : 1)
  }

  private fireBullet() {
    const fp = this.d.weapon.isFirstPerson
    const hit = this.aimRay(this.currentSpread())
    const dir = this.ray.ray.direction
    const m = this.muzzle('mg', _m)
    if (hit) _e.copy(hit.point)
    else _e.copy(this.ray.ray.origin).addScaledVector(dir, 120)
    this.fx.tracer(m, _e)
    this.fx.muzzle(m, fp ? 0.07 : 0.32, fp ? 1.5 : 8)
    this.bloom = Math.min(1, this.bloom + 0.18)
    this.shake(0.22)
    this.d.weapon.recoil(0.5)
    if (hit) this.resolveHit(hit, dir, WEAPONS.mg.damage, KNOCK.mg, 'mg')
    this.d.weapon.shotHook?.bullet?.('mg', m, _e, hit?.object ?? null, WEAPONS.mg.damage)
  }

  /** Weapons he picked up or was given (not the pistol and knife he always has) */
  picked() {
    let n = 0
    for (const id of this.owned) if (!WEAPONS[id].always) n++
    return n
  }

  /** Pistol: one round per click, 60 m, tighter when aiming */
  private firePistol() {
    const { weapon } = this.d
    const fp = weapon.isFirstPerson
    const [lo, hi] = WEAPONS.pi.spread!
    const v = this.d.player.velocity
    const move = Math.min(1, Math.hypot(v.x, v.z) / 9)
    const spread = (lo + (hi - lo) * Math.min(1, this.bloom + move * 0.5)) * (isAiming() ? 0.4 : 1)
    const range = WEAPONS.pi.range!
    const hit = this.aimRay(spread, range)
    const dir = this.ray.ray.direction
    const m = this.muzzle('pi', _m)
    if (hit) _e.copy(hit.point)
    else _e.copy(this.ray.ray.origin).addScaledVector(dir, range)
    this.fx.tracer(m, _e)
    this.fx.muzzle(m, fp ? 0.05 : 0.25, fp ? 1.2 : 6)
    this.bloom = Math.min(1, this.bloom + 0.35)
    this.shake(0.18)
    weapon.recoil(0.7)
    if (hit) this.resolveHit(hit, dir, WEAPONS.pi.damage, KNOCK.pi, 'pi')
    weapon.shotHook?.bullet?.('pi', m, _e, hit?.object ?? null, WEAPONS.pi.damage)
  }

  /**
   * Knife: a stab from the chest along the view, ~2 m. Someone close in front of him who
   * the ray just misses still counts (a melee cone). From behind (he faces away) it is a
   * frag (KNIFE_BACK), else WEAPONS.kn.damage. Fists: the same, shorter and softer, a punch
   * is never a backstab.
   */
  private stab(w: 'kn' | 'fi' = 'kn') {
    const { weapon, player } = this.d
    this.stabT = 0.001
    const range = WEAPONS[w].range!
    camera.updateMatrixWorld()
    camera.getWorldDirection(_d)
    _o.copy(player.position)
    _o.y += player.isProne ? 0.35 : 1.25
    this.ray.set(_o, _d)
    this.ray.far = range
    const list = weapon.collectHitList(this.list)
    let hit: THREE.Intersection | null = this.ray.intersectObjects(list, true)[0] ?? null
    // the cone: the nearest other player within reach and ~40° of where he looks
    if (!hit || !weapon.shotHook?.claims(hit.object)) {
      const bodies = this.collectBodies()
      let best = range + 0.5
      _v.copy(_d).setY(0).normalize()
      for (const b of bodies) {
        b.getWorldPosition(_p)
        _c.subVectors(_p, _o).setY(0)
        const dist = _c.length()
        if (dist > best || Math.abs(_p.y - _o.y) > 1.4) continue
        if (dist > 0.05 && _c.normalize().dot(_v) < 0.75) continue
        if (hit && hit.distance < dist) continue
        best = dist
        hit = { object: b, point: _p.clone(), distance: dist } as THREE.Intersection
      }
    }
    if (!hit) { this.lastStab.hit = ''; this.lastStab.back = false; this.lastStab.damage = 0; this.shake(0.08); return }
    // from behind: the one he stabs faces (almost) the same way as the stab
    let back = false
    const yaw = weapon.shotHook?.yawOf?.(hit.object)
    if (w === 'kn' && yaw !== undefined && yaw !== null) {
      _c.subVectors(hit.point, _o).setY(0).normalize()
      back = Math.sin(yaw) * _c.x + Math.cos(yaw) * _c.z > 0.35
    }
    const damage = back ? KNIFE_BACK : WEAPONS[w].damage
    _d.subVectors(hit.point, _o).normalize()
    // a blade or a fist leaves sparks, not a scorch mark
    this.resolveHit(hit, _d, damage, KNOCK[w], w, back, false)
    this.lastStab.hit = weapon.shotHook?.claims(hit.object) ? 'player' : weapon.targets.targetOf(hit.object) ? 'target' : 'world'
    this.lastStab.back = back
    this.lastStab.damage = damage
    if (back) this.hud.message('Backstab', 900)
    this.shake(0.25)
    weapon.shotHook?.bullet?.(w, _o, hit.point, hit.object, damage, back)
  }

  /** Sniper: dead on when scoped and still, wide from the hip, worse on the move */
  sniperSpread() {
    const [lo, hi] = WEAPONS.sn.spread!
    const v = this.d.player.velocity
    const move = Math.min(1, Math.hypot(v.x, v.z) / 6)
    const scoped = this.scope?.on ? 1 : 0
    return scoped ? lo + move * 0.018 : hi + move * 0.03
  }

  /**
   * One sniper round: hitscan to 250 m from the crosshair, the slug and trail drawn from
   * the muzzle, a big flash, a kick that lifts the aim. A hit above HEAD_FROM on someone
   * is a head hit (SNIPER_HEAD: a frag).
   */
  private fireSniper() {
    const { weapon } = this.d
    const fp = weapon.isFirstPerson
    this.snFx ??= new SniperFx(scene)
    const hit = this.aimRay(this.sniperSpread(), SNIPER_RANGE)
    const dir = this.ray.ray.direction
    const scoped = !!this.scope?.on
    const m = this.muzzle('sn', _m)
    // scoped in first person the (hidden) viewmodel is stretched out with the zoom, metres ahead:
    // the round leaves from just under the eye (the server checks the origin is near him)
    if (scoped && fp) m.copy(this.ray.ray.origin).addScaledVector(dir, 0.3).y -= 0.08
    if (hit) _e.copy(hit.point)
    else _e.copy(this.ray.ray.origin).addScaledVector(dir, SNIPER_RANGE)
    this.snFx.shot(m, _e)
    // in the scope the muzzle is out of view: no flash in the eye, a little light only
    this.fx.muzzle(m, fp ? (scoped ? 0.01 : 0.11) : 0.75, fp ? 2 : 22)
    this.fx.puff(m, _o.set(0, 0.25, 0), 0.25, 0.7)
    this.shake(0.75)
    weapon.recoil(1.3)
    // the muzzle climbs: first person pitch up is +, the third-person orbit's is −
    if (!this.reduceMotion || scoped) {
      const kick = scoped ? 0.012 : 0.03
      cam.pitch = fp ? Math.min(1.45, cam.pitch + kick) : Math.max(-Math.PI / 6, cam.pitch - kick)
    }
    let damage = WEAPONS.sn.damage
    let head = false
    let who = ''
    if (hit) {
      const remote = weapon.shotHook?.claims(hit.object) ?? false
      if (remote) {
        // hit capsules stand on the feet, CHARACTER_HEIGHT tall, centred half way up
        hit.object.getWorldPosition(_p)
        head = hit.point.y - (_p.y - CHARACTER_HEIGHT / 2) >= HEAD_FROM
        if (head) damage = SNIPER_HEAD
        who = 'player'
      } else if (weapon.targets.targetOf(hit.object)) who = 'target'
      this.resolveHit(hit, dir, damage, KNOCK.sn, 'sn', head)
    }
    this.lastSniper.dist = +_e.distanceTo(m).toFixed(1)
    this.lastSniper.head = head
    this.lastSniper.damage = hit ? damage : 0
    this.lastSniper.hit = who
    if (head) this.hud.message('Headshot', 900)
    weapon.shotHook?.bullet?.('sn', m, _e, hit?.object ?? null, damage, head)
  }

  /** What one bullet does where it lands (by material) */
  private resolveHit(hit: THREE.Intersection, dir: THREE.Vector3, damage: number, knock: number, w: WeaponId = 'mg', head = false, scorch = true) {
    const { weapon } = this.d
    if (hit.face) _n.copy(hit.face.normal).transformDirection(hit.object.matrixWorld)
    else _n.copy(dir).negate()
    const target = weapon.targets.targetOf(hit.object)
    const dmg = damageables.of(hit.object)
    emitHit({ object: hit.object, target: dmg, damage, weapon: w, point: hit.point, dir, head, splash: false,
      kind: dmg ? 'damageable' : target ? 'target' : weapon.shotHook?.claims(hit.object) ? 'player' : 'world' })
    if (dmg) {
      weapon.effects.impact(hit.point, _n, null)
      weapon.hitMark = 0.18
      return
    }
    if (target) {
      weapon.effects.impact(hit.point, _n, null)
      this.damageTarget(target, damage, hit.point, dir)
      weapon.hitMark = 0.18
      return
    }
    if (weapon.shotHook?.claims(hit.object)) {
      weapon.effects.impact(hit.point, _n, null)
      weapon.hitMark = 0.18
      return
    }
    const r = this.physics.hit(hit.object, dir, knock)
    if (r === 'react' || !scorch) weapon.effects.impact(hit.point, _n, null)
    else weapon.effects.impact(hit.point, _n, hit.object)
  }

  private damageTarget(t: Target, damage: number, point: THREE.Vector3, dir: THREE.Vector3) {
    if (t.broken) return
    const hp = (this.targetHp.get(t) ?? TARGET_HP[t.kind] ?? 1) - damage
    if (hp > 0) { this.targetHp.set(t, hp); return }
    this.targetHp.delete(t)
    this.d.weapon.targets.shatter(t, point, dir)
  }

  private fireRocket() {
    const fp = this.d.weapon.isFirstPerson
    const hit = this.aimRay()
    const m = this.muzzle('rl', _m)
    if (hit) _e.copy(hit.point)
    else _e.copy(this.ray.ray.origin).addScaledVector(this.ray.ray.direction, 120)
    // from the muzzle to the exact point under the crosshair (no parallax)
    _d.subVectors(_e, m)
    if (_d.lengthSq() < 0.25) _d.copy(this.ray.ray.direction)
    _v.copy(_d.normalize()).multiplyScalar(ROCKET_SPEED)
    this.projectiles.launch('rl', m, _v)
    this.fx.muzzle(m, fp ? 0.12 : 0.6, fp ? 3 : 18)
    this.fx.puff(m, _o.set(0, 0.4, 0), 0.35, 0.8)
    this.shake(0.55)
    this.d.weapon.recoil(1)
    this.d.weapon.shotHook?.launched?.('rl', m, _v)
  }

  /** Throw velocity: along the view, a little lift, plus his own speed */
  private throwVelocity(out: THREE.Vector3) {
    camera.getWorldDirection(out)
    out.multiplyScalar(GRENADE_SPEED)
    out.y += GRENADE_LIFT
    out.x += this.d.player.velocity.x * 0.6
    out.z += this.d.player.velocity.z * 0.6
    return out
  }

  private throwGrenade() {
    const m = this.muzzle('gr', _m)
    this.throwVelocity(_v)
    this.projectiles.launch('gr', m, _v)
    this.throwT = 0.001
    this.shake(0.15)
    this.d.weapon.shotHook?.launched?.('gr', m, _v)
  }

  // ---------- explosions ----------
  private ownExplosion(p: Proj, at: THREE.Vector3) {
    _c.copy(at)
    this.explode(p.kind, _c, true)
    this.d.weapon.shotHook?.exploded?.(p.kind, _c)
  }

  /**
   * Splash at `at`: loose things fly, targets break, the local player is pushed
   * (rocket jumps) and, for his own, takes a little damage (offline; online the
   * server decides).
   */
  explode(w: WeaponId, at: THREE.Vector3, own: boolean) {
    const s = WEAPONS[w].splash
    if (!s) return
    const { weapon, player } = this.d
    this.fx.explosion(at, s.radius)
    weapon.effects.impact(at, UP, null)
    this.physics.splash(at, s.radius, s.knock)
    vehicleHits.splash(at, s.radius, s.damage)
    for (const t of weapon.targets.list) {
      if (t.broken) continue
      t.root.getWorldPosition(_p)
      const dist = _p.distanceTo(at)
      if (dist > s.radius + 0.3) continue
      this.damageTarget(t, s.damage * (1 - dist / (s.radius + 0.3)) + 30, _p, _d.subVectors(_p, at).normalize())
    }
    // damageables (vehicles…) in reach, own blasts only (others' are theirs to report)
    if (own) {
      for (const dm of damageables.list) {
        if (!(dm.alive?.() ?? true)) continue
        dm.root.getWorldPosition(_p)
        const dist = _p.distanceTo(at)
        if (dist > s.radius + 0.5) continue
        emitHit({ object: dm.root, target: dm, damage: Math.round(s.damage * (1 - dist / (s.radius + 0.5))), weapon: w, point: _p.clone(),
          dir: _d.subVectors(_p, at).normalize().clone(), head: false, splash: true, kind: 'damageable' })
      }
    }
    // the local player: pushed away from the blast (up more than sideways)
    _p.copy(player.position).y += 0.9
    const dist = _p.distanceTo(at)
    if (dist < s.radius && !this.health.dead && !this.spectator) {
      const k = 1 - dist / s.radius
      _d.subVectors(_p, at)
      if (_d.lengthSq() < 1e-4) _d.set(0, 1, 0)
      _d.normalize()
      _d.y = Math.max(_d.y, 0) + 0.45
      _d.normalize()
      player.velocity.addScaledVector(_d, s.knock * k)
      if (player.velocity.y > 0) player.isGrounded = false
      if (own) this.health.damage(Math.round(s.damage * k * SELF_DAMAGE), 'yourself')
    }
    this.shake(Math.max(0, 1 - dist / (s.radius * 4)))
  }

  // ---------- multiplayer: what others do ----------
  /** Someone's sniper round: the slug, the trail, a flash at their muzzle */
  remoteSniper(o: THREE.Vector3, e: THREE.Vector3) {
    this.snFx ??= new SniperFx(scene)
    this.snFx.shot(o, e)
    this.fx.muzzle(o, 0.6, 14)
    this.d.weapon.effects.impact(e, _d.subVectors(o, e).normalize(), null)
  }

  /** Someone's machinegun bullet */
  remoteBullet(o: THREE.Vector3, e: THREE.Vector3) {
    this.fx.tracer(o, e)
    this.fx.muzzle(o, 0.3, 6)
    this.d.weapon.effects.impact(e, _d.subVectors(o, e).normalize(), null)
  }

  remoteProjectile(owner: string, w: 'rl' | 'gr', o: THREE.Vector3, v: THREE.Vector3) {
    this.projectiles.launch(w, o, v, true, owner)
  }

  remoteExplosion(owner: string, w: 'rl' | 'gr', at: THREE.Vector3) {
    this.projectiles.removeGhost(owner, w, at)
    this.explode(w, at, false)
  }

  private collectBodies() {
    const l = this.bodiesList
    l.length = 0
    this.d.weapon.shotHook?.collect(l)
    return l
  }

  /** Offline "Respawn": every weapon he has gets a full magazine and full reserve */
  refillAmmo() {
    for (const id of this.owned) {
      this.mag[id] = WEAPONS[id].mag
      if (Number.isFinite(WEAPONS[id].max)) this.reserve[id] = WEAPONS[id].max
    }
    this.reloadT = -1
  }

  /**
   * Test mode "Spawn with all weapons" (Esc menu, ?loadout=all; saved): every weapon and
   * full ammo now and at every respawn. Offline only: online the server owns the loadout.
   */
  loadoutAll = initialLoadoutAll()
  setLoadoutAll(on: boolean) {
    this.loadoutAll = on
    try { localStorage.setItem(LOADOUT_KEY, on ? 'all' : '') } catch { /* storage blocked */ }
    this.applyLoadout()
  }
  applyLoadout() {
    if (!this.loadoutAll || this.health.server) return
    for (const id of ORDER) this.owned.add(id)
    this.scope ??= new Scope()
    this.refillAmmo()
    this.d.weapon.ammo = this.d.weapon.mag
  }

  /** Multiplayer respawn (Quake: back to the railgun) */
  resetLoadout() {
    this.owned.clear()
    this.owned.add('rail')
    for (const id of ORDER) if (WEAPONS[id].always) this.owned.add(id)
    this.mag.pi = WEAPONS.pi.mag
    this.current = 'rail'
    this.last = 'rail'
    this.mag.mg = WEAPONS.mg.mag
    this.mag.rl = WEAPONS.rl.mag
    this.mag.sn = WEAPONS.sn.mag
    this.reserve.mg = this.reserve.rl = this.reserve.gr = this.reserve.sn = 0
    this.reloadT = -1
    this.scope?.drop()
  }

  shake(amount: number) {
    this.shakeAmt = Math.min(1, Math.max(this.shakeAmt, amount))
  }

  // ---------- per frame (from Weapon.update) ----------
  update(dt: number) {
    const { weapon, player } = this.d
    const holding = weapon.holding
    this.health.update(dt)

    // the rifle picked up for real: that is the railgun
    if (holding && !this.owned.has('rail') && !this.borrowed && !this.equipping) {
      this.owned.add('rail')
      this.last = this.current
      this.current = 'rail'
    }
    // dropped the borrowed rifle: it goes back where it lay
    if (!holding && this.borrowed && !this.equipping) {
      const r = this.rifle?.model
      if (r && !this.rifle!.isActive) {
        r.position.copy(this.borrowed.pos)
        r.quaternion.copy(this.borrowed.quat)
        refreshCollidableFor(r)
      }
      this.borrowed.standIn.removeFromParent()
      this.borrowed = null
    }
    // walked over the look-alike: now he has the railgun
    if (this.borrowed && holding) {
      const sp = this.borrowed.pos
      if (Math.hypot(player.position.x - sp.x, player.position.z - sp.z) < 1.1) {
        this.borrowed.standIn.removeFromParent()
        this.borrowed = null
        this.owned.add('rail')
        this.d.say('* Railgun (1)')
      }
    }

    // models: the one in hand (the railgun's own when not held, so a dropped rifle looks like itself)
    this.showModel(holding ? this.current : 'rail')

    this.cooldown = Math.max(-0.2, this.cooldown - dt)
    this.switchT = Math.min(1, this.switchT + dt / SWITCH_TIME)
    if (this.throwT > 0) { this.throwT += dt / 0.35; if (this.throwT >= 1) this.throwT = 0 }
    const w = this.current
    // sprinting puts the reload off, as a switch does (R or the next shot starts it again)
    const sprinting = (this.d.player as { isSprinting?: boolean }).isSprinting === true
    if (this.reloadT >= 0) {
      if (!holding || sprinting || w === 'rail' || w === 'gr' || w === 'kn' || w === 'fi') this.reloadT = -1
      else {
        this.reloadT += dt
        if (this.reloadT >= WEAPONS[w].reload) {
          const need = WEAPONS[w].mag - this.mag[w]
          const take = Math.min(need, this.reserve[w])
          this.mag[w] += take
          this.reserve[w] -= take
          this.reloadT = -1
        }
      }
    }
    // hold to fire (machinegun): mouse, touch FIRE, RB / RT
    const pad = !!(keys['GamepadFire'] || keys['GamepadFireTrigger'])
    if (holding && w !== 'rail' && WEAPONS[w].auto && (this.held || pad)) {
      for (let i = 0; i < 3 && this.cooldown <= 0; i++) if (!weapon.shoot()) break
    }
    if (!holding) this.held = false
    this.bloom = Math.max(0, this.bloom - dt * (this.held ? 0.6 : 2.2))

    // sniper: the bolt is worked between shots (turned up, drawn back, home again)
    const bolt = this.boltProgress()
    if (this.bolts.length) {
      const k = Math.sin(bolt * Math.PI)
      for (const b of this.bolts) { b.rotation.x = -1.1 * Math.min(1, k * 2); b.position.x = 0.12 + 0.09 * Math.max(0, k * 2 - 1) }
    }
    // first person: hands follow the viewmodel
    // knife: the stab, on both models (forward and back, a little twist)
    if (this.stabT > 0) { this.stabT += dt / STAB_TIME; if (this.stabT >= 1) this.stabT = 0 }
    if (this.blades.length) {
      const k = this.stabT > 0 ? Math.sin(this.stabT * Math.PI) : 0
      for (const b of this.blades) { b.position.x = 0.24 - 0.32 * k; b.position.y = -0.08 + 0.05 * k; b.rotation.x = 0.5 * k }
    }
    // reload: the magazine drops out, is gone a moment (the new one), and goes back in;
    // third person: the weapon comes down and rolls to the left hand (src/weapon/index.ts)
    const rp = holding ? this.reloadProgress() : 0
    const out = rp <= 0 ? 0 : rp < 0.3 ? rp / 0.3 : rp < 0.7 ? 1 : (1 - rp) / 0.3
    for (const m of this.mags) {
      const mine = m.id === w && rp > 0
      m.obj.position.y = m.y - (mine ? 0.16 * out : 0)
      m.obj.visible = !(mine && rp > 0.42 && rp < 0.58)
    }
    weapon.reloadPose = rp > 0 ? Math.sin(rp * Math.PI) : 0
    // third person: short weapons held out in front; a stab or a punch thrusts the arm out
    const hold = holding ? HOLD[w] : undefined
    const thrust = this.stabT > 0 && (w === 'kn' || w === 'fi') ? Math.sin(this.stabT * Math.PI) * 0.35 : 0
    weapon.holdForward = (hold?.forward ?? 0) + thrust
    weapon.foreAt = hold?.fore ?? null
    if (holding) this.hands.update(dt, w, this.reloadProgress(), this.throwT, w === 'rail' ? null : vmShift(w), bolt, w === 'kn' || w === 'fi' ? this.stabT : 0)

    // grenade: the throw arc
    const arc = holding && w === 'gr' && !weapon.holstered && this.reserve.gr > 0 && !weapon.disabled
    if (arc) {
      this.muzzle('gr', _m)
      this.fx.showArc(true, _m, this.throwVelocity(_v), GRENADE_GRAVITY)
    } else if (this.fx.arc.visible) this.fx.showArc(false)

    this.projectiles.update(dt)
    this.fx.update(dt)
    this.snFx?.update(dt)
    this.updatePistolZoom(holding)
    this.updateScope(dt, holding)
    this.updateFall(dt)
    this.physics.update(dt)
    this.pickups.update(dt, player.position, !this.health.dead && !this.spectator, (p) => this.take(p))

    // a little screen shake on fire and blasts (after the camera rig, before the render)
    if (this.shakeAmt > 0.001) {
      if (!this.reduceMotion) {
        const a = this.shakeAmt * this.shakeAmt * 0.012
        camera.rotateX((Math.random() - 0.5) * a)
        camera.rotateY((Math.random() - 0.5) * a)
      }
      this.shakeAmt = Math.max(0, this.shakeAmt - dt * 5)
    }

    this.updateHud(dt, holding)
  }

  /** 0..1 through the sniper's bolt cycle after a shot (0 when not working it) */
  private boltProgress() {
    if (this.current !== 'sn' || this.cooldown <= 0 || this.reloadT >= 0 || this.switchT < 1) return 0
    const k = 1 - this.cooldown / WEAPONS.sn.cooldown
    return k < BOLT_FROM || k > BOLT_TO ? 0 : (k - BOLT_FROM) / (BOLT_TO - BOLT_FROM)
  }

  /** Pistol: aiming zooms in only a little (WeaponDef.adsFov; third person a touch under its 60°) */
  private updatePistolZoom(holding: boolean) {
    const def = WEAPONS.pi
    if (holding && this.current === 'pi') {
      aimHook.fov = this.d.weapon.isFirstPerson ? def.adsFov! : Math.min(def.adsFov!, 48)
      this.pistolZoom = true
    } else if (this.pistolZoom && (this.current !== 'pi' || rig.ads <= 0.001 || !holding)) {
      if (!this.scope || this.scope.idle) aimHook.fov = null
      this.pistolZoom = false
    }
  }

  /** The scope: up while aiming with the sniper; hides the viewmodel while it is */
  private updateScope(dt: number, holding: boolean) {
    const sc = this.scope
    if (!sc) return
    const { weapon, player } = this.d
    const ready = holding && this.current === 'sn' && !weapon.holstered && !weapon.disabled && !this.health.dead && this.switchT >= 1
    if (!ready && sc.idle) return
    sc.update(dt, {
      ready, aiming: weapon.aiming, ads: rig.ads,
      speed: Math.hypot(player.velocity.x, player.velocity.z),
      crouching: (player as { isCrouching?: boolean }).isCrouching === true, prone: player.isProne,
    })
    if (sc.on) weapon.models.viewGroup.visible = false
  }

  /** Fall damage: a hard landing costs health the way a hit does (offline here; online the server's) */
  private updateFall(dt: number) {
    const { player } = this.d
    if (this.spectator || this.health.dead) { this.fall.reset(player.position); return }
    const p = player as typeof player & { gravity?: number }
    const exempt = !!this.d.carried?.()
    const h = this.fall.update(dt, { position: p.position, velocity: p.velocity, isGrounded: p.isGrounded, gravity: p.gravity ?? -20 }, exempt,
      (pos) => inMapWater(mapHooks.active?.water, pos))
    const dmg = fallDamage(h)
    if (dmg <= 0) return
    this.shake(Math.min(1, 0.45 + dmg / 120))
    this.d.weapon.recoil(0.8)
    this.health.damage(Math.min(dmg, 999), 'fall')
    if (this.health.server) this.d.weapon.shotHook?.fell?.(Math.min(dmg, 100))
  }

  /** 0..1 while reloading this weapon, else 0 */
  private reloadProgress() {
    if (this.current === 'rail') return this.d.weapon.railReload
    return this.reloadT >= 0 ? Math.min(1, this.reloadT / WEAPONS[this.current].reload) : 0
  }

  /** Viewmodel dip (src/weapon/index.ts): the reload's, plus lowering/raising on a switch */
  viewmodelDip(rail: number) {
    const own = this.current === 'rail' ? rail : this.reloadT >= 0 ? Math.sin(this.reloadProgress() * Math.PI) : 0
    const sw = this.switchT < 1 ? Math.sin(this.switchT * Math.PI) * 0.9 + (1 - this.switchT) * 0.3 : 0
    const th = this.throwT > 0 ? Math.sin(this.throwT * Math.PI) * 0.35 : 0
    return Math.min(1, own + sw + th)
  }

  private showModel(id: WeaponId) {
    if (id === this.shownModel) return
    this.shownModel = id
    const rail = id === 'rail'
    for (const o of this.tpOriginals) o.visible = rail
    for (const o of this.vmOriginals) o.visible = rail
    for (const [k, m] of this.tpModels) m.visible = k === id
    for (const [k, m] of this.vmModels) m.visible = k === id
  }

  private take(p: Pickup): boolean {
    if (p.kind === 'health') {
      if (!this.health.heal(p.amount)) return false
      this.d.say(`* +${p.amount} health`)
      return true
    }
    const w = p.weapon!
    const def = WEAPONS[w]
    if (p.kind === 'ammo') {
      if (this.reserve[w] >= def.max) return false
      this.reserve[w] = Math.min(def.max, this.reserve[w] + p.amount)
      this.d.say(`* +${p.amount} ${def.short} ammo`)
      return true
    }
    const isNew = !this.owned.has(w)
    if (!isNew && this.reserve[w] >= def.max) return false
    if (w === 'sn') this.scope ??= new Scope()
    this.owned.add(w)
    this.reserve[w] = Math.min(def.max, this.reserve[w] + p.amount)
    if (isNew && w !== 'gr') this.mag[w] = def.mag
    if (isNew && this.d.weapon.holding) {
      this.select(w)
      this.d.say(`* ${def.name} (${def.slot})`)
    } else this.d.say(isNew ? `* ${def.name} – press ${def.slot} to draw it` : `* +${p.amount} ${def.short} ammo`)
    return true
  }

  hudState(): HudState {
    const w = this.current
    const o = this.hudOut
    const def = WEAPONS[w]
    o.label = def.short
    if (w === 'gr') {
      o.count = String(this.reserve.gr)
      o.hint = 'Click to throw'
      o.low = this.reserve.gr <= LOW.gr
      o.reload = 0
    } else if (w === 'kn' || w === 'fi') {
      o.count = ''
      o.hint = w === 'kn' ? 'Click to stab' : 'Click to punch'
      o.low = false
      o.reload = 0
    } else {
      o.count = this.reloadT >= 0 ? '–' : String(this.mag[w])
      o.hint = `/ ${this.reserve[w] === Infinity ? '∞' : this.reserve[w]}`
      // sniper: the scope's zoom while it is up
      if (w === 'sn' && this.scope?.on) o.hint += ` · ×${this.scope.power}`
      o.low = this.mag[w] <= LOW[w]
      o.reload = this.reloadT >= 0 ? Math.min(1, this.reloadT / def.reload) : 0
    }
    return o
  }

  private updateHud(dt: number, holding: boolean) {
    const { weapon } = this.d
    // the pistol and the knife are always owned: they do not make the HUD show on their own
    const show = !this.spectator && (holding || this.picked() > 0 || this.health.hp < 100 || this.health.server || this.health.dead)
    this.hud.show(show)
    this.hud.update(dt)
    if (show) {
      for (const id of ORDER) {
        const s = this.slots[id]
        s.owned = this.owned.has(id)
        if (id === 'rail') { s.ammo = s.owned ? weapon.ammo : null; s.low = weapon.ammo <= LOW.rail }
        else if (id === 'gr') { s.ammo = s.owned ? this.reserve.gr : null; s.low = this.reserve.gr <= 0 }
        else if (id === 'kn' || id === 'fi') { s.ammo = null; s.low = false }
        else if (id === 'pi') { s.ammo = this.mag.pi; s.low = this.mag.pi <= LOW.pi }
        else { const n = this.mag[id] + this.reserve[id]; s.ammo = s.owned ? n : null; s.low = n <= LOW[id] }
      }
      this.hud.set(this.health.hp, this.health.armor, holding ? this.current : '', this.slots)
    }
    // reticle per weapon: data-w on the crosshair (CSS), --s = the machinegun's spread circle
    this.crosshair ??= document.getElementById('weapon-crosshair')
    const cw = holding ? this.current : ''
    if (this.crosshair && cw !== this.crossW) {
      this.crossW = cw
      this.crosshair.dataset.w = cw
    }
    if (this.crosshair && cw === 'mg') {
      const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
      const px = Math.round((Math.tan(this.currentSpread()) / half) * (innerHeight / 2) * 2 + 12)
      const s = `${px}px`
      if (s !== this.crossS) {
        this.crossS = s
        this.crosshair.style.setProperty('--s', s)
      }
    }
  }
}
