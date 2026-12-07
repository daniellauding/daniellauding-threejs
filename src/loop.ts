import * as THREE from 'three'
import type { Character } from './character'
import type { Interactable, InteractionManager } from './interactable'
import { WORLD_RADIUS, COLLISION_DAMP } from './constants'
import { scene, camera, renderer, sceneObjects, collidables } from './scene'
import { updateBubblePosition } from './ui/chat'
import { cam, isFpsMode, isAiming, getAltYawOffset } from './input/keyboard'
import {
  tpsMove, tpsOwnsPosition, tpsModelY, tpsAnimate, tpsFacing, tpsCamera, tpsPose, tpsHud, tpsApi,
} from './tps'
import { pollGamepad } from './input/gamepad'
import { animateWater, type EnvironmentType } from './environment'
import { updateProps } from './props'
import type { Weapon } from './weapon'
import { mapHooks } from './maps/hooks'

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

/** Called every frame after the update, before the render (src/env: weather) */
export const frameHooks: Array<(delta: number) => void> = []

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

/** Nothing to push against while the mantle moves him */
const NO_COLLIDABLES: typeof collidables = []

let bodyHidden = false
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

  // Movement (src/tps): camera-relative input → velocity; sprint/stamina, crouch,
  // slide, buffered/coyote jump, mantle, mount
  tpsMove(delta)
  const ownsPosition = tpsOwnsPosition() // mantling: it moves him itself

  if (!ownsPosition) {
    // Gravity
    player.velocity.y += player.gravity * delta

    // Apply velocity
    player.position.x += player.velocity.x * delta
    player.position.z += player.velocity.z * delta
    player.position.y += player.velocity.y * delta
    // grounded again only if the floor or a box top catches him this frame (coyote time needs this)
    player.isGrounded = false
  }

  // Ground collision (riding = elevated on board, sitting = seat offset); a map with an
  // underground (src/maps) has a lower floor in its rooms, everywhere else it is y = 0
  const floor = mapHooks.floorAt?.(player.position.x, player.position.y, player.position.z) ?? 0
  const groundLevel = floor + (state.isRiding
    ? (state.ridingItem?.config.rideHeight ?? 0)
    : state.isSitting
      ? (interactions.activeItem?.config.sitOffsetY ?? 0)
      : 0)
  if (player.position.y <= groundLevel) {
    player.position.y = groundLevel
    player.velocity.y = 0
    player.isGrounded = true
  }

  // World boundary (keep on ground plane)
  const worldRadius = WORLD_RADIUS
  const distFromCenter = Math.sqrt(player.position.x ** 2 + player.position.z ** 2)
  if (distFromCenter > worldRadius && !mapHooks.unbounded) {
    const angle = Math.atan2(player.position.x, player.position.z)
    player.position.x = Math.sin(angle) * worldRadius
    player.position.z = Math.cos(angle) * worldRadius
    player.velocity.x = 0
    player.velocity.z = 0
  }

  // Object collision (decorative + interactable objects) — cached registry, zero allocations
  const playerRadius = 0.5
  for (const c of ownsPosition ? NO_COLLIDABLES : collidables) {
    if (c.aabb) continue // map boxes: src/maps (mapHooks.step below)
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

  // A loaded map (src/maps): its boxes, water, jump pads, ladders, traps. Null on the playground.
  mapHooks.step?.(player, delta, ownsPosition)

  // Loose props: fall, roll, get kicked
  updateProps(delta, player.position, player.velocity)

  // Update character model (on the mount: up on the saddle)
  const horizontalSpeed = Math.sqrt(player.velocity.x ** 2 + player.velocity.z ** 2)
  character.setPosition(player.position.x, player.position.y + tpsModelY(), player.position.z)
  // blended locomotion (idle/walk/run, crouch, slide, jump/mantle) – see ANIM.md
  tpsAnimate(horizontalSpeed)

  // Facing: along the velocity (or the arrow keys); the crosshair while aiming/just fired
  tpsFacing()
  character.setRotation(player.facingYaw, delta)

  character.update(delta)

  // FPS mode: character faces where camera looks, show partial model (hands/arms)
  if (isFpsMode() && !tpsApi.mount.mounted) {
    player.facingYaw = cam.yaw + Math.PI
    character.setRotation(player.facingYaw, delta)
  }

  // Camera: WoW orbit + shoulder rig + spring arm + ADS/sprint FOV + first-person blend (src/tps/camera.ts)
  const hideBody = tpsCamera(delta, getAltYawOffset(), horizontalSpeed)

  // Show/hide model - in FPS show body (camera clips through head naturally)
  if (character.model) {
    character.model.visible = isFpsMode() || cam.thirdPerson
    // FPS as in games: his own body is not drawn (from inside it you only see the
    // hood and the neck), but it still casts its shadow on the floor; the held
    // rifle is swapped for a viewmodel on the camera (src/weapon)
    setBodyHidden(character.model, hideBody)
  }

  // After the mixer, before the rifle's IK: rider pose, strafe legs, aim offset
  tpsPose(delta)
  tpsHud(delta)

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

  for (const f of frameHooks) f(delta)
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
