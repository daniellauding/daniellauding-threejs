import * as THREE from 'three'
import { collidables } from '../scene'
import { mapHooks } from '../maps/hooks'
import type { Interactable } from '../interactable'
import { rotateWorld } from '../me/ik'
import { motion } from './state'
import { rig } from './camera'

/**
 * Aim: the world point under the screen centre (what the shot hits), and the
 * body turned towards it after the mixer:
 *  - strafing (facing the crosshair while moving sideways or back): the hips and
 *    legs turn towards the velocity, the spine turns back by the same amount so the
 *    chest still faces the aim (yaw-limited);
 *  - aim offset: the spine pitches up/down towards the aim point.
 */

const AIM_FAR = 80
/** Most the legs turn away from the chest while strafing (≈ 63°) */
const HIP_YAW_MAX = 1.1
/** Most the spine pitches for the aim offset */
const PITCH_MAX = 0.65

const UP = new THREE.Vector3(0, 1, 0)
const SPINE = ['Spine02', 'Spine01', 'Spine'] as const
const _ray = new THREE.Ray()
const _hit = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _left = new THREE.Vector3()
const _chest = new THREE.Vector3()

/**
 * Cheap and allocation-free: the crosshair ray against the cached collision boxes
 * and the floor. The rifle's own shot still raycasts the real meshes (src/weapon),
 * from the same ray, so both agree on the line.
 * `skipNear`: ignore anything closer to the camera than the player (between the
 * camera and him).
 */
export function updateAimPoint(skipNear: number) {
  // the view without the Alt free look (src/tps/camera.ts), so looking around does not move the aim
  _ray.origin.copy(rig.aimFrom)
  _ray.direction.copy(rig.aimDir)
  let best = AIM_FAR
  for (const c of collidables) {
    const it = c.obj.userData.skipWhenActive as Interactable | undefined
    if (it && it.isActive) continue
    if (!_ray.intersectBox(c.box, _hit)) continue
    const d = _hit.distanceTo(_ray.origin)
    if (d > skipNear && d < best) best = d
  }
  // a map's terrain: the ray against the hills
  if (mapHooks.groundHit) {
    const d = mapHooks.groundHit(_ray.origin, _ray.direction, best)
    if (d > skipNear && d < best) best = d
  } else if (_ray.direction.y < -1e-4) {
    // floor (y = 0; not over a hole in a map's ground, nor seen from below it)
    const d = -_ray.origin.y / _ray.direction.y
    const hole = mapHooks.floorAt && d > 0 && mapHooks.floorAt(_ray.origin.x + _ray.direction.x * d, 0, _ray.origin.z + _ray.direction.z * d) < -0.01
    if (d > skipNear && d < best && !hole) best = d
  }
  motion.aimPoint.copy(_ray.origin).addScaledVector(_ray.direction, best)
  return motion.aimPoint
}

export interface BodyAimInput {
  model: THREE.Object3D | null
  bones: Record<string, THREE.Object3D>
  /** facing the crosshair (aiming or just fired) */
  strafe: boolean
  /** rifle raised 0..1 (pitch offset strength) */
  raise: number
  velX: number
  velZ: number
  grounded: boolean
  dt: number
}

/** Hips toward velocity while strafing, spine toward the aim pitch. Call after the mixer. */
export function applyBodyAim(p: BodyAimInput) {
  const { model, bones } = p
  if (!model || !bones.Hips) return
  const yaw = model.rotation.y
  const speed = Math.hypot(p.velX, p.velZ)

  // --- legs toward velocity while the chest faces the aim
  let want = 0
  let back = false
  if (p.strafe && p.grounded && speed > 0.6) {
    let rel = Math.atan2(p.velX, p.velZ) - yaw
    while (rel > Math.PI) rel -= Math.PI * 2
    while (rel < -Math.PI) rel += Math.PI * 2
    // moving backwards: legs face the other way and walk in reverse
    if (Math.abs(rel) > 1.95) {
      back = true
      rel += rel > 0 ? -Math.PI : Math.PI
    }
    want = THREE.MathUtils.clamp(rel, -HIP_YAW_MAX, HIP_YAW_MAX)
  }
  motion.backwards = back
  motion.hipYaw += (want - motion.hipYaw) * Math.min(1, p.dt * 10)
  const spine = bones.Spine02 // first bone above the hips (src/clips.ts)
  if (Math.abs(motion.hipYaw) > 0.002 && spine) {
    rotateWorld(bones.Hips, _q.setFromAxisAngle(UP, motion.hipYaw))
    rotateWorld(spine, _q.setFromAxisAngle(UP, -motion.hipYaw))
  }

  // --- aim offset: pitch the spine toward the aim point (shared over three bones)
  if (p.raise > 0.01 && bones.Spine) {
    bones.Spine.getWorldPosition(_chest)
    const dx = motion.aimPoint.x - _chest.x
    const dz = motion.aimPoint.z - _chest.z
    const pitch = THREE.MathUtils.clamp(Math.atan2(motion.aimPoint.y - _chest.y, Math.hypot(dx, dz)), -PITCH_MAX, PITCH_MAX)
    motion.aimPitch = pitch
    _left.set(Math.cos(yaw), 0, -Math.sin(yaw)) // his left; a negative turn round it lifts the chest
    const share = pitch * p.raise / 3
    for (const name of SPINE) {
      const b = bones[name]
      if (b) rotateWorld(b, _q.setFromAxisAngle(_left, -share))
    }
  }
}
