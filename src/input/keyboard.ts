import * as THREE from 'three'
import type { Character } from '../character'
import type { AnimationDef } from '../emotes'
import type { InteractionManager } from '../interactable'
import { canvas, camera, sceneObjects } from '../scene'
import { addChatMessage, isChatActive } from '../ui/chat'
import { isMenuOpen } from '../ui/menu'
import { initPlayOverlay } from '../ui/playOverlay'
import { aimHook } from './aimHook'
import { isTouchUi, onInputReset } from './inputMode'
import { settings } from './settings'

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
/** Set on a Ctrl press (read and cleared by src/tps: a crouch press while sprinting slides) */
let crouchKeyDown = false
export function takeCrouchPress(): boolean {
  const v = crouchKeyDown
  crouchKeyDown = false
  return v
}
let classicMode = false // false = free camera, true = mouse steers character
let fpsMode = false     // F = toggle first-person FPS mode (FOV 90, locked behind)
let isRightMouseDown = false
let isLeftMouseDown = false
let bothMouseDown = false

let altFreelook = false
let altYawOffset = 0
/** Alt free look up/down (view terms: up positive), on top of cam.pitch */
let altPitchOffset = 0

let aiming = false
/** Right mouse held without the rifle: the same over-the-shoulder zoom, camera only */
let lookAim = false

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

export function getAltPitchOffset(): number {
  return altPitchOffset
}

export function isLookAiming(): boolean {
  return lookAim
}

/** After Alt is let go the free look glides back to the aim instead of snapping */
export function relaxAltLook(dt: number) {
  if (altFreelook) return
  const k = 1 - Math.exp(-12 * dt) // ~0.25 s back, at any frame rate
  altYawOffset = Math.abs(altYawOffset) < 1e-4 ? 0 : altYawOffset * (1 - k)
  altPitchOffset = Math.abs(altPitchOffset) < 1e-4 ? 0 : altPitchOffset * (1 - k)
}

/**
 * Filled in by the camera rig (src/tps/camera.ts) so a mode switch keeps the view
 * direction: the pitch the third-person camera looks along now, and the orbit
 * pitch that looks along a given view pitch from a given distance.
 */
export const viewHooks = {
  thirdPersonViewPitch: (): number | null => null,
  orbitPitchFor: (viewPitch: number, _distance: number) => -viewPitch,
}

// Reset aim state (e.g. when the held weapon is dropped). The FOV eases back in the camera rig (src/tps/camera.ts)
export function cancelAim() {
  if (!aiming) return
  aiming = false
}

// --- Pointer lock (as in browser shooters: hidden cursor, endless mouse travel) ---
/** We let go of the lock ourselves (mode, menu): no "click to play" for that */
let releasing = false
/** The browser took the lock away (Esc): the next click on the view takes it back */
let lockLost = false

/**
 * Pointer lock belongs to first person, aiming and the over-the-shoulder range; not
 * the far orbit, classic mode (a cursor to click things), menus or touch screens.
 */
export function wantsPointerLock(): boolean {
  if (isTouchUi() || classicMode || isMenuOpen()) return false
  return fpsMode || aiming || lookAim || (cam.thirdPerson && cam.distance <= LOOK_AIM_RANGE)
}

export const isPointerLocked = () => document.pointerLockElement === canvas

/** Take the lock (raw mouse movement where the browser has it); false if it was refused */
export function lockPointer(): Promise<boolean> {
  if (isPointerLocked()) return Promise.resolve(true)
  const req = (opts?: PointerLockOptions) => Promise.resolve(canvas.requestPointerLock(opts))
  return req({ unadjustedMovement: true })
    .catch((err: { name?: string }) => { if (err?.name === 'NotSupportedError') return req(); throw err })
    .then(() => true, () => false)
}

function releasePointer() {
  if (!isPointerLocked()) return
  releasing = true
  document.exitPointerLock()
}

/**
 * Actions owned by the third-person movement layer (src/tps). Keys and buttons
 * call these; src/tps fills them in at start-up.
 */
export const actionHooks = {
  /** C (toggle) / gamepad R3: crouch, or slide when sprinting */
  crouch: () => {},
  /** X / gamepad D-down / MOUNT button: summon or dismiss the mount */
  mount: () => {},
  /** May the rifle be raised now? (not on the mount) */
  canAim: () => true,
  /** Gamepad D-pad right / left: next / previous weapon (src/weapon/arsenal.ts) */
  nextWeapon: () => {},
  prevWeapon: () => {},
}

let aimDeps: { character: Character; interactions: InteractionManager; interactionAnims: Record<string, AnimationDef> } | null = null

/** The rifle (not a carried prop) is in his hands */
export function holdingRifle(): boolean {
  const it = aimDeps?.interactions.activeItem
  return !!it && it.config.type === 'hold' && !it.config.carry
}

/**
 * Aim down sights on/off (right mouse, gamepad LT). The zoom (FOV + camera
 * distance) eases in the camera rig; here the rifle-aim pose goes on the upper body.
 */
export async function setAim(on: boolean) {
  if (!aimDeps) return
  const { character, interactions, interactionAnims } = aimDeps
  if (on) {
    if (aiming || !holdingRifle() || !actionHooks.canAim()) return
    aiming = true
    // Aim pose on the upper body, legs keep walking (re-check state after await: rapid release or drop may have happened)
    await character.loadEmote(interactionAnims.rifleAim)
    if (aiming && interactions.activeItem?.config.type === 'hold') {
      void character.setUpperBody(interactionAnims.rifleAim)
    }
  } else {
    if (!aiming) return
    aiming = false
    // Back to the hold pose (re-check state after await: re-aim or drop may have happened)
    await character.loadEmote(interactionAnims.rifleHold)
    if (!aiming && interactions.activeItem?.config.type === 'hold') {
      void character.setUpperBody(interactionAnims.rifleHold)
    }
  }
}

/**
 * Zoom the camera like the mouse wheel (positive = out). All the way in is the same FPS
 * mode as F/Tab; zooming out from FPS leaves it. Shared by the wheel and touch pinch.
 */
export function zoomBy(deltaY: number) {
  if (fpsMode) {
    if (deltaY > 0) toggleFpsMode()
    return
  }
  // where a zoom-in began (after zooming out, or a pause): scrolling all the way into
  // first person and out again returns there
  const now = performance.now()
  if (deltaY < 0 && (lastZoomOut || now - lastZoomIn > 1000)) zoomInFrom = cam.distance
  if (deltaY < 0) lastZoomIn = now
  lastZoomOut = deltaY > 0
  cam.distance += deltaY * 0.01
  cam.distance = Math.max(cam.minDistance, Math.min(cam.maxDistance, cam.distance))
  if (deltaY < 0 && cam.distance <= cam.minDistance + 0.05) {
    cam.distance = zoomInFrom
    toggleFpsMode()
    return
  }
  cam.thirdPerson = true
  clampThirdPersonPitch()
  if (!wantsPointerLock()) releasePointer()
}

let zoomInFrom = 5
let lastZoomIn = -Infinity
let lastZoomOut = false
/** The third-person orbit (distance, height) when first person began; leaving it goes back there */
const savedOrbit = { distance: 5, pitch: 0.3 }

/**
 * Into first person: the view keeps the direction it had (yaw as is, pitch from what
 * the third-person camera looked along), only the camera moves into his head; the
 * body turns to it (src/loop.ts). The orbit distance is left alone so the rig's
 * third-person pose stays steady while it blends.
 */
function enterFirstPerson() {
  let viewPitch = viewHooks.thirdPersonViewPitch()
  if (viewPitch === null || cam.frontView || altYawOffset !== 0 || altPitchOffset !== 0) viewPitch = -cam.pitch
  endAltLook()
  savedOrbit.distance = Math.max(cam.distance, cam.minDistance + 1)
  savedOrbit.pitch = cam.pitch
  fpsMode = true
  classicMode = false
  cam.frontView = false
  cam.thirdPerson = false
  camera.fov = settings.fov
  cam.pitch = THREE.MathUtils.clamp(viewPitch, -FP_PITCH, FP_PITCH)
}

/**
 * Back to third person: the orbit distance and height it had before first person,
 * turned to where first person looked (yaw is shared)
 */
function leaveFirstPerson() {
  endAltLook()
  fpsMode = false
  classicMode = false
  camera.fov = 60
  cam.distance = cam.currentDistance = savedOrbit.distance
  cam.thirdPerson = true
  cam.pitch = savedOrbit.pitch
  clampThirdPersonPitch()
}

function endAltLook() {
  altYawOffset = 0
  altPitchOffset = 0
}

/** F / 1P-3P button / chat / scroll */
export function toggleFpsMode() {
  if (!fpsMode) {
    enterFirstPerson()
    // a wheel event is not a user gesture, so the lock can be refused; FPS stays and a click locks it
    void lockPointer()
  } else {
    leaveFirstPerson()
    // back at shoulder range the lock stays; the far orbit gets the cursor back
    if (!wantsPointerLock()) releasePointer()
  }
  camera.updateProjectionMatrix()
  addChatMessage(fpsMode ? '* FPS mode (FOV 90, mouse aims)' : '* Free camera mode', 'system-msg')
}

// Cycle: Free → Classic → FPS → Free (M key + gamepad Y)
export function cycleCameraMode() {
  if (fpsMode) {
    // FPS → Free
    leaveFirstPerson()
    camera.updateProjectionMatrix()
    if (!wantsPointerLock()) releasePointer()
    addChatMessage('* Free camera mode', 'system-msg')
  } else if (classicMode) {
    // Classic → FPS
    enterFirstPerson()
    camera.updateProjectionMatrix()
    // requestPointerLock returns a Promise in modern browsers; it rejects for
    // untrusted events (e.g. gamepad-triggered) — revert to free camera then
    void lockPointer().then((ok) => {
      if (ok || !fpsMode) return
      leaveFirstPerson()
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
  /** Fire the held rifle (returns false when it did not go off) */
  shoot: () => boolean
  /** Reload the held rifle */
  reload: () => void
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

/** Orbit distance up to which a right-drag without the rifle is the shoulder zoom (shoulder range in src/tps/camera.ts) */
const LOOK_AIM_RANGE = 6

/**
 * Turn the view by angles (rad, right and down positive). Mouse, touch and gamepad
 * all come here, so a move turns the view the same way in first and third person
 * (cam.pitch means look-up in first person but orbit-height in third). 'alt' turns
 * only the free look on top, leaving the aim and body where they are.
 */
export function turnView(right: number, down: number, target: 'yaw' | 'alt' = 'yaw') {
  // a scope slows every look input (mouse, touch, stick) here, once
  right *= aimHook.look
  down *= aimHook.look
  if (target === 'alt') {
    altYawOffset -= right
    altPitchOffset = THREE.MathUtils.clamp(altPitchOffset - down, -FP_PITCH, FP_PITCH)
    return
  }
  cam.yaw -= right
  if (firstPerson()) cam.pitch = THREE.MathUtils.clamp(cam.pitch - down, -FP_PITCH, FP_PITCH)
  else cam.pitch = THREE.MathUtils.clamp(cam.pitch + down, TP_PITCH_MIN, TP_PITCH_MAX)
}

/** Mouse look: up = look up in first person; in third person the orbit keeps its feel */
function lookBy(dx: number, dy: number, yawTarget: 'yaw' | 'alt') {
  // aiming down sights: slower look, for fine aim
  // the player's speed (Settings), and its own factor on top while aiming / scoped
  const s = 0.003 * settings.sens * (aiming ? 0.55 * settings.adsSens : 1)
  turnView(dx * s, dy * s * (settings.invertY ? -1 : 1), yawTarget)
}

/** Back to third person: the orbit cannot go below the floor */
function clampThirdPersonPitch() {
  cam.pitch = THREE.MathUtils.clamp(cam.pitch, TP_PITCH_MIN, TP_PITCH_MAX)
}

export function initKeyboard(deps: KeyboardDeps) {
  const { player, interactions, interactionAnims, handleInteraction, throwHeld, shoot, reload } = deps
  aimDeps = { character: deps.character, interactions, interactionAnims }

  document.addEventListener('keydown', (e) => {
    if (isChatActive()) return
    keys[e.code] = true
    if (e.code === 'Space') e.preventDefault()
    if (e.code === 'KeyV') cam.frontView = !cam.frontView
    if (e.code === 'KeyZ') player.isProne = !player.isProne
    if (e.code === 'KeyG') {
      handleInteraction()
    }
    if (e.code === 'KeyR' && !e.repeat) reload()
    // C = crouch toggle (slide while sprinting), X = mount (Ctrl still crouches while held)
    if (e.code === 'KeyC' && !e.repeat) actionHooks.crouch()
    if ((e.code === 'ControlLeft' || e.code === 'ControlRight') && !e.repeat) crouchKeyDown = true
    if (e.code === 'KeyX' && !e.repeat) actionHooks.mount()
    // Tab is held for the scoreboard (src/net/game.ts, src/bots): never moves the page focus
    if (e.code === 'Tab') e.preventDefault()
    // M = camera mode: Free → Classic → FPS → Free
    if (e.code === 'KeyM' && !e.repeat) cycleCameraMode()
    // F = quick toggle FPS
    if (e.code === 'KeyF' && !isChatActive()) {
      toggleFpsMode()
    }

    if (e.code === 'AltLeft' || e.code === 'AltRight') {
      e.preventDefault()
      if (!altFreelook) {
        altFreelook = true
        // (a press while the last look still glides back carries on from there)
        altYawOffset = Math.atan2(Math.sin(altYawOffset), Math.cos(altYawOffset))
        if (!fpsMode) void lockPointer() // FPS already has pointer lock
      }
    }
  })
  const endAltFreelook = () => {
    if (!altFreelook) return
    altFreelook = false
    // glide back the short way round (relaxAltLook)
    altYawOffset = Math.atan2(Math.sin(altYawOffset), Math.cos(altYawOffset))
    // keep the lock where the mode has it anyway (first person, shoulder range)
    if (!wantsPointerLock()) releasePointer()
  }
  document.addEventListener('keyup', (e) => {
    keys[e.code] = false
    if (e.code === 'AltLeft' || e.code === 'AltRight') endAltFreelook()
  })
  // Alt-Tab, a lock or fullscreen change can eat the key-ups: nothing stays held. A stuck Alt
  // would leave the mouse turning only the free look, so the view and W would drift apart.
  onInputReset((why) => {
    // Alt itself takes the lock for the free look: a lock change keeps Alt (and its look)
    for (const k in keys) if (why !== 'lock' || (k !== 'AltLeft' && k !== 'AltRight')) keys[k] = false
    if (why !== 'lock') endAltFreelook()
  })

  // Prevent Alt from blocking other keys
  window.addEventListener('keydown', (e) => {
    if (e.altKey) e.preventDefault()
  })

  // Left- or right-drag = orbit camera. Plain left click = click objects.
  let leftDragDist = 0
  const holdingWeapon = () => interactions.activeItem?.config.type === 'hold' && !interactions.activeItem.config.carry
  // A real click on the view where the mode wants the lock takes it, and still does what it
  // does (fire, aim, throw). In FPS without the lock the click only captures (below), and
  // after Esc the "click to play" layer takes the click. Synthetic clicks cannot lock.
  canvas.addEventListener('mousedown', (e) => {
    if (e.isTrusted && (e.button === 0 || e.button === 2) && !isPointerLocked() && !isChatActive() && wantsPointerLock()) void lockPointer()
    if (e.button === 0) {
      isLeftMouseDown = true
      leftDragDist = 0
      // the rifle fires on press, as in Quake (a click in FPS without the mouse
      // captured only captures it – see the click handler)
      if (holdingWeapon() && !isChatActive() && !(fpsMode && document.pointerLockElement !== canvas)) shoot()
    }
    if (e.button === 2) isRightMouseDown = true
    bothMouseDown = isLeftMouseDown && isRightMouseDown
  })

  canvas.addEventListener('mouseup', (e) => {
    if (e.button === 0) isLeftMouseDown = false
    if (e.button === 2) isRightMouseDown = false
    bothMouseDown = isLeftMouseDown && isRightMouseDown
  })

  // Right button never opens the browser menu over the game (nor while the mouse is captured)
  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  document.addEventListener('contextmenu', (e) => { if (isPointerLocked()) e.preventDefault() })

  // Esc releases the mouse (pointer lock) but the mode stays: "click to play" takes it back (as in Quake)
  const playOverlay = initPlayOverlay(() => void lockPointer())
  document.addEventListener('pointerlockchange', () => {
    if (isPointerLocked()) lockLost = false
    else if (!releasing && wantsPointerLock()) lockLost = true
    releasing = false
  })
  document.addEventListener('pointerlockerror', () => { releasing = false })
  const syncLock = () => {
    // the menu or a mode without the lock (far orbit, classic) gets the cursor back
    if (isPointerLocked() && !wantsPointerLock() && !altFreelook) releasePointer()
    if (lockLost && !wantsPointerLock() && !isMenuOpen()) lockLost = false
    playOverlay.show(lockLost && !isPointerLocked() && !isMenuOpen() && !isChatActive())
    requestAnimationFrame(syncLock)
  }
  requestAnimationFrame(syncLock)

  // Alt free look owns the mouse when it gets the moves: pointer locked, or in FPS
  const altLookActive = () => fpsMode || document.pointerLockElement === canvas

  // Left- or right-drag = orbit camera. In FPS mode: mouse always aims.
  canvas.addEventListener('mousemove', (e) => {
    if (isLeftMouseDown) leftDragDist += Math.abs(e.movementX) + Math.abs(e.movementY)
    // Alt free look takes the mouse (the document listener below): aim and body stay
    if (altFreelook && altLookActive()) return
    // In FPS the mouse always looks around, locked or not: zooming in by scroll can't take the lock;
    // with the mouse captured it always looks too
    if (!isRightMouseDown && !isLeftMouseDown && !fpsMode && !isPointerLocked()) return
    // (aiming in third person still moves the camera: right-drag aims the rifle)
    // first person (FPS or zoomed in): mouse up = look up; third person: orbit as before
    lookBy(e.movementX, e.movementY, 'yaw')

    // Classic mode: right-drag also turns the character (left-drag only orbits)
    // (he faces away from the camera, where it looks)
    if (classicMode && isRightMouseDown) {
      player.facingYaw = cam.yaw + Math.PI
    }
  })

  // Alt+mouse = freelook (pointer locked so no edge limit; in FPS also without the lock)
  document.addEventListener('mousemove', (e) => {
    // Alt let go while the page did not see it (focus elsewhere): back to the normal look
    if (altFreelook && !e.altKey) { endAltFreelook(); return }
    if (!altFreelook || !altLookActive()) return
    lookBy(e.movementX, e.movementY, 'alt')
  })

  // Scroll = zoom
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault()
    zoomBy(e.deltaY)
  }, { passive: false })

  // Left click on objects = raycasting (placeholder for future interaction)
  const raycaster = new THREE.Raycaster()
  const mouseNDC = new THREE.Vector2()

  // Left click = interact with objects OR shoot if holding weapon
  canvas.addEventListener('click', (e) => {
    if (leftDragDist > 5 && !isPointerLocked()) return // was a drag-to-orbit, not a click (captured: no orbit drag)
    // FPS with the mouse released (Esc): this click only captures it again
    if (fpsMode && document.pointerLockElement !== canvas) {
      void lockPointer()
      return
    }
    // carrying a small prop: click throws it
    if (interactions.activeItem?.config.carry) {
      throwHeld()
      return
    }
    // (with the mouse captured the cursor is the crosshair in the middle)
    const rect = canvas.getBoundingClientRect()
    if (isPointerLocked()) mouseNDC.set(0, 0)
    else mouseNDC.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)

    // Holding the rifle: it already fired on mousedown
    if (holdingWeapon()) return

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

  // Right-click while holding weapon = aim/zoom (see setAim). Without the rifle, in first
  // person or at shoulder range, it is the same zoom for the camera: the view stays where it
  // looks and he turns to it, rather than the camera orbiting round him (far orbit: as before)
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 2) return
    if (holdingWeapon()) void setAim(true)
    else if (!classicMode && actionHooks.canAim() && (firstPerson() || cam.distance <= LOOK_AIM_RANGE)) lookAim = true
  })
  canvas.addEventListener('mouseup', (e) => {
    if (e.button === 2 && aiming) void setAim(false)
  })
  document.addEventListener('mouseup', (e) => {
    if (e.button === 2) lookAim = false
  })
}
