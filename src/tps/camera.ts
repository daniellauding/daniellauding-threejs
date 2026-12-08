import * as THREE from 'three'
import { camera, collidables } from '../scene'
import { mapHooks } from '../maps/hooks'
import type { Interactable } from '../interactable'
import { cam, isFpsMode, relaxAltLook, viewHooks } from '../input/keyboard'
import { aimHook } from '../input/aimHook'
import { settings } from '../input/settings'

/**
 * Camera rig on top of the WoW orbit (src/input/keyboard.ts `cam`): the orbit
 * (drag, scroll 1.5–30 m, V front view, Tab/F modes) is unchanged; what is added:
 *  - over-the-shoulder offset to the right at near/mid range (and always while the
 *    rifle is held), fading into the plain orbit as you zoom out past ~6 m;
 *  - spring arm: the camera is pulled in when something is between it and him,
 *    and eases back out;
 *  - ADS: FOV and arm length zoom in smoothly; sprint/slide FOV kick;
 *  - mounted: further back and up; in first person a higher eye with a gentle bob;
 *  - third ↔ first person blends over ~0.2 s (position, look, FOV, near plane).
 */

const TPS_FOV = 60
const TPS_ADS_FOV = 42
const FPS_ADS_FOV = 30
const SHOULDER = 0.55
/** Orbit distances over which the shoulder offset fades into the plain orbit */
const SHOULDER_NEAR = 6
const SHOULDER_FAR = 12
/** The arm keeps this far from what it hits */
const PROBE = 0.2
const BLEND_TIME = 0.18
const ADS_TIME = 0.16

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const approach = (v: number, target: number, rate: number, dt: number) => v + (target - v) * Math.min(1, rate * dt)

export interface RigInput {
  feet: THREE.Vector3
  /** Eye height above the feet (stance: 1.7 / 0.9 / 0.4; on the mount higher) */
  eyeHeight: number
  altYaw: number
  /** Alt free look up/down (up positive) */
  altPitch: number
  holdingRifle: boolean
  aiming: boolean
  sprinting: boolean
  sliding: boolean
  mounted: boolean
  /** Mount gait bob for first person (m) */
  bob: number
  speed: number
}

export const rig = {
  /** 0 = third person, 1 = first person (eased) */
  fp: 0,
  /** ADS zoom 0..1 (eased) and its linear ramp */
  ads: 0,
  adsT: 0,
  sprint: 0,
  slide: 0,
  mount: 0,
  shoulder: 0,
  pivotH: 1.7,
  /** Current spring-arm length and the length it is allowed (after collisions) */
  arm: 5,
  armMax: 5,
  armBlocked: false,
  /** Where the crosshair aims from and along: the view without the Alt free look */
  aimFrom: new THREE.Vector3(),
  aimDir: new THREE.Vector3(0, 0, -1),
}

const TP_PITCH_MIN = -Math.PI / 6
const TP_PITCH_MAX = Math.PI / 2.2
const FP_PITCH = THREE.MathUtils.degToRad(85)

const UP = new THREE.Vector3(0, 1, 0)
const _right = new THREE.Vector3()
const _look = new THREE.Vector3()
const _offset = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _tpPos = new THREE.Vector3()
const _fpPos = new THREE.Vector3()
const _fpDir = new THREE.Vector3()
const _tpQ = new THREE.Quaternion()
const _fpQ = new THREE.Quaternion()
const _m = new THREE.Matrix4()
const _ray = new THREE.Ray()
const _box = new THREE.Box3()
const _hit = new THREE.Vector3()

/** Distance along the arm to the first collision box (or `max`) */
function castArm(origin: THREE.Vector3, dir: THREE.Vector3, max: number) {
  _ray.origin.copy(origin)
  _ray.direction.copy(dir)
  let best = max
  for (const c of collidables) {
    const it = c.obj.userData.skipWhenActive as Interactable | undefined
    if (it && it.isActive) continue
    _box.copy(c.box).expandByScalar(PROBE)
    if (_box.containsPoint(origin)) continue // he is right next to it: not in the way
    if (!_ray.intersectBox(_box, _hit)) continue
    const d = _hit.distanceTo(origin)
    if (d < best) best = d
  }
  return best
}

let lastNear = 0.1
/** Pivot lift above the orbit (the camera sits a little above what it looks at) */
const pivotLift = () => rig.pivotH * (0.5 - 0.4 * rig.shoulder) + rig.mount * 0.5
const orbitDist = (distance: number) => distance * THREE.MathUtils.lerp(1, 0.6, rig.ads) + rig.mount * 2.4

/** Third-person camera offset from the pivot for an orbit yaw/pitch (front view mirrors it) */
function orbitOffset(out: THREE.Vector3, yaw: number, pitch: number, dist: number) {
  const sign = cam.frontView ? -1 : 1
  return out.set(
    sign * Math.sin(yaw) * Math.cos(pitch) * dist,
    Math.sin(pitch) * dist + pivotLift(),
    sign * Math.cos(yaw) * Math.cos(pitch) * dist,
  )
}

// A mode switch keeps the view direction (src/input/keyboard.ts)
let tpViewPitch: number | null = null
viewHooks.thirdPersonViewPitch = () => tpViewPitch
viewHooks.orbitPitchFor = (viewPitch, distance) => {
  // the camera looks down -offset: solve sin(p) d + lift = -tan(v) cos(p) d for p
  const d = Math.max(orbitDist(distance), 0.1)
  const s = THREE.MathUtils.clamp(-pivotLift() * Math.cos(viewPitch) / d, -1, 1)
  return Math.asin(s) - viewPitch
}

export function updateCamera(dt: number, p: RigInput) {
  relaxAltLook(dt)
  const firstPerson = !cam.thirdPerson
  rig.fp = THREE.MathUtils.clamp(rig.fp + (firstPerson ? dt : -dt) / BLEND_TIME, 0, 1)
  const fp = rig.fp * rig.fp * (3 - 2 * rig.fp)
  // ADS: a fixed-time ramp (smoothstepped below), so it eases the same at any frame rate
  rig.adsT = THREE.MathUtils.clamp(rig.adsT + (p.aiming ? dt : -dt) / ADS_TIME, 0, 1)
  rig.ads = rig.adsT * rig.adsT * (3 - 2 * rig.adsT)
  rig.sprint = approach(rig.sprint, p.sprinting && p.speed > 9 ? 1 : 0, 6, dt)
  rig.slide = approach(rig.slide, p.sliding ? 1 : 0, 10, dt)
  rig.mount = approach(rig.mount, p.mounted ? 1 : 0, 4, dt)

  // --- FOV (one write per change)
  // first person: the player's field of view (Settings; the game's own is 90)
  const base = THREE.MathUtils.lerp(TPS_FOV, settings.fov, fp)
  const ads = aimHook.fov ?? THREE.MathUtils.lerp(TPS_ADS_FOV, FPS_ADS_FOV, fp)
  const fov = THREE.MathUtils.lerp(base, ads, rig.ads) + rig.sprint * 8 * (1 - rig.ads) + rig.slide * 6 +
    rig.mount * Math.min(1, p.speed / 20) * 6
  const near = fp > 0.5 ? 0.05 : 0.1
  if (Math.abs(camera.fov - fov) > 0.01 || near !== lastNear) {
    camera.fov = fov
    camera.near = near
    lastNear = near
    camera.updateProjectionMatrix()
  }

  // --- third person
  cam.currentDistance += (cam.distance - cam.currentDistance) * 5 * dt
  rig.pivotH = approach(rig.pivotH, p.eyeHeight, 10, dt)
  const yaw = cam.yaw + p.altYaw
  const tpPitch = THREE.MathUtils.clamp(cam.pitch - p.altPitch, TP_PITCH_MIN, TP_PITCH_MAX)
  const fpPitch = THREE.MathUtils.clamp(cam.pitch + p.altPitch, -FP_PITCH, FP_PITCH)
  _right.set(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw))
  // shoulder: near/mid range, or the rifle in hand; never in front view
  const near01 = 1 - smoothstep(SHOULDER_NEAR, SHOULDER_FAR, cam.currentDistance)
  const wantShoulder = cam.frontView ? 0 : Math.max(near01, p.holdingRifle ? 1 : 0)
  rig.shoulder = approach(rig.shoulder, wantShoulder, 6, dt)
  const sh = rig.shoulder
  const dist = orbitDist(cam.currentDistance)
  orbitOffset(_offset, yaw, tpPitch, dist)
  _look.copy(p.feet)
  _look.y += rig.pivotH + 0.15 * sh
  _look.addScaledVector(_right, (SHOULDER + 0.07 * rig.ads) * sh)
  // spring arm: shorten when something is in the way, ease back out
  const len = _offset.length()
  _dir.copy(_offset).divideScalar(Math.max(len, 1e-6))
  const hitAt = castArm(_look, _dir, len)
  rig.armBlocked = hitAt < len
  rig.armMax = rig.armBlocked ? Math.max(0.3, hitAt - PROBE * 0.5) : len
  if (rig.armMax < rig.arm) rig.arm = rig.armMax
  else rig.arm = approach(rig.arm, rig.armMax, 5, dt)
  _tpPos.copy(_look).addScaledVector(_dir, rig.arm)
  _tpPos.y = Math.max((mapHooks.floorAt?.(_tpPos.x, _look.y - rig.pivotH, _tpPos.z) ?? 0) + 0.3, _tpPos.y)

  // --- first person (eye, gentle gait bob on the mount)
  const fpsYaw = yaw
  _fpPos.copy(p.feet)
  _fpPos.y += p.eyeHeight + p.bob
  _fpPos.x += -Math.sin(fpsYaw) * 0.15
  _fpPos.z += -Math.cos(fpsYaw) * 0.15
  _fpDir.set(-Math.sin(fpsYaw) * Math.cos(fpPitch), Math.sin(fpPitch), -Math.cos(fpsYaw) * Math.cos(fpPitch))

  if (fp >= 0.999) {
    camera.position.copy(_fpPos)
    camera.lookAt(_hit.copy(_fpPos).add(_fpDir))
  } else if (fp <= 0.001) {
    camera.position.copy(_tpPos)
    camera.lookAt(_look)
  } else {
    // in between: slide the position and turn the view
    _m.lookAt(_tpPos, _look, UP)
    _tpQ.setFromRotationMatrix(_m)
    _m.lookAt(_fpPos, _hit.copy(_fpPos).add(_fpDir), UP)
    _fpQ.setFromRotationMatrix(_m)
    camera.position.lerpVectors(_tpPos, _fpPos, fp)
    camera.quaternion.slerpQuaternions(_tpQ, _fpQ, fp)
  }
  // what the third-person view looks along (for a switch into first person)
  tpViewPitch = p.altYaw === 0 && p.altPitch === 0 && !cam.frontView ? -Math.asin(THREE.MathUtils.clamp(_dir.y, -1, 1)) : null

  // the crosshair ignores the Alt free look: aim from the view he would have without it
  if (p.altYaw === 0 && p.altPitch === 0) {
    camera.getWorldPosition(rig.aimFrom)
    camera.getWorldDirection(rig.aimDir)
  } else if (fp > 0.5) {
    rig.aimFrom.copy(p.feet)
    rig.aimFrom.y += p.eyeHeight + p.bob
    rig.aimFrom.x += -Math.sin(cam.yaw) * 0.15
    rig.aimFrom.z += -Math.cos(cam.yaw) * 0.15
    rig.aimDir.set(-Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), -Math.cos(cam.yaw) * Math.cos(cam.pitch))
  } else {
    orbitOffset(rig.aimDir, cam.yaw, cam.pitch, dist).normalize()
    rig.aimFrom.copy(p.feet)
    rig.aimFrom.y += rig.pivotH + 0.15 * sh
    rig.aimFrom.addScaledVector(_right, (SHOULDER + 0.07 * rig.ads) * sh).addScaledVector(rig.aimDir, rig.arm)
    rig.aimDir.negate()
  }

  // hide his body only once the camera is (nearly) inside his head
  return isFpsMode() && rig.fp > 0.5
}
