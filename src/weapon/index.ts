import * as THREE from 'three'
import type { Character } from '../character'
import type { Interactable, InteractionManager } from '../interactable'
import { scene, camera, ground, sceneObjects } from '../scene'
import { mapHooks } from '../maps/hooks'
import { vehicleHits } from '../tps/vehicleSim'
import { cam, keys, isAiming } from '../input/keyboard'
import { propFor } from '../props'
import { twoBoneIK, rotateWorld } from '../me/ik'
import { ShotEffects } from './effects'
import { Targets } from './targets'
import type { Arsenal } from './arsenal'
import type { WeaponId } from './defs'
import { damageables, emitHit } from './damage'

/**
 * The rifle as a weapon (Quake railgun feel).
 *  - Third person: the rifle's pose is set from the body every frame (barrel along
 *    his facing, low ready at the hip, butt at the shoulder when aiming or firing)
 *    and both arms reach for it with two-bone IK: right hand on the grip, left
 *    hand on the forend.
 *  - First person (his body is hidden): a viewmodel copy of the rifle in the
 *    lower right of the camera, with bob, recoil, reload dip and aim-down-sights.
 *  - Fire (left mouse / RB / FIRE button): hitscan from the screen centre, beam
 *    from the muzzle, flash, sparks and scorch, 10 rounds, R/LB reloads.
 */

const MAG = 10
const COOLDOWN = 0.45
const RELOAD = 1.2
/** How long the rifle stays shouldered (and he keeps facing the crosshair) after a shot */
const RAISED_AFTER_SHOT = 1.0
const RANGE = 120

// Points on the rifle in metres (rifle 1 m long; X towards the butt, Y up, Z its left side)
const P_MUZZLE = new THREE.Vector3(-0.5, 0.02, 0)
const P_GRIP = new THREE.Vector3(0.24, -0.08, 0)
const P_FORE = new THREE.Vector3(-0.1, -0.02, 0)
/** Third person, reloading: the left hand at the magazine, under the receiver */
const RELOAD_HAND = new THREE.Vector3(0.05, -0.12, 0)
const P_BUTT = new THREE.Vector3(0.5, -0.01, 0)
// Wrist (hand bone) relative to where the palm closes: behind/above the grip on its
// right side, under the forend on its left side
const W_RIGHT = new THREE.Vector3(0.06, 0.03, -0.05)
const W_LEFT = new THREE.Vector3(0.0, -0.05, 0.06)

// Viewmodel placement in camera space
const VM_HIP = new THREE.Vector3(0.26, -0.25, -0.34)
const VM_ADS = new THREE.Vector3(0.0, -0.2, -0.36)
/** Viewmodel size (a 1 m rifle right at the eye fills the screen at FOV 90) */
const VM_SCALE = 0.6
/** Screens narrower than this (width / height) pull the viewmodel in, so a phone held upright still shows it */
const VM_WIDE_FROM = 1.3

const UP = new THREE.Vector3(0, 1, 0)
const ZERO2 = new THREE.Vector2(0, 0)

// scratch (no allocations per frame or per shot)
const _f = new THREE.Vector3()
const _fwd = new THREE.Vector3()
const _left = new THREE.Vector3()
const _sh = new THREE.Vector3()
const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _c = new THREE.Vector3()
const _x = new THREE.Vector3()
const _y = new THREE.Vector3()
const _z = new THREE.Vector3()
const _n = new THREE.Vector3()
const _m = new THREE.Matrix4()
const _m2 = new THREE.Matrix4()
const _qLow = new THREE.Quaternion()
const _qRoll = new THREE.Quaternion()
const _qHigh = new THREE.Quaternion()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3()
const _pole = new THREE.Vector3()
const _target = new THREE.Vector3()

/** Rifle orientation looking along f (unit), level roll */
function rifleQuat(f: THREE.Vector3, out: THREE.Quaternion) {
  _x.copy(f).negate()
  _y.copy(UP).addScaledVector(f, -f.dot(UP)).normalize()
  _z.crossVectors(_x, _y)
  _m.makeBasis(_x, _y, _z)
  return out.setFromRotationMatrix(_m)
}

const smooth = (k: number) => k * k * (3 - 2 * k)

const _cl = new THREE.Vector3()
const _ar = new THREE.Vector3()
const _el = new THREE.Vector3()
const _wr = new THREE.Vector3()
const _qc = new THREE.Quaternion()
const _qi = new THREE.Quaternion()
/**
 * When the hand target is out of the arm's reach, swing the clavicle part of the
 * way towards it first (a shoulder rolling forward), so the hand gets there.
 */
function reachWithClavicle(clav: THREE.Object3D | undefined, arm: THREE.Object3D, fore: THREE.Object3D, hand: THREE.Object3D, target: THREE.Vector3) {
  if (!clav) return
  clav.getWorldPosition(_cl)
  arm.getWorldPosition(_ar)
  fore.getWorldPosition(_el)
  hand.getWorldPosition(_wr)
  const len = _ar.distanceTo(_el) + _el.distanceTo(_wr)
  const over = _ar.distanceTo(target) - len * 0.97
  if (over <= 0) return
  _ar.sub(_cl).normalize()
  _el.subVectors(target, _cl).normalize()
  _qc.setFromUnitVectors(_ar, _el)
  // at most ~60 % of the way (about 25–35°) – beyond that the hoodie tears
  _qi.identity().slerp(_qc, Math.min(0.6, over * 3))
  rotateWorld(clav, _qi)
}

/** Lets another module (multiplayer) add things to shoot at and hear about every shot */
export interface ShotHook {
  collect(list: THREE.Object3D[]): void
  /** true when the hit object is the hook's: the weapon then only shows the impact */
  claims(obj: THREE.Object3D): boolean
  fired(muzzle: THREE.Vector3, end: THREE.Vector3, hit: THREE.Object3D | null): void
  /** Optional (weapons 2): a bullet of another hitscan weapon (sniper: `head` when it hit a head) */
  bullet?(w: WeaponId, muzzle: THREE.Vector3, end: THREE.Vector3, hit: THREE.Object3D | null, damage: number, head?: boolean): void
  /** Optional: a landing hurt the local player this much (multiplayer: the server owns hp) */
  fell?(damage: number): void
  /** Optional: the body yaw of the player/bot a hit object belongs to (knife: from behind?) */
  yawOf?(obj: THREE.Object3D): number | undefined
  /** Optional: a rocket or grenade left the hand */
  launched?(w: WeaponId, origin: THREE.Vector3, velocity: THREE.Vector3): void
  /** Optional: one of our rockets or grenades went off here */
  exploded?(w: WeaponId, at: THREE.Vector3): void
}

/** How a loose thing reacts to a hit (src/weapon/physics.ts) */
export type HitReaction = (obj: THREE.Object3D, dir: THREE.Vector3, strength: number) => 'knock' | 'react' | null

interface WeaponDeps {
  character: Character
  interactions: InteractionManager
  player: { position: THREE.Vector3; velocity: THREE.Vector3; facingYaw: number }
}

export class Weapon {
  readonly effects = new ShotEffects(scene)
  readonly targets = new Targets(scene)
  ammo = MAG
  readonly mag = MAG
  reloading = false
  private reloadT = 0
  /** Third person, 0..1..0 through a reload (set by the arsenal for every weapon): lowered, tilted, left hand at the magazine */
  reloadPose = 0
  private cooldown = 0
  private sinceShot = 99
  private raise = 0
  private kick = 0
  private vmKick = 0
  private bobT = 0
  private ads = 0
  private item: Interactable | null = null
  private worldScale = 1
  private bones: Record<string, THREE.Object3D> = {}
  private vm = new THREE.Group()
  private vmRifle: THREE.Object3D | null = null
  private deps: WeaponDeps
  private raycaster = new THREE.Raycaster()
  private hitList: THREE.Object3D[] = []
  private prevKeys = { fire: false, reload: false }
  /**
   * Third-person movement layer (src/tps): may refuse a shot (sprinting, mounted)
   * and act on the press instead. Returns false to block the shot.
   */
  gate: (() => boolean) | null = null
  /** World point under the crosshair (src/tps/aim.ts); the raised rifle points at it */
  aimPoint: THREE.Vector3 | null = null
  /** Rifle put away (on the mount): not drawn, no pose, no shots */
  holstered = false
  /** Third person, climbing onto a ledge: the arms follow the climb clip and the weapon stays in the hand */
  freeArms = false
  /** 0 → 1: sprinting, the rifle is carried low across the body */
  sprintPose = 0
  /** Seconds since the last shot */
  get sinceLastShot() { return this.sinceShot }
  /** How far the rifle is raised to the shoulder, 0..1 */
  get raiseAmount() { return this.raise }
  /** 0..1 through the railgun's own reload (0: not reloading) */
  get railReload() { return this.reloading ? Math.min(1, this.reloadT / RELOAD) : 0 }
  /** Aiming down sights with the rifle in hand */
  get aiming() { return this.holding && isAiming() }
  // HUD
  private hud = document.createElement('div')
  private hudCount = document.createElement('span')
  private hudBar = document.createElement('div')
  private hudHint = document.createElement('span')
  private hudShown = false
  private hudText = ''
  private fireBtn: HTMLButtonElement | null = null
  private crosshair: HTMLElement | null = null
  private hitMarkT = 0
  shotHook: ShotHook | null = null
  /** Weapons 2: the other weapons (slots 2–4); null = the railgun alone, as before */
  arsenal: Arsenal | null = null
  /** Weapons 2: knock loose things about / let things react to a rail hit */
  react: HitReaction | null = null
  /** Dead (offline health): no shots */
  disabled = false
  /** Third person: face the crosshair whenever a weapon is out (Fortnite-style strafe) */
  strafeOut = true
  /**
   * Third person, set per weapon by the arsenal: hold it this far further forward (m; a
   * pistol or a knife is held out, not shouldered) and put the left hand at this X on the
   * rifle frame instead of the forend (null: the rifle's forend)
   */
  holdForward = 0
  foreAt: number | null = null
  private hudLabel: HTMLSpanElement | null = null

  constructor(deps: WeaponDeps) {
    this.deps = deps
    this.raycaster.far = RANGE
    // the viewmodel hangs on the camera, so the camera must be in the scene graph
    if (!camera.parent) scene.add(camera)
    this.vm.visible = false
    camera.add(this.vm)
    this.buildHud()
  }

  /** Call once the rifle model has loaded (before it is first picked up) */
  init(item: Interactable) {
    if (!item.model) return
    this.item = item
    this.worldScale = item.model.scale.x
    // clone() deep-copies userData as JSON, and the model's userData points back at
    // its Interactable (circular) – clone without it
    const userData = item.model.userData
    item.model.userData = {}
    const clone = item.model.clone(true) // shares geometry and materials
    item.model.userData = userData
    clone.position.set(0, 0, 0)
    clone.rotation.set(0, -Math.PI / 2, 0) // barrel (-X) along the camera's -Z
    clone.scale.setScalar(this.worldScale)
    clone.traverse((o) => { o.castShadow = false; o.receiveShadow = false })
    this.vmRifle = clone
    this.vm.add(clone)
    const ch = this.deps.character.model
    ch?.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones[o.name] = o })
  }

  get holding() {
    return !!this.item && this.deps.interactions.activeItem === this.item
  }

  private get firstPerson() {
    return !cam.thirdPerson
  }

  /** Third person: turn him towards the crosshair while aiming or just after a shot */
  facesCamera() {
    return this.holding && !this.firstPerson && (isAiming() || this.sinceShot < RAISED_AFTER_SHOT ||
      (this.strafeOut && !this.holstered && this.sprintPose < 0.5))
  }

  reload() {
    if (this.arsenal && this.arsenal.current !== 'rail') { this.arsenal.reload(); return }
    if (!this.holding || this.reloading || this.ammo === MAG) return
    this.reloading = true
    this.reloadT = 0
  }

  /** Fire one round. Returns true if a shot went off. */
  shoot(): boolean {
    if (!this.holding || !this.item?.model) return false
    if (this.gate && !this.gate()) return false
    if (this.holstered) return false
    // climbing in third person: the weapon is not pointed anywhere
    if (this.freeArms && !this.firstPerson) return false
    if (this.disabled) return false
    // weapons 2: another weapon is out (machinegun, rockets, grenades)
    if (this.arsenal && this.arsenal.current !== 'rail') return this.arsenal.fire()
    if (this.reloading || this.cooldown > 0) return false
    if (this.ammo <= 0) { this.reload(); return false }
    this.ammo--
    // the last round: the magazine goes in by itself
    if (this.ammo === 0) queueMicrotask(() => this.reload())
    this.cooldown = COOLDOWN
    this.beginShot()
    this.arsenal?.shake(0.6)

    // Hitscan from the screen centre
    camera.updateMatrixWorld()
    this.raycaster.setFromCamera(ZERO2, camera)
    const list = this.collectHitList(this.hitList)
    const hits = this.raycaster.intersectObjects(list, true)
    const hit = hits[0]

    // Muzzle in world space
    const muzzle = _a
    if (this.firstPerson && this.vmRifle) {
      this.vmRifle.updateWorldMatrix(true, false)
      muzzle.copy(P_MUZZLE).divideScalar(this.worldScale)
      this.vmRifle.localToWorld(muzzle)
    } else {
      muzzle.copy(P_MUZZLE).divideScalar(this.worldScale)
      this.item.model.updateWorldMatrix(true, false)
      this.item.model.localToWorld(muzzle)
    }
    const end = _b
    if (hit) end.copy(hit.point)
    else end.copy(this.raycaster.ray.origin).addScaledVector(this.raycaster.ray.direction, RANGE)

    // in FPS the muzzle is a hand's length from the eye: a world-sized flash would fill the screen
    this.effects.muzzle(muzzle, this.firstPerson ? 0.08 : 0.55, this.firstPerson ? 1.2 : 25)
    this.effects.beam(muzzle, end)

    if (hit) {
      // surface normal in world space (fall back to facing the shooter)
      if (hit.face) _n.copy(hit.face.normal).transformDirection(hit.object.matrixWorld)
      else _n.copy(this.raycaster.ray.direction).negate()
      const target = this.targets.targetOf(hit.object)
      const dmg = damageables.of(hit.object)
      emitHit({ object: hit.object, target: dmg, damage: 100, weapon: 'rail', point: hit.point, dir: this.raycaster.ray.direction, head: false, splash: false,
        kind: dmg ? 'damageable' : target ? 'target' : this.shotHook?.claims(hit.object) ? 'player' : 'world' })
      if (dmg) {
        this.effects.impact(hit.point, _n, null)
        this.hitMarkT = 0.18
      } else if (target) {
        this.targets.shatter(target, hit.point, this.raycaster.ray.direction)
        this.effects.impact(hit.point, _n, null)
        this.hitMarkT = 0.18
      } else if (this.shotHook?.claims(hit.object)) {
        this.effects.impact(hit.point, _n, null)
        this.hitMarkT = 0.18
      } else {
        const prop =this.deps.interactions.items.find((it) => it.model && isAncestor(it.model, hit.object))
        const body = prop ? propFor(prop) : undefined
        if (body) {
          // a loose prop gets knocked along the shot
          body.vel.addScaledVector(this.raycaster.ray.direction, 7).add(_c.set(0, 2, 0))
          this.effects.impact(hit.point, _n, null)
        } else if (this.react?.(hit.object, this.raycaster.ray.direction, 9) === 'react') {
          // something alive (a riderless horse) flinches: no scorch, no red flash
          this.effects.impact(hit.point, _n, null)
        } else {
          this.effects.impact(hit.point, _n, hit.object)
          flashHit(hit.object as THREE.Mesh)
        }
      }
    }
    this.shotHook?.fired(muzzle, end, hit?.object ?? null)
    if (this.ammo === 0) this.reload()
    this.writeHud()
    return true
  }

  /** A shot went off: kick, and in third person snap to the crosshair and shoulder it */
  beginShot() {
    this.sinceShot = 0
    this.kick = 1
    this.vmKick = 1
    const { character, player } = this.deps
    if (!this.firstPerson && character.model) {
      player.facingYaw = cam.yaw + Math.PI
      character.model.rotation.y = player.facingYaw
      this.raise = 1
      this.poseThirdPerson(0)
    }
  }

  /** Everything a shot can hit right now (targets, other players, damageables, shapes, loose items, floor) */
  collectHitList(list: THREE.Object3D[]) {
    list.length = 0
    this.targets.collectAlive(list)
    this.shotHook?.collect(list)
    damageables.collect(list)
    vehicleHits.collect(list)
    for (const o of sceneObjects) list.push(o)
    for (const it of this.deps.interactions.items) if (!it.isActive && it.model) list.push(it.model)
    if (ground.visible) list.push(ground) // hidden under a loaded map: its own floor counts (and has holes)
    for (const o of mapHooks.hitMeshes) list.push(o)
    return list
  }

  /** The held weapon's model (third person) and the viewmodel's, plus their scale */
  get models() {
    return { world: this.item?.model ?? null, view: this.vmRifle, viewGroup: this.vm, scale: this.worldScale }
  }

  /** A point on the held weapon (rifle frame, metres) in world space */
  pointOnWeapon(p: THREE.Vector3, out: THREE.Vector3) {
    const m = this.firstPerson && this.vmRifle ? this.vmRifle : this.item?.model
    out.copy(p).divideScalar(this.worldScale)
    if (!m) return out
    m.updateWorldMatrix(true, false)
    return m.localToWorld(out)
  }

  /** Recoil on the model only (the other weapons call this) */
  recoil(amount = 1) {
    this.kick = Math.max(this.kick, amount)
    this.vmKick = Math.max(this.vmKick, amount)
  }

  get isFirstPerson() {
    return this.firstPerson
  }

  set hitMark(t: number) {
    this.hitMarkT = t
  }

  update(dt: number) {
    this.effects.update(dt)
    this.targets.update(dt)
    this.sinceShot += dt
    if (this.cooldown > 0) this.cooldown -= dt

    const fireKey = !!(keys['GamepadFire'] || keys['GamepadFireTrigger'])
    const reloadKey = !!keys['GamepadReload'] // R is handled on keydown (src/input/keyboard.ts)
    if (fireKey && !this.prevKeys.fire) this.shoot()
    if (reloadKey && !this.prevKeys.reload) this.reload()
    this.prevKeys.fire = fireKey
    this.prevKeys.reload = reloadKey

    const model = this.item?.model
    if (!this.holding || !model) {
      if (model && !model.visible) model.visible = true
      this.vm.visible = false
      this.reloading = false
      this.raise = 0
      this.updateHud(false, dt)
      this.arsenal?.update(dt)
      return
    }

    // sprinting puts the reload off (R or the next shot starts it again)
    if (this.reloading && (this.deps.player as { isSprinting?: boolean }).isSprinting) this.reloading = false
    if (this.reloading) {
      this.reloadT += dt
      if (this.reloadT >= RELOAD) { this.reloading = false; this.ammo = MAG }
    }
    this.kick = Math.max(0, this.kick - dt * 9)
    this.vmKick *= Math.exp(-dt * 12)

    if (this.holstered) {
      // on the mount: put away (the HUD stays so the ammo is still readable)
      model.visible = false
      this.vm.visible = false
      this.raise = 0
    } else if (this.firstPerson) {
      model.visible = false
      this.vm.visible = true
      this.poseViewmodel(dt)
    } else {
      model.visible = true
      this.vm.visible = false
      const want = isAiming() || this.sinceShot < RAISED_AFTER_SHOT ? 1 : 0
      this.raise += (want - this.raise) * Math.min(1, dt * 14)
      // the weapon keeps its last grip on the right hand (it hangs on that bone) and moves with the clip
      if (!this.freeArms) this.poseThirdPerson(dt)
    }
    this.updateHud(true, dt)
    this.arsenal?.update(dt)
  }

  /** Rifle pose from the body, then both arms reach for it */
  private poseThirdPerson(_dt: number) {
    const ch = this.deps.character.model
    const model = this.item?.model
    const b = this.bones
    if (!ch || !model || !b.RightHand || !b.RightArm || !b.LeftArm) return
    ch.updateMatrixWorld(true)
    const yaw = ch.rotation.y
    _fwd.set(Math.sin(yaw), 0, Math.cos(yaw))
    _left.set(Math.cos(yaw), 0, -Math.sin(yaw))
    b.RightArm.getWorldPosition(_sh)

    // Raised: towards the world point under the crosshair (pitch only; he already
    // faces it), so the barrel lines up with where the centre-screen shot lands
    if (this.aimPoint) _target.copy(this.aimPoint).sub(_sh)
    else {
      camera.updateMatrixWorld()
      camera.getWorldDirection(_f)
      _target.copy(camera.position).addScaledVector(_f, 40).sub(_sh)
    }
    const pitch = THREE.MathUtils.clamp(Math.atan2(_target.y, Math.hypot(_target.x, _target.z)), -1, 1)
    _f.copy(_fwd).multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch))
    rifleQuat(_f, _qHigh)
    // Low ready: barrel down and a little across the body (sprinting: lower, more across)
    const sp = this.sprintPose
    const ly = yaw + 0.45 + 0.55 * sp
    const lp = -0.42 - 0.38 * sp
    _f.set(Math.sin(ly) * Math.cos(lp), Math.sin(lp), Math.cos(ly) * Math.cos(lp))
    rifleQuat(_f, _qLow)
    // reloading: down from the shoulder, rolled onto its side so the magazine faces the left hand
    const rk = this.reloadPose
    const k = smooth(THREE.MathUtils.clamp(this.raise, 0, 1)) * (1 - rk)
    _q.slerpQuaternions(_qLow, _qHigh, k)
    if (rk > 0) _q.multiply(_qRoll.setFromAxisAngle(_x.set(1, 0, 0), 0.75 * rk))

    // Raised: butt in the shoulder pocket. Low: grip at the right hip.
    _a.copy(_sh).addScaledVector(_left, 0.07).addScaledVector(_fwd, 0.05).addScaledVector(UP, -0.05)
    _a.sub(_b.copy(P_BUTT).applyQuaternion(_q))
    _c.copy(_sh).addScaledVector(_left, 0.14 + 0.1 * sp).addScaledVector(_fwd, 0.25).addScaledVector(UP, -0.36 + 0.08 * sp)
    _c.sub(_b.copy(P_GRIP).applyQuaternion(_q))
    const center = _c.lerp(_a, k)
    // recoil: straight back along the barrel
    center.addScaledVector(_b.set(1, 0, 0).applyQuaternion(_q), 0.07 * this.kick)
    // a short weapon (pistol, knife) is held out in front instead of in the shoulder
    if (this.holdForward) center.addScaledVector(_b.set(-1, 0, 0).applyQuaternion(_q), this.holdForward * k)
    const foreX = THREE.MathUtils.lerp(this.foreAt ?? THREE.MathUtils.lerp(-0.03, P_FORE.x, k), RELOAD_HAND.x, rk)
    const foreY = THREE.MathUtils.lerp(P_FORE.y, RELOAD_HAND.y, rk)
    // Some poses (the hold clip twists the torso) put the left shoulder out of
    // reach of the forend: slide the rifle towards it until the hand can get there
    if (b.LeftForeArm && b.LeftHand) {
      const len = b.LeftArm.getWorldPosition(_a).distanceTo(b.LeftForeArm.getWorldPosition(_b)) +
        _b.distanceTo(b.LeftHand.getWorldPosition(_x))
      _target.copy(P_FORE).setX(foreX).setY(foreY).add(W_LEFT).applyQuaternion(_q).add(center)
      const over = _a.distanceTo(_target) - len * 0.92
      if (over > 0) center.addScaledVector(_a.sub(_target).normalize(), Math.min(over, THREE.MathUtils.lerp(0.25, 0.08, k))) // shouldered: the butt stays in the pocket
    }

    // Arms: right wrist to the grip, left wrist to the forend (elbows down and out)
    _target.copy(P_GRIP).add(W_RIGHT).applyQuaternion(_q).add(center)
    _pole.copy(_sh).addScaledVector(_left, -0.5).addScaledVector(UP, -0.6).addScaledVector(_fwd, -0.1)
    if (b.RightForeArm) {
      reachWithClavicle(b.RightShoulder, b.RightArm, b.RightForeArm, b.RightHand, _target)
      twoBoneIK(b.RightArm, b.RightForeArm, b.RightHand, _target, 1, _pole)
    }
    if (b.LeftForeArm && b.LeftHand) {
      // low ready: the hand sits nearer the magazine, raised: out on the forend
      _target.copy(P_FORE).setX(foreX).setY(foreY).add(W_LEFT).applyQuaternion(_q).add(center)
      reachWithClavicle(b.LeftShoulder, b.LeftArm, b.LeftForeArm, b.LeftHand, _target)
      b.LeftArm.getWorldPosition(_pole)
      _pole.addScaledVector(_left, 0.5).addScaledVector(UP, -0.6)
      twoBoneIK(b.LeftArm, b.LeftForeArm, b.LeftHand, _target, 1, _pole)
    }

    // Rifle hangs on the right hand: local = inverse(hand) × wanted world pose
    _s.setScalar(this.worldScale)
    _m2.compose(center, _q, _s)
    b.RightHand.updateWorldMatrix(true, false)
    _m.copy(b.RightHand.matrixWorld).invert().multiply(_m2)
    _m.decompose(model.position, model.quaternion, model.scale)
  }

  /** First-person viewmodel: hip or sights, bob while walking, kick, reload dip */
  private poseViewmodel(dt: number) {
    const { player } = this.deps
    const speed = Math.hypot(player.velocity.x, player.velocity.z)
    this.bobT += dt * (4 + speed * 1.6)
    const bobAmt = Math.min(speed / 5, 1) * (1 - this.ads * 0.8)
    this.ads += ((isAiming() ? 1 : 0) - this.ads) * Math.min(1, dt * 12)
    const own = this.reloading ? Math.sin(Math.min(this.reloadT / RELOAD, 1) * Math.PI) : 0
    const r = this.arsenal ? this.arsenal.viewmodelDip(own) : own
    this.vm.position.lerpVectors(VM_HIP, VM_ADS, smooth(this.ads))
    // the FOV is vertical: on a narrow screen the hip offset would leave the picture to the right
    this.vm.position.x *= Math.min(1, camera.aspect / VM_WIDE_FROM)
    this.vm.position.x += Math.cos(this.bobT) * 0.012 * bobAmt
    this.vm.position.y += Math.abs(Math.sin(this.bobT)) * 0.014 * bobAmt - 0.16 * r
    this.vm.position.z += 0.07 * this.vmKick
    // The aim zoom narrows the FOV. Stretching the viewmodel's depth by the same
    // factor keeps it exactly as it looks at FOV 90 (x/z per pixel stays the same),
    // instead of a rifle that fills the screen
    const zoom = 1 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    this.vm.position.z *= zoom
    this.vm.scale.set(VM_SCALE, VM_SCALE, VM_SCALE * zoom)
    // sprinting: the rifle dips and turns inward, out of the way
    const sp = this.sprintPose * (1 - this.ads)
    this.vm.position.x -= 0.06 * sp
    this.vm.position.y -= 0.07 * sp
    // a slight inward yaw at the hip so the barrel points at the crosshair
    this.vm.rotation.set(0.12 * this.vmKick - 0.6 * r - 0.45 * sp, 0.03 * (1 - this.ads) + 0.6 * sp, 0.25 * r + 0.2 * sp)
  }

  // ---------- HUD ----------
  private buildHud() {
    this.hud.id = 'weapon-ammo'
    this.hud.className = 'hidden'
    const label = document.createElement('span')
    label.className = 'ammo-label'
    label.textContent = 'RAIL'
    this.hudLabel = label
    this.hudCount.className = 'ammo-count'
    const hint = this.hudHint
    hint.className = 'ammo-hint'
    hint.textContent = 'R reload'
    this.hudBar.className = 'ammo-bar'
    this.hud.append(label, this.hudCount, hint, this.hudBar)
    document.body.appendChild(this.hud)

    // Touch: a FIRE button in the action bar while the rifle is held
    const bar = document.getElementById('mobile-bar')
    if (bar) {
      const btn = document.createElement('button')
      btn.className = 'bar-btn hidden'
      btn.id = 'btn-fire'
      btn.setAttribute('aria-label', 'Fire')
      btn.textContent = 'FIRE'
      const fire = (e: Event) => { e.preventDefault(); e.stopPropagation(); this.shoot() }
      btn.addEventListener('touchstart', fire)
      btn.addEventListener('mousedown', fire)
      btn.addEventListener('click', (e) => e.stopPropagation())
      bar.prepend(btn)
      this.fireBtn = btn
    }
  }

  private writeHud() {
    if (this.arsenal && this.arsenal.current !== 'rail') { this.writeOtherHud(); return }
    if (this.hudLabel && this.hudLabel.textContent !== 'RAIL') { this.hudLabel.textContent = 'RAIL'; this.hudText = '' }
    const text = this.reloading ? '–' : String(this.ammo)
    if (text !== this.hudText) {
      this.hudCount.textContent = text
      this.hudHint.textContent = this.reloading ? 'Reloading' : 'R reload'
      this.hudText = text
    }
    this.hud.classList.toggle('low', this.ammo <= 3)
    this.hud.classList.toggle('reloading', this.reloading)
  }

  /** Ammo panel for the other weapons: magazine, spare rounds, reload */
  private writeOtherHud() {
    const a = this.arsenal!
    const s = a.hudState()
    if (this.hudLabel && this.hudLabel.textContent !== s.label) this.hudLabel.textContent = s.label
    const text = `${s.count}|${s.hint}`
    if (text !== this.hudText) {
      this.hudCount.textContent = s.count
      this.hudHint.textContent = s.hint
      this.hudText = text
    }
    this.hud.classList.toggle('low', s.low)
    this.hud.classList.toggle('reloading', s.reload > 0)
  }

  private updateHud(show: boolean, dt: number) {
    if (show !== this.hudShown) {
      this.hudShown = show
      this.hud.classList.toggle('hidden', !show)
      this.fireBtn?.classList.toggle('hidden', !show)
    }
    if (!show) return
    this.writeHud()
    const other = this.arsenal && this.arsenal.current !== 'rail' ? this.arsenal.hudState().reload : -1
    this.hudBar.style.transform = `scaleX(${other >= 0 ? other : this.reloading ? Math.min(this.reloadT / RELOAD, 1) : 0})`
    // hit marker on the crosshair
    this.crosshair ??= document.getElementById('weapon-crosshair')
    if (this.hitMarkT > 0) {
      this.hitMarkT -= dt
      this.crosshair?.classList.add('hit')
    } else this.crosshair?.classList.remove('hit')
  }
}

function isAncestor(root: THREE.Object3D, o: THREE.Object3D) {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === root) return true
  return false
}

/** The old shot feedback: the hit shape blinks red */
function flashHit(obj: THREE.Mesh) {
  const mat = obj.material as THREE.MeshStandardMaterial
  if (!mat || Array.isArray(mat) || !mat.emissive || obj === ground) return
  mat.userData.origEmissive ??= mat.emissive.getHex()
  if (mat.userData.flashTimer) clearTimeout(mat.userData.flashTimer)
  mat.emissive.set(0xff0000)
  mat.userData.flashTimer = setTimeout(() => mat.emissive.setHex(mat.userData.origEmissive), 200)
}
