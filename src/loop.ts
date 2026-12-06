import * as THREE from 'three'
import type { Character } from './character'
import type { Interactable, InteractionManager } from './interactable'
import {
  WORLD_RADIUS, TURN_SPEED, GROUND_FRICTION, COLLISION_DAMP,
} from './constants'
import { scene, camera, renderer, sceneObjects, collidables } from './scene'
import { updateBubblePosition } from './ui/chat'
import {
  keys, cam, isClassicMode, isFpsMode, isBothMouseDown, isAiming, getAltYawOffset,
} from './input/keyboard'
import { joystick } from './input/touch'
import { pollGamepad } from './input/gamepad'
import { animateWater, type EnvironmentType } from './environment'
import { updateProps } from './props'
import type { Weapon } from './weapon'

export interface PlayerState {
  position: THREE.Vector3
  velocity: THREE.Vector3
  facingYaw: number
  height: number
  speed: number
  sprintMultiplier: number
  crouchHeight: number
  standHeight: number
  jumpForce: number
  gravity: number
  isGrounded: boolean
  isCrouching: boolean
  isSprinting: boolean
  isProne: boolean
  proneHeight: number
}

interface LoopDeps {
  player: PlayerState
  character: Character
  interactions: InteractionManager
  state: { isSitting: boolean; isRiding: boolean; ridingItem: Interactable | null }
  env: { currentEnv: EnvironmentType; waterMesh: THREE.Mesh | null }
  weapon: Weapon
}

let deps: LoopDeps

// Weapon crosshair overlay (only written to DOM on change)
const weaponCrosshair = document.createElement('div')
weaponCrosshair.id = 'weapon-crosshair'
weaponCrosshair.setAttribute('aria-hidden', 'true')
let lastCrosshairClass = ''

export function initLoop(d: LoopDeps) {
  deps = d
  document.body.appendChild(weaponCrosshair)
}

// --- Update loop ---
const clock = new THREE.Clock()

// Scratch vectors reused every frame (zero allocations inside update)
const camForward = new THREE.Vector3()
const camRight = new THREE.Vector3()
const facingForward = new THREE.Vector3()
const facingRight = new THREE.Vector3()
const moveDir = new THREE.Vector3()
const eyePos = new THREE.Vector3()
const camOffset = new THREE.Vector3()
const lookDir = new THREE.Vector3()
const lookTarget = new THREE.Vector3()

let bodyHidden = false
/** 0 → 1: third-person camera eases over the right shoulder while the rifle is held */
let overShoulder = 0
function setBodyHidden(model: THREE.Object3D, hide: boolean) {
  if (hide === bodyHidden) return
  bodyHidden = hide
  model.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh) return
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      // no colour, no depth: invisible to the camera; the shadow map still renders it
      m.colorWrite = !hide
      m.depthWrite = !hide
    }
  })
}

// Skateboard ride state (smoothed lean/pitch)
let boardLean = 0
let boardPitch = 0
let prevBoardYaw = 0

function update(delta: number) {
  const { player, character, interactions, state, env, weapon } = deps

  // Gamepad polling
  pollGamepad()

  // Sprint, crouch & prone
  player.isSprinting = keys['ShiftLeft'] || keys['ShiftRight'] || keys['GamepadSprint'] || keys['VirtualSprint']
  const wantsCrouch = keys['ControlLeft'] || keys['ControlRight']

  if (player.isProne) {
    player.height = player.proneHeight
  } else if (wantsCrouch && !player.isCrouching) {
    player.isCrouching = true
    player.height = player.crouchHeight
  } else if (!wantsCrouch && player.isCrouching) {
    player.isCrouching = false
    player.height = player.standHeight
  }

  // Cancel prone if moving
  if (player.isProne && (keys['KeyW'] || keys['KeyS'] || keys['KeyA'] || keys['KeyD'] || keys['Space'] || keys['GamepadA'] || joystick.active)) {
    player.isProne = false
    player.height = player.standHeight
  }

  // Movement relative to CAMERA direction (WoW-style)
  // Can't move while sitting
  if (state.isSitting) {
    player.velocity.set(0, 0, 0)
  }

  // Ride speed boost
  const rideMultiplier = state.isRiding && state.ridingItem?.config.speedMultiplier ? state.ridingItem.config.speedMultiplier : 1
  const moveSpeed = player.speed * (player.isSprinting ? player.sprintMultiplier : 1) * (player.isCrouching ? 0.5 : 1) * rideMultiplier
  // Camera is at offset (sin(yaw), _, cos(yaw)) from player.
  // "Forward" = away from camera = opposite of offset direction.
  camForward.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw))
  camRight.set(-camForward.z, 0, camForward.x)

  // Arrow left/right = rotate whole body + direction (WoW turn keys)
  const turnSpeed = TURN_SPEED
  let isTurning = false
  if (keys['ArrowLeft']) { player.facingYaw += turnSpeed * delta; isTurning = true }
  if (keys['ArrowRight']) { player.facingYaw -= turnSpeed * delta; isTurning = true }

  // Arrow up/down = move in character facing direction
  facingForward.set(Math.sin(player.facingYaw), 0, Math.cos(player.facingYaw))

  // In classic mode, WASD uses character facing direction. In free mode, uses camera.
  const fwd = isClassicMode() ? facingForward : camForward
  const rgt = isClassicMode()
    ? facingRight.set(-facingForward.z, 0, facingForward.x)
    : camRight

  moveDir.set(0, 0, 0)
  if (keys['KeyW'] || isBothMouseDown()) moveDir.add(fwd)
  if (keys['KeyS']) moveDir.sub(fwd)
  if (keys['KeyA']) moveDir.sub(rgt)
  if (keys['KeyD']) moveDir.add(rgt)
  if (keys['ArrowUp']) moveDir.add(facingForward)
  if (keys['ArrowDown']) moveDir.sub(facingForward)

  // Mobile joystick input
  if (joystick.active) {
    moveDir.addScaledVector(camForward, -joystick.y)
    moveDir.addScaledVector(camRight, joystick.x)
  }

  if (moveDir.lengthSq() > 0) {
    moveDir.normalize()
    player.velocity.x = moveDir.x * moveSpeed
    player.velocity.z = moveDir.z * moveSpeed
  } else {
    player.velocity.x *= GROUND_FRICTION
    player.velocity.z *= GROUND_FRICTION
  }

  // Jump
  if ((keys['Space'] || keys['GamepadA']) && player.isGrounded && !state.isSitting) {
    player.velocity.y = player.jumpForce
    player.isGrounded = false
  }

  // Gravity
  player.velocity.y += player.gravity * delta

  // Apply velocity
  player.position.x += player.velocity.x * delta
  player.position.z += player.velocity.z * delta
  player.position.y += player.velocity.y * delta

  // Ground collision (riding = elevated on board, sitting = seat offset)
  const groundLevel = state.isRiding
    ? (state.ridingItem?.config.rideHeight ?? 0)
    : state.isSitting
      ? (interactions.activeItem?.config.sitOffsetY ?? 0)
      : 0
  if (player.position.y <= groundLevel) {
    player.position.y = groundLevel
    player.velocity.y = 0
    player.isGrounded = true
  }

  // World boundary (keep on ground plane)
  const worldRadius = WORLD_RADIUS
  const distFromCenter = Math.sqrt(player.position.x ** 2 + player.position.z ** 2)
  if (distFromCenter > worldRadius) {
    const angle = Math.atan2(player.position.x, player.position.z)
    player.position.x = Math.sin(angle) * worldRadius
    player.position.z = Math.cos(angle) * worldRadius
    player.velocity.x = 0
    player.velocity.z = 0
  }

  // Object collision (decorative + interactable objects) — cached registry, zero allocations
  const playerRadius = 0.5
  for (const c of collidables) {
    // Skip items currently in use (held rifle, ridden board, occupied chair)
    const it = c.obj.userData.skipWhenActive as Interactable | undefined
    if (it && it.isActive) continue

    // Stand on top (y-axis collision): player above object and within its XZ bounds
    const inX = player.position.x > c.box.min.x - 0.3 && player.position.x < c.box.max.x + 0.3
    const inZ = player.position.z > c.box.min.z - 0.3 && player.position.z < c.box.max.z + 0.3
    const aboveTop = player.position.y >= c.box.max.y - 0.3 && player.position.y <= c.box.max.y + 1
    const fallingOnto = player.velocity.y <= 0

    if (inX && inZ && aboveTop && fallingOnto) {
      player.position.y = c.box.max.y
      player.velocity.y = 0
      player.isGrounded = true
      continue // standing on top — don't push the player off
    }

    // XZ radial push-out
    const dx = player.position.x - c.center.x
    const dz = player.position.z - c.center.z
    const dist = Math.sqrt(dx * dx + dz * dz)
    const minDist = playerRadius + c.radius

    if (dist < minDist && dist > 0) {
      // Push player out
      player.position.x += (dx / dist) * (minDist - dist)
      player.position.z += (dz / dist) * (minDist - dist)
      // Kill velocity in collision direction
      player.velocity.x *= COLLISION_DAMP
      player.velocity.z *= COLLISION_DAMP
    }
  }

  // Loose props: fall, roll, get kicked
  updateProps(delta, player.position, player.velocity)

  // Update character model
  const horizontalSpeed = Math.sqrt(player.velocity.x ** 2 + player.velocity.z ** 2)
  character.setPosition(player.position.x, player.position.y, player.position.z)
  character.updateFromMovement(horizontalSpeed, player.isGrounded, player.isCrouching, player.isSprinting, player.isProne)

  // Character faces movement direction, or turns with arrow keys
  if (moveDir.lengthSq() > 0.01 && !isTurning) {
    player.facingYaw = Math.atan2(moveDir.x, moveDir.z)
  }
  // Rifle raised in third person: he turns to the crosshair (strafing while aiming)
  if (weapon.facesCamera()) player.facingYaw = cam.yaw + Math.PI
  // Always apply rotation (arrow keys change facingYaw directly)
  character.setRotation(player.facingYaw, delta)

  character.update(delta)

  // FPS mode: character faces where camera looks, show partial model (hands/arms)
  if (isFpsMode()) {
    player.facingYaw = cam.yaw + Math.PI
    character.setRotation(player.facingYaw, delta)
  }

  // Show/hide model - in FPS show body (camera clips through head naturally)
  if (character.model) {
    character.model.visible = isFpsMode() || cam.thirdPerson
    // FPS as in games: his own body is not drawn (from inside it you only see the
    // hood and the neck), but it still casts its shadow on the floor; the held
    // rifle is swapped for a viewmodel on the camera (src/weapon)
    setBodyHidden(character.model, isFpsMode())
  }

  // Camera orbits around player (WoW-style: independent of character facing)
  cam.currentDistance += (cam.distance - cam.currentDistance) * 5 * delta

  eyePos.set(
    player.position.x,
    player.position.y + player.height,
    player.position.z
  )

  if (cam.thirdPerson) {
    const sign = cam.frontView ? -1 : 1
    const effectiveYaw = cam.yaw + getAltYawOffset()
    // Rifle held: over the right shoulder and lower, so the screen centre (where
    // the shot goes) is beside his head and roughly level, not on top of it
    const wantShoulder = weapon.holding && !cam.frontView ? 1 : 0
    overShoulder += (wantShoulder - overShoulder) * Math.min(1, delta * 6)
    camOffset.set(
      sign * Math.sin(effectiveYaw) * Math.cos(cam.pitch) * cam.currentDistance,
      Math.sin(cam.pitch) * cam.currentDistance + player.height * (0.5 - 0.4 * overShoulder),
      sign * Math.cos(effectiveYaw) * Math.cos(cam.pitch) * cam.currentDistance
    )
    lookTarget.copy(eyePos).addScaledVector(camRight, 0.55 * overShoulder)
    lookTarget.y += 0.15 * overShoulder
    camera.position.copy(lookTarget).add(camOffset)
    camera.position.y = Math.max(0.3, camera.position.y)
    camera.lookAt(lookTarget)
  } else {
    // First person / FPS: camera at eye level
    const fpsYaw = cam.yaw + getAltYawOffset() // Alt = look around freely in FPS
    camera.position.copy(eyePos)
    // Slight forward offset so you can see your own hands/body below
    lookDir.set(-Math.sin(fpsYaw), 0, -Math.cos(fpsYaw))
    camera.position.addScaledVector(lookDir, 0.15)

    lookDir.set(
      -Math.sin(fpsYaw) * Math.cos(cam.pitch),
      Math.sin(cam.pitch),
      -Math.cos(fpsYaw) * Math.cos(cam.pitch)
    )
    camera.lookAt(lookTarget.copy(camera.position).add(lookDir))
  }

  // Rotate decorative objects
  for (const obj of sceneObjects) {
    obj.rotation.y += delta * 0.3
  }

  updateBubblePosition()

  // Update interactions (proximity prompts)
  interactions.update(player.position)

  // Update held/ridden objects to follow player in world space
  if (state.isRiding && state.ridingItem?.model) {
    const rideModel = state.ridingItem.model
    const rideH = state.ridingItem.config.rideHeight ?? 0

    // Board under the player's feet — follows jumps (ollie) too
    rideModel.position.set(player.position.x, Math.max(player.position.y - rideH, 0), player.position.z)

    // Lean into turns (yaw change rate) + nose up while airborne
    const yawRate = (player.facingYaw - prevBoardYaw) / Math.max(delta, 0.0001)
    prevBoardYaw = player.facingYaw
    const targetLean = THREE.MathUtils.clamp(yawRate * 0.1, -0.3, 0.3)
    boardLean += (targetLean - boardLean) * Math.min(10 * delta, 1)
    const targetPitch = player.isGrounded ? 0 : -0.25
    boardPitch += (targetPitch - boardPitch) * Math.min(12 * delta, 1)
    rideModel.rotation.set(boardPitch, player.facingYaw, boardLean)

    // Spin only the wheels, around their axles
    const wheels = rideModel.userData.wheels as THREE.Mesh[] | undefined
    if (wheels && horizontalSpeed > 0.5) {
      for (const wheel of wheels) wheel.rotation.x += delta * horizontalSpeed * 8
    }
  }

  // Rifle: pose + arm IK (third person) or viewmodel (FPS), shots, targets
  weapon.update(delta)

  // Weapon crosshair (only write to DOM on change)
  const holdingWeapon = interactions.activeItem?.config.type === 'hold' && !interactions.activeItem.config.carry
  const crosshairClass = holdingWeapon ? (isAiming() ? 'active aiming' : 'active') : ''
  if (crosshairClass !== lastCrosshairClass) {
    weaponCrosshair.className = crosshairClass
    lastCrosshairClass = crosshairClass
  }

  // Animate water if in beach env
  if (env.waterMesh && env.currentEnv === 'beach') {
    animateWater(env.waterMesh, clock.elapsedTime)
  }
}

function animate() {
  requestAnimationFrame(animate)
  const delta = Math.min(clock.getDelta(), 0.1)
  update(delta)
  renderer.render(scene, camera)
}

export function startLoop() {
  animate()
}
