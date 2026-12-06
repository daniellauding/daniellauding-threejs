import * as THREE from 'three'
import type { Character } from '../character'
import type { AnimationDef } from '../emotes'
import type { InteractionManager } from '../interactable'
import { canvas, scene, camera, sceneObjects } from '../scene'
import { addChatMessage, isChatActive } from '../ui/chat'

// --- Camera (WoW-style: mouse always controls camera, not character) ---
export const cam = {
  yaw: Math.PI,     // camera orbit yaw - start behind player
  pitch: 0.3,       // camera orbit pitch
  distance: 5,
  minDistance: 1.5,
  maxDistance: 30,
  currentDistance: 5,
  thirdPerson: true,
  frontView: false,  // V toggles
}

// --- Input ---
export const keys: Record<string, boolean> = {}
let classicMode = false // false = free camera, true = mouse steers character
let fpsMode = false     // F = toggle first-person FPS mode (FOV 90, locked behind)
let isRightMouseDown = false
let isLeftMouseDown = false
let bothMouseDown = false

let altFreelook = false
let altYawOffset = 0

let aiming = false

export function isClassicMode(): boolean {
  return classicMode
}

export function isFpsMode(): boolean {
  return fpsMode
}

export function isBothMouseDown(): boolean {
  return bothMouseDown
}

export function isAiming(): boolean {
  return aiming
}

export function getAltYawOffset(): number {
  return altYawOffset
}

// Reset aim state (e.g. when the held weapon is dropped)
export function cancelAim() {
  if (!aiming) return
  aiming = false
  camera.fov = fpsMode ? 90 : 60
  camera.updateProjectionMatrix()
}

export function toggleFpsMode() {
  fpsMode = !fpsMode
  classicMode = false
  if (fpsMode) {
    camera.fov = 90
    cam.distance = 0
    cam.currentDistance = 0
    cam.thirdPerson = false
    cam.pitch = 0 // look straight ahead
    // a wheel event is not a user gesture, so the lock can be refused; FPS stays and a click locks it
    Promise.resolve(canvas.requestPointerLock()).catch(() => {})
  } else {
    camera.fov = 60
    cam.distance = 5
    cam.thirdPerson = true
    clampThirdPersonPitch()
    if (document.pointerLockElement === canvas) document.exitPointerLock()
  }
  camera.updateProjectionMatrix()
  addChatMessage(fpsMode ? '* FPS mode (FOV 90, mouse aims)' : '* Free camera mode', 'system-msg')
}

// Cycle: Free → Classic → FPS → Free (Tab key + gamepad Y)
export function cycleCameraMode() {
  if (fpsMode) {
    // FPS → Free
    fpsMode = false
    classicMode = false
    camera.fov = 60
    cam.distance = 5
    cam.thirdPerson = true
    clampThirdPersonPitch()
    camera.updateProjectionMatrix()
    if (document.pointerLockElement === canvas) document.exitPointerLock()
    addChatMessage('* Free camera mode', 'system-msg')
  } else if (classicMode) {
    // Classic → FPS
    classicMode = false
    fpsMode = true
    camera.fov = 90
    cam.distance = 0
    cam.currentDistance = 0
    cam.thirdPerson = false
    cam.pitch = 0 // look straight ahead
    camera.updateProjectionMatrix()
    // requestPointerLock returns a Promise in modern browsers; it rejects for
    // untrusted events (e.g. gamepad-triggered) — revert to free camera then
    Promise.resolve(canvas.requestPointerLock()).catch(() => {
      fpsMode = false
      classicMode = false
      camera.fov = 60
      cam.distance = 5
      cam.thirdPerson = true
      clampThirdPersonPitch()
      camera.updateProjectionMatrix()
      addChatMessage('* FPS unavailable (needs user input)', 'system-msg')
    })
    addChatMessage('* FPS mode (FOV 90, mouse aims)', 'system-msg')
  } else {
    // Free → Classic
    classicMode = true
    addChatMessage('* Classic mode (mouse steers)', 'system-msg')
  }
}

interface KeyboardDeps {
  player: { facingYaw: number; isProne: boolean }
  character: Character
  interactions: InteractionManager
  interactionAnims: Record<string, AnimationDef>
  handleInteraction: () => void
  throwHeld: () => void
}

/** First-person pitch limit (Quake-style free look) */
const FP_PITCH = THREE.MathUtils.degToRad(85)
/** Third-person orbit limits (as before) */
const TP_PITCH_MIN = -Math.PI / 6
const TP_PITCH_MAX = Math.PI / 2.2

/** Looking through his eyes (F/Tab FPS mode, or zoomed all the way in) */
function firstPerson() {
  return fpsMode || !cam.thirdPerson
}

/** Mouse look: up = look up in first person; in third person the orbit keeps its feel */
function lookBy(dx: number, dy: number, yawTarget: 'yaw' | 'alt') {
  const s = 0.003
  if (yawTarget === 'yaw') cam.yaw -= dx * s
  else altYawOffset -= dx * s
  if (firstPerson()) cam.pitch = THREE.MathUtils.clamp(cam.pitch - dy * s, -FP_PITCH, FP_PITCH)
  else cam.pitch = THREE.MathUtils.clamp(cam.pitch + dy * s, TP_PITCH_MIN, TP_PITCH_MAX)
}

/** Back to third person: the orbit cannot go below the floor */
function clampThirdPersonPitch() {
  cam.pitch = THREE.MathUtils.clamp(cam.pitch, TP_PITCH_MIN, TP_PITCH_MAX)
}

export function initKeyboard(deps: KeyboardDeps) {
  const { player, character, interactions, interactionAnims, handleInteraction, throwHeld } = deps

  document.addEventListener('keydown', (e) => {
    if (isChatActive()) return
    keys[e.code] = true
    if (e.code === 'Space') e.preventDefault()
    if (e.code === 'KeyV') cam.frontView = !cam.frontView
    if (e.code === 'KeyZ') player.isProne = !player.isProne
    if (e.code === 'KeyG') {
      handleInteraction()
    }
    // Tab = cycle: Free → Classic → FPS → Free
    if (e.code === 'Tab') {
      e.preventDefault()
      cycleCameraMode()
    }
    // F = quick toggle FPS
    if (e.code === 'KeyF' && !isChatActive()) {
      toggleFpsMode()
    }

    if (e.code === 'AltLeft' || e.code === 'AltRight') {
      e.preventDefault()
      if (!altFreelook) {
        altFreelook = true
        altYawOffset = 0
        if (!fpsMode) canvas.requestPointerLock() // FPS already has pointer lock
      }
    }
  })
  document.addEventListener('keyup', (e) => {
    keys[e.code] = false
    if (e.code === 'AltLeft' || e.code === 'AltRight') {
      altFreelook = false
      altYawOffset = 0
      // Only exit pointer lock if not in FPS mode
      if (!fpsMode && document.pointerLockElement === canvas) document.exitPointerLock()
    }
  })

  // Prevent Alt from blocking other keys
  window.addEventListener('keydown', (e) => {
    if (e.altKey) e.preventDefault()
  })

  // Left- or right-drag = orbit camera. Plain left click = click objects.
  let leftDragDist = 0
  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 0) {
      isLeftMouseDown = true
      leftDragDist = 0
    }
    if (e.button === 2) isRightMouseDown = true
    bothMouseDown = isLeftMouseDown && isRightMouseDown
  })

  canvas.addEventListener('mouseup', (e) => {
    if (e.button === 0) isLeftMouseDown = false
    if (e.button === 2) isRightMouseDown = false
    bothMouseDown = isLeftMouseDown && isRightMouseDown
  })

  canvas.addEventListener('contextmenu', (e) => e.preventDefault())

  // Esc releases the mouse (pointer lock) but stays in FPS: click to aim again (as in Quake)
  document.addEventListener('pointerlockchange', () => {
    if (fpsMode && document.pointerLockElement !== canvas) {
      addChatMessage('* Mouse released – click to aim again (F leaves FPS)', 'system-msg')
    }
  })

  // Left- or right-drag = orbit camera. In FPS mode: mouse always aims.
  canvas.addEventListener('mousemove', (e) => {
    if (isLeftMouseDown) leftDragDist += Math.abs(e.movementX) + Math.abs(e.movementY)
    // In FPS the mouse always looks around, locked or not: zooming in by scroll can't take the lock
    if (!isRightMouseDown && !isLeftMouseDown && !fpsMode) return
    if (aiming && !fpsMode) return
    // first person (FPS or zoomed in): mouse up = look up; third person: orbit as before
    lookBy(e.movementX, e.movementY, 'yaw')

    // Classic mode: right-drag also turns the character (left-drag only orbits)
    if (classicMode && isRightMouseDown) {
      player.facingYaw = cam.yaw
    }
  })

  // Alt+mouse = freelook (pointer locked so no edge limit)
  document.addEventListener('mousemove', (e) => {
    if (!altFreelook || document.pointerLockElement !== canvas) return
    lookBy(e.movementX, e.movementY, 'alt')
  })

  // Scroll = zoom
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault()
    // Zooming all the way in is the same FPS mode as F/Tab; scrolling out leaves it
    if (fpsMode) {
      if (e.deltaY > 0) {
        toggleFpsMode()
        cam.distance = cam.currentDistance = cam.minDistance + 1
      }
      return
    }
    cam.distance += e.deltaY * 0.01
    cam.distance = Math.max(cam.minDistance, Math.min(cam.maxDistance, cam.distance))
    if (e.deltaY < 0 && cam.distance <= cam.minDistance + 0.05) {
      toggleFpsMode()
      return
    }
    cam.thirdPerson = true
    clampThirdPersonPitch()
  }, { passive: false })

  // Left click on objects = raycasting (placeholder for future interaction)
  const raycaster = new THREE.Raycaster()
  const mouseNDC = new THREE.Vector2()

  // Shared muzzle flash resources (reused per shot, no per-shot allocation)
  const flashGeometry = new THREE.SphereGeometry(0.15, 8, 8)
  const flashMaterial = new THREE.MeshBasicMaterial({ color: 0xffff00 })

  // Left click = interact with objects OR shoot if holding weapon
  canvas.addEventListener('click', (e) => {
    if (leftDragDist > 5) return // was a drag-to-orbit, not a click
    // FPS with the mouse released (Esc): this click only captures it again
    if (fpsMode && document.pointerLockElement !== canvas) {
      Promise.resolve(canvas.requestPointerLock()).catch(() => {})
      return
    }
    // carrying a small prop: click throws it
    if (interactions.activeItem?.config.carry) {
      throwHeld()
      return
    }
    const rect = canvas.getBoundingClientRect()
    mouseNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
    mouseNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1

    // If holding a weapon, shoot (raycast from camera center)
    const holdingWeapon = interactions.activeItem?.config.type === 'hold' && !interactions.activeItem.config.carry
    if (holdingWeapon) {
      // Shoot from screen center
      raycaster.setFromCamera(new THREE.Vector2(0, 0), camera)
      const hits = raycaster.intersectObjects(sceneObjects, true)
      if (hits.length > 0) {
        const hit = hits[0]
        // Muzzle flash effect on hit point (shared geometry/material)
        const flash = new THREE.Mesh(flashGeometry, flashMaterial)
        flash.position.copy(hit.point)
        scene.add(flash)
        setTimeout(() => scene.remove(flash), 100)

        // Flash the hit object
        const obj = hit.object as THREE.Mesh
        if (obj.material && (obj.material as THREE.MeshStandardMaterial).emissive) {
          const mat = obj.material as THREE.MeshStandardMaterial
          mat.userData.origEmissive ??= mat.emissive.getHex()
          if (mat.userData.flashTimer) clearTimeout(mat.userData.flashTimer)
          mat.emissive.set(0xff0000)
          mat.userData.flashTimer = setTimeout(() => mat.emissive.setHex(mat.userData.origEmissive), 200)
        }
        addChatMessage(`* Hit ${obj.geometry.type} at ${hit.distance.toFixed(1)}m`, 'system-msg')
      } else {
        addChatMessage('* Missed!', 'system-msg')
      }
      return
    }

    // Normal click: raycast objects
    raycaster.setFromCamera(mouseNDC, camera)
    const hits = raycaster.intersectObjects(sceneObjects)
    if (hits.length > 0) {
      const obj = hits[0].object as THREE.Mesh
      const mat = obj.material as THREE.MeshStandardMaterial
      mat.userData.origEmissive ??= mat.emissive.getHex()
      if (mat.userData.flashTimer) clearTimeout(mat.userData.flashTimer)
      mat.emissive.set(0xffffff)
      mat.userData.flashTimer = setTimeout(() => mat.emissive.setHex(mat.userData.origEmissive), 200)
    }
  })

  // Right-click while holding weapon = aim/zoom
  canvas.addEventListener('mousedown', async (e) => {
    if (e.button === 2 && interactions.activeItem?.config.type === 'hold' && !interactions.activeItem.config.carry) {
      aiming = true
      camera.fov = 30
      camera.updateProjectionMatrix()
      // Aim pose on the upper body, legs keep walking (re-check state after await: rapid release or drop may have happened)
      await character.loadEmote(interactionAnims.rifleAim)
      if (aiming && interactions.activeItem?.config.type === 'hold') {
        void character.setUpperBody(interactionAnims.rifleAim)
      }
    }
  })
  canvas.addEventListener('mouseup', async (e) => {
    if (e.button === 2 && aiming) {
      aiming = false
      camera.fov = fpsMode ? 90 : 60
      camera.updateProjectionMatrix()
      // Back to the hold pose (re-check state after await: re-aim or drop may have happened)
      await character.loadEmote(interactionAnims.rifleHold)
      if (!aiming && interactions.activeItem?.config.type === 'hold') {
        void character.setUpperBody(interactionAnims.rifleHold)
      }
    }
  })
}
