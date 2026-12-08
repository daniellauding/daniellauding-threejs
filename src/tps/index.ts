import * as THREE from 'three'
import type { Character } from '../character'
import type { Interactable, InteractionManager } from '../interactable'
import type { Weapon } from '../weapon'
import type { PlayerState } from '../loop'
import { scene } from '../scene'
import { actionHooks, isAiming, isFpsMode, isLookAiming, getAltPitchOffset, cam } from '../input/keyboard'
import { MountSystem } from './mount'
import { Stable } from './stable'
import { motion, mountState } from './state'
import { initHud, setStamina, setVehicleHp } from './hud'
import { initVehicleFx, updateVehicleFx, vehicleHooks, vehicleWorld, vehicleHits, groundAt, vehicleTag } from './vehicleSim'
import { stepMovement, pressCrouch, lockSprint, moveDir, isTurning } from './locomotion'
import { updateCamera, rig } from './camera'
import { updateAimPoint, applyBodyAim } from './aim'
import { rotateWorld } from '../me/ik'
import { initSnapshot, getSnapshot, applySnapshot } from './snapshot'

/**
 * Third-person layer: Fortnite-style movement and camera over the existing WoW
 * orbit, sprint/slide/mantle, the mount, and a serialisable snapshot. src/loop.ts
 * calls the step functions in order; see ANIM.md for the state machine.
 */

interface TpsDeps {
  player: PlayerState
  character: Character
  interactions: InteractionManager
  state: { isSitting: boolean; isRiding: boolean; ridingItem: Interactable | null }
  weapon: Weapon
  say: (msg: string) => void
}

let d: TpsDeps
export let mount: MountSystem
/** Horses standing in the arena (G to ride) */
export let stable: Stable
const bones: Record<string, THREE.Object3D> = {}
const feet = new THREE.Vector3()

export function initTps(deps: TpsDeps) {
  d = deps
  initHud()
  mount = new MountSystem({
    scene,
    player: deps.player,
    character: deps.character,
    say: (m) => { if (m) deps.say(m) },
    busy: () => deps.state.isSitting || deps.state.isRiding,
  })
  stable = new Stable(scene, deps.interactions, mount)
  initVehicleFx(scene)
  vehicleHooks.player = deps.player
  vehicleHooks.say = deps.say
  initSnapshot({ player: deps.player, character: deps.character, weapon: deps.weapon, mount })

  actionHooks.crouch = () => pressCrouch()
  actionHooks.mount = () => mount.press()
  actionHooks.canAim = () => !mount.mounted
  // every shot (mouse, RT/RB, FIRE button) passes here first
  deps.weapon.gate = () => {
    if (mount.mounted) { mount.dismount(); return false }
    if (mount.casting) mount.interrupt()
    if (deps.player.isSprinting) { lockSprint(0.45); return false }
    lockSprint(0.5)
    return true
  }

  // Touch: MOUNT in the action bar (crouch/slide stay on keys and gamepad)
  const bar = document.getElementById('mobile-bar')
  const camBtn = document.getElementById('btn-camera')
  if (bar) {
    const btn = document.createElement('button')
    btn.className = 'bar-btn'
    btn.id = 'btn-mount'
    btn.setAttribute('aria-label', 'Summon or dismiss mount')
    btn.textContent = 'MOUNT'
    const go = (e: Event) => { e.preventDefault(); e.stopPropagation(); mount.press() }
    btn.addEventListener('touchstart', go)
    btn.addEventListener('mousedown', go)
    btn.addEventListener('click', (e) => e.stopPropagation())
    bar.insertBefore(btn, camBtn)
  }
}

/** Movement: input → velocity (before gravity and collisions) */
export function tpsMove(dt: number) {
  stepMovement(dt, { player: d.player, state: d.state, mount })
}

/** The mantle moves him itself: no gravity or collision push this frame */
export function tpsOwnsPosition() {
  return motion.phase === 'mantle'
}

const SIT = { command: '/sit', file: 'sit.glb', loop: true }
let sitRequested = false

/** Horizontal speed for the locomotion blend */
export function tpsAnimate(speed: number) {
  const { player, character } = d
  // the seated clip is the slide's and the mount's pose: load it once the rig is there
  if (!sitRequested && character.mixer) { sitRequested = true; void character.loadEmote(SIT) }
  if (mount.mounted) return // seated pose (locked emote)
  character.updateLocomotion({
    speed,
    grounded: player.isGrounded,
    crouch: player.isCrouching,
    sprint: player.isSprinting,
    prone: player.isProne,
    slide: motion.phase === 'slide',
    mantle: motion.phase === 'mantle',
    backwards: motion.backwards,
  })
}

/**
 * Facing: mounted = the horse's heading; classic mode / arrow keys as before;
 * otherwise along the velocity; the crosshair while aiming or just after a shot.
 */
export function tpsFacing() {
  const { player, weapon } = d
  if (mount.mounted || isTurning || motion.phase === 'mantle') return
  const vx = player.velocity.x, vz = player.velocity.z
  if (vx * vx + vz * vz > 1) player.facingYaw = Math.atan2(vx, vz)
  // starting off (or turning back through a standstill): the input, at once
  else if (moveDir.lengthSq() > 0.01) player.facingYaw = Math.atan2(moveDir.x, moveDir.z)
  // facing the crosshair (aiming, just fired, or the right-button zoom without the rifle);
  // the model turns there smoothly (character.setRotation)
  if (weapon.facesCamera() || isLookAiming()) player.facingYaw = cam.yaw + Math.PI
}

let slideK = 0
/** Model y offset: up on the saddle, or down on the ground in a slide */
export function tpsModelY() {
  return mount.mounted ? mount.riderOffset() : -0.42 * slideK
}

/** Horse, camera rig, aim point; returns whether his body should be hidden (first person) */
export function tpsCamera(dt: number, altYaw: number, speed: number) {
  const { player, weapon } = d
  mount.update(dt)
  stable.update(dt)
  updateVehicleFx(dt)
  feet.copy(player.position)
  const eye = mount.mounted ? mount.riderOffset() + 1.48 : player.height
  const hide = updateCamera(dt, {
    feet, eyeHeight: eye, altYaw, altPitch: getAltPitchOffset(),
    holdingRifle: weapon.holding,
    aiming: ((isAiming() && weapon.holding) || isLookAiming()) && !mount.mounted,
    sprinting: player.isSprinting,
    sliding: motion.phase === 'slide',
    mounted: mount.mounted,
    bob: 0,
    speed,
  })
  // what the centre of the screen points at (skip what lies between the camera and him)
  updateAimPoint(cam.thirdPerson ? Math.max(0, rig.arm - 0.3) : 0)
  weapon.aimPoint = motion.aimPoint
  return hide
}

/** After the mixer, before the rifle's IK: rider pose, strafe legs, aim offset */
export function tpsPose(dt: number) {
  const { player, character, weapon } = d
  if (!character.model) return
  if (!bones.Hips) character.model.traverse((o) => { if ((o as THREE.Bone).isBone) bones[o.name] = o })
  if (mount.mounted) { mount.poseRider(); return }
  slideK += ((motion.phase === 'slide' && character.currentState === 'slide' ? 1 : 0) - slideK) * Math.min(1, dt * 14)
  if (slideK > 0.01) poseSlide(character.model.rotation.y, slideK)
  if (isFpsMode()) { motion.hipYaw = 0; motion.backwards = false; return }
  applyBodyAim({
    model: character.model, bones,
    strafe: weapon.facesCamera(),
    raise: weapon.raiseAmount,
    velX: player.velocity.x, velZ: player.velocity.z,
    grounded: player.isGrounded,
    dt,
  })
}

const _q = new THREE.Quaternion()
const _l = new THREE.Vector3()
const THIGHS = ['LeftUpLeg', 'RightUpLeg'] as const
const KNEES = ['LeftLeg', 'RightLeg'] as const
/** Slide: lean the seated pose back, legs out along the ground */
function poseSlide(yaw: number, k: number) {
  _l.set(Math.cos(yaw), 0, -Math.sin(yaw)) // his left
  if (bones.Hips) rotateWorld(bones.Hips, _q.setFromAxisAngle(_l, -0.75 * k))
  for (const n of THIGHS) if (bones[n]) rotateWorld(bones[n], _q.setFromAxisAngle(_l, 0.95 * k))
  for (const n of KNEES) if (bones[n]) rotateWorld(bones[n], _q.setFromAxisAngle(_l, -0.9 * k))
  // chest back up a little: he looks where he slides
  if (bones.Spine01) rotateWorld(bones.Spine01, _q.setFromAxisAngle(_l, 0.35 * k))
}

/** HUD and the rifle's carry pose */
export function tpsHud(dt: number) {
  const { player, weapon } = d
  setStamina(motion.stamina, motion.exhausted)
  const v = mount.mounted ? vehicleWorld.driven : null
  const vs = v?.veh
  setVehicleHp(vs && v.ride ? v.ride.label : null, vs ? vs.hp / vs.max : 1, vs?.burning ? 'fire' : vs && vs.hp < vs.max * 0.5 ? 'smoke' : '')
  weapon.holstered = mount.mounted
  weapon.freeArms = motion.phase === 'mantle'
  weapon.sprintPose += ((player.isSprinting ? 1 : 0) - weapon.sprintPose) * Math.min(1, dt * 8)
}

/** Taking damage: interrupts the mount cast and knocks him off the mount */
export function damage() {
  if (mount.casting) mount.interrupt('Interrupted')
  if (mount.mounted) mount.dismount('* Knocked off the mount')
}

/** Small API for QA and a future multiplayer layer (window.__game.tps) */
export const tpsApi = {
  motion, mountState, rig, vehicles: { world: vehicleWorld, hits: vehicleHits, hooks: vehicleHooks, groundAt, tag: vehicleTag },
  get mount() { return mount },
  get stable() { return stable },
  getSnapshot, applySnapshot, damage,
}
