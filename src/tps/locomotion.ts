import * as THREE from 'three'
import { collidables } from '../scene'
import type { Interactable } from '../interactable'
import { keys, cam, isClassicMode, isBothMouseDown, isAiming, takeCrouchPress } from '../input/keyboard'
import { joystick } from '../input/touch'
import { TURN_SPEED } from '../constants'
import type { PlayerState } from '../loop'
import {
  motion, STAMINA_DRAIN, STAMINA_REGEN, STAMINA_DELAY, STAMINA_RECOVER, GROUND_ACCEL, AIR_ACCEL, CARRY_ACCEL, ADS_SPEED,
  SLIDE_SPEED, SLIDE_FRICTION, SLIDE_TIME, SLIDE_END_SPEED, SLIDE_MIN_SPEED, COYOTE_TIME, JUMP_BUFFER,
  MANTLE_MIN, MANTLE_MAX, MANTLE_REACH,
} from './state'
import type { MountSystem } from './mount'

/**
 * Player movement (camera-relative WASD / left stick), stamina sprint, crouch and
 * slide, jump with coyote time and buffering, mantle. Mounted movement is handed to
 * MountSystem. The loop (src/loop.ts) then applies gravity-free position limits:
 * floor, world edge, collisions.
 */

export interface LocoDeps {
  player: PlayerState
  state: { isSitting: boolean; isRiding: boolean; ridingItem: Interactable | null }
  mount: MountSystem
}

/** Forward ray heights above the feet for the ledge test: knee and waist */
const LEDGE_RAYS = [0.35, 0.9] as const

// scratch
const camForward = new THREE.Vector3()
const camRight = new THREE.Vector3()
const facingForward = new THREE.Vector3()
const facingRight = new THREE.Vector3()
export const moveDir = new THREE.Vector3()
const _ray = new THREE.Ray()
const _hit = new THREE.Vector3()
const _land = new THREE.Vector3()
const _dir = new THREE.Vector3()

/** Arrow-key turning this frame (the facing follows the keys, not the velocity) */
export let isTurning = false
/** Movement input this frame: 0..1 */
export let inputAmount = 0
let crouchPressed = false

/** C / R3 crouch press (from actionHooks) */
export function pressCrouch() {
  crouchPressed = true
}

/** Stop a sprint for a moment (a shot or ADS asked for it) */
export function lockSprint(t = 0.4) {
  motion.sprintLock = Math.max(motion.sprintLock, t)
}

/**
 * A ledge in front: rays at knee and waist height (and the chest for clearance)
 * against the collision boxes. Returns the landing point in _land, or false.
 */
function findLedge(player: PlayerState, dir: THREE.Vector3, maxRise: number): boolean {
  let bestD = Infinity
  let top = 0
  let bestBox: THREE.Box3 | null = null
  for (const h of LEDGE_RAYS) {
    _ray.origin.set(player.position.x, player.position.y + h, player.position.z)
    _ray.direction.copy(dir)
    for (const c of collidables) {
      const it = c.obj.userData.skipWhenActive as Interactable | undefined
      if (it && it.isActive) continue
      if (c.box.max.y - player.position.y < MANTLE_MIN) continue
      if (!_ray.intersectBox(c.box, _hit)) continue
      const d = Math.hypot(_hit.x - player.position.x, _hit.z - player.position.z)
      if (d > MANTLE_REACH || d >= bestD) continue
      bestD = d
      top = c.box.max.y
      bestBox = c.box
      _land.copy(_hit)
    }
  }
  if (!bestBox) return false
  const rise = top - player.position.y
  if (rise < MANTLE_MIN || rise > maxRise) return false
  // onto the top, a little in from the edge, kept inside the box
  _land.addScaledVector(dir, 0.4)
  const m = 0.18
  _land.x = bestBox.max.x - bestBox.min.x > 2 * m ? THREE.MathUtils.clamp(_land.x, bestBox.min.x + m, bestBox.max.x - m) : (bestBox.min.x + bestBox.max.x) / 2
  _land.z = bestBox.max.z - bestBox.min.z > 2 * m ? THREE.MathUtils.clamp(_land.z, bestBox.min.z + m, bestBox.max.z - m) : (bestBox.min.z + bestBox.max.z) / 2
  _land.y = top
  // chest-high clearance: nothing else over the landing spot up to head height
  for (const c of collidables) {
    if (c.box === bestBox) continue
    const it = c.obj.userData.skipWhenActive as Interactable | undefined
    if (it && it.isActive) continue
    if (_land.x > c.box.min.x - 0.25 && _land.x < c.box.max.x + 0.25 && _land.z > c.box.min.z - 0.25 && _land.z < c.box.max.z + 0.25 &&
      c.box.max.y > top + 0.05 && c.box.min.y < top + 1.6) return false
  }
  return true
}

function startMantle(player: PlayerState) {
  const m = motion.mantle
  m.from.copy(player.position)
  m.to.copy(_land)
  m.t = 0
  m.dur = 0.26 + 0.12 * (m.to.y - m.from.y)
  motion.phase = 'mantle'
  motion.jumpBuffer = 0
  motion.coyote = 0
  player.velocity.set(0, 0, 0)
  player.isGrounded = false
}

/** Mantle in progress: up first, then forward onto the ledge */
function stepMantle(player: PlayerState, dt: number) {
  const m = motion.mantle
  m.t += dt
  const k = Math.min(1, m.t / m.dur)
  const up = 1 - Math.pow(1 - Math.min(1, k / 0.6), 2)
  const fw = THREE.MathUtils.smoothstep(k, 0.3, 1)
  player.position.x = THREE.MathUtils.lerp(m.from.x, m.to.x, fw)
  player.position.z = THREE.MathUtils.lerp(m.from.z, m.to.z, fw)
  player.position.y = THREE.MathUtils.lerp(m.from.y, m.to.y + 0.04, up)
  if (k >= 1) {
    player.position.copy(m.to)
    _dir.subVectors(m.to, m.from).setY(0).normalize()
    player.velocity.set(_dir.x * 2, 0, _dir.z * 2)
    player.isGrounded = true
    motion.phase = 'ground'
  }
}

/** One frame of movement input → velocity (and the mantle's position) */
export function stepMovement(dt: number, d: LocoDeps) {
  const { player, state, mount } = d
  const mounted = mount.mounted

  // --- input
  camForward.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw))
  camRight.set(-camForward.z, 0, camForward.x)
  isTurning = false
  if (keys['ArrowLeft']) { player.facingYaw += TURN_SPEED * dt; isTurning = true }
  if (keys['ArrowRight']) { player.facingYaw -= TURN_SPEED * dt; isTurning = true }
  facingForward.set(Math.sin(player.facingYaw), 0, Math.cos(player.facingYaw))
  const fwd = isClassicMode() ? facingForward : camForward
  const rgt = isClassicMode() ? facingRight.set(-facingForward.z, 0, facingForward.x) : camRight
  moveDir.set(0, 0, 0)
  if (keys['KeyW'] || isBothMouseDown()) moveDir.add(fwd)
  if (keys['KeyS']) moveDir.sub(fwd)
  if (keys['KeyA']) moveDir.sub(rgt)
  if (keys['KeyD']) moveDir.add(rgt)
  if (keys['ArrowUp']) moveDir.add(facingForward)
  if (keys['ArrowDown']) moveDir.sub(facingForward)
  if (joystick.active) {
    moveDir.addScaledVector(camForward, -joystick.y)
    moveDir.addScaledVector(camRight, joystick.x)
  }
  inputAmount = Math.min(1, moveDir.length())
  if (inputAmount > 0) moveDir.normalize()

  const jumpHeld = !!(keys['Space'] || keys['GamepadA'])
  const jumpPressed = jumpHeld && !motion.prevJump
  motion.prevJump = jumpHeld
  const ctrlPress = takeCrouchPress() // Ctrl crouches while held; its press can start a slide
  const togglePress = crouchPressed // C / R3 toggle
  crouchPressed = false

  // --- mount cast: moving or jumping interrupts it
  if (mount.casting) mount.stepCast(dt, inputAmount > 0.1 || jumpPressed || !player.isGrounded)

  // --- crouch press: dismount, slide, or toggle crouch
  const horiz = Math.hypot(player.velocity.x, player.velocity.z)
  if (ctrlPress || togglePress) {
    if (mounted) mount.dismount()
    else if (player.isSprinting && player.isGrounded && horiz >= SLIDE_MIN_SPEED && motion.phase !== 'slide') {
      motion.phase = 'slide'
      motion.slideT = 0
      motion.slideDir.set(player.velocity.x, 0, player.velocity.z).normalize()
      const s = Math.max(horiz, SLIDE_SPEED)
      player.velocity.x = motion.slideDir.x * s
      player.velocity.z = motion.slideDir.z * s
      // he comes out of the slide crouched (C stands him up), unless it was a held Ctrl
      motion.crouchToggle = togglePress
    } else if (motion.phase === 'slide') {
      if (togglePress) { motion.phase = 'ground'; motion.crouchToggle = false }
    } else if (togglePress) motion.crouchToggle = !motion.crouchToggle
  }

  // --- stance
  const sliding = motion.phase === 'slide'
  const wantsCrouch = !mounted && (motion.crouchToggle || keys['ControlLeft'] || keys['ControlRight'] || sliding)
  if (player.isProne) {
    player.height = player.proneHeight
  } else if (wantsCrouch && !player.isCrouching) {
    player.isCrouching = true
    player.height = player.crouchHeight
  } else if (!wantsCrouch && player.isCrouching) {
    player.isCrouching = false
    player.height = player.standHeight
  }
  // moving or jumping gets him up from prone
  if (player.isProne && (keys['KeyW'] || keys['KeyS'] || keys['KeyA'] || keys['KeyD'] || jumpHeld || joystick.active)) {
    player.isProne = false
    player.height = player.standHeight
  }

  // --- sprint + stamina
  if (motion.sprintLock > 0) motion.sprintLock -= dt
  const wantsSprint = !!(keys['ShiftLeft'] || keys['ShiftRight'] || keys['GamepadSprint'] || keys['VirtualSprint'])
  if (motion.exhausted && motion.stamina >= STAMINA_RECOVER) motion.exhausted = false
  const sprint = wantsSprint && inputAmount > 0.1 && !player.isCrouching && !player.isProne && !isAiming() &&
    !motion.exhausted && motion.sprintLock <= 0 && !mounted && !sliding && !state.isSitting
  player.isSprinting = sprint
  if (sprint) {
    motion.stamina = Math.max(0, motion.stamina - STAMINA_DRAIN * dt)
    motion.staminaDelay = STAMINA_DELAY
    if (motion.stamina <= 0) motion.exhausted = true
  } else if (motion.staminaDelay > 0) motion.staminaDelay -= dt
  else motion.stamina = Math.min(1, motion.stamina + STAMINA_REGEN * dt)

  if (state.isSitting) player.velocity.set(0, 0, 0)

  // --- mantle in progress: it owns the position
  if (motion.phase === 'mantle') {
    stepMantle(player, dt)
    return
  }

  // --- horizontal velocity
  if (mounted) {
    mount.stepRide(dt, moveDir, inputAmount)
  } else if (sliding) {
    motion.slideT += dt
    // steer a little toward the input
    if (inputAmount > 0.1) {
      motion.slideDir.lerp(moveDir, Math.min(1, dt * 1.5)).setY(0).normalize()
    }
    const s = Math.max(0, Math.hypot(player.velocity.x, player.velocity.z) - SLIDE_FRICTION * dt)
    player.velocity.x = motion.slideDir.x * s
    player.velocity.z = motion.slideDir.z * s
    if (motion.slideT >= SLIDE_TIME || s <= SLIDE_END_SPEED || !player.isGrounded) motion.phase = player.isGrounded ? 'ground' : 'air'
  } else if (!state.isSitting) {
    const rideMultiplier = state.isRiding && state.ridingItem?.config.speedMultiplier ? state.ridingItem.config.speedMultiplier : 1
    const speed = player.speed * (sprint ? player.sprintMultiplier : 1) * (player.isCrouching ? 0.5 : 1) *
      (isAiming() ? ADS_SPEED : 1) * rideMultiplier
    const tx = moveDir.x * speed * inputAmount
    const tz = moveDir.z * speed * inputAmount
    if (motion.carryT > 0) motion.carryT -= dt
    const grip = player.isGrounded ? (motion.carryT > 0 ? CARRY_ACCEL : GROUND_ACCEL) : AIR_ACCEL
    const k = 1 - Math.exp(-grip * dt)
    // in the air with no input he keeps his momentum (a dismount or slide-jump carries on)
    if (player.isGrounded || inputAmount > 0) {
      player.velocity.x += (tx - player.velocity.x) * k
      player.velocity.z += (tz - player.velocity.z) * k
    }
  }

  // --- jump: buffered press, coyote time after leaving an edge; mantle when a ledge is in reach
  // (the buffer counts down after the check, so a press survives into the frame he lands in)
  if (jumpPressed) motion.jumpBuffer = JUMP_BUFFER
  if (player.isGrounded) motion.coyote = COYOTE_TIME
  else if (motion.coyote > 0) motion.coyote -= dt

  if (motion.jumpBuffer > 0 && !state.isSitting) {
    if (!mounted && inputAmount > 0.1 && findLedge(player, moveDir, MANTLE_MAX)) {
      startMantle(player)
      return
    }
    if (player.isGrounded || motion.coyote > 0) {
      player.velocity.y = player.jumpForce
      player.isGrounded = false
      motion.coyote = 0
      motion.jumpBuffer = 0
      // jumping stands him up (a slide-jump keeps the slide's speed)
      if (motion.phase === 'slide') motion.phase = 'air'
      motion.crouchToggle = false
    }
  }
  if (!jumpPressed && motion.jumpBuffer > 0) motion.jumpBuffer -= dt
  // in the air, pushing into a ledge at chest height: climb it
  if (!player.isGrounded && !mounted && inputAmount > 0.1 && player.velocity.y < 4 && findLedge(player, moveDir, 1.5)) {
    startMantle(player)
    return
  }

  if (motion.phase !== 'slide' && !mounted) motion.phase = player.isGrounded ? 'ground' : 'air'
}

