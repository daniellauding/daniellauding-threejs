import { canvas } from '../scene'
import { openChat } from '../ui/chat'
import { keys, cam, zoomBy, isFpsMode, turnView } from './keyboard'
import { onInputReset } from './inputMode'

// --- On-screen controls (work with touch AND mouse) ---
export const joystick = { x: 0, y: 0, active: false, touchId: -1 }

export function initTouch() {
  const lookTouch = { id: -1, startX: 0, startY: 0, lastX: 0, lastY: 0 }

  const joystickZone = document.getElementById('joystick-zone')!
  const joystickBase = document.getElementById('joystick-base')!
  const joystickThumb = document.getElementById('joystick-thumb')!
  const btnJump = document.getElementById('btn-jump')!
  const btnSprint = document.getElementById('btn-sprint')!
  const btnCamera = document.getElementById('btn-camera')!

  // --- Joystick: shared logic for touch + mouse ---
  function updateJoystickFromPointer(clientX: number, clientY: number) {
    const rect = joystickBase.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const dx = clientX - cx
    const dy = clientY - cy
    const maxDist = rect.width / 2
    const dist = Math.min(Math.sqrt(dx * dx + dy * dy), maxDist)
    const angle = Math.atan2(dy, dx)

    joystick.x = (Math.cos(angle) * dist) / maxDist
    joystick.y = (Math.sin(angle) * dist) / maxDist

    const thumbX = Math.cos(angle) * dist
    const thumbY = Math.sin(angle) * dist
    joystickThumb.style.transform = `translate(calc(-50% + ${thumbX}px), calc(-50% + ${thumbY}px))`
  }

  function resetJoystickState() {
    joystick.x = 0
    joystick.y = 0
    joystick.active = false
    joystick.touchId = -1
    joystickThumb.style.transform = 'translate(-50%, -50%)'
    joystickThumb.classList.remove('active')
  }

  // the stick and the look swipe let go when the page may miss the release (src/input/inputMode.ts)
  onInputReset(() => {
    resetJoystickState()
    joystickMouseDown = false
    lookTouch.id = -1
  })

  // Joystick: touch
  joystickZone.addEventListener('touchstart', (e) => {
    e.preventDefault()
    const touch = e.changedTouches[0]
    joystick.touchId = touch.identifier
    joystick.active = true
    joystickThumb.classList.add('active')
  })

  joystickZone.addEventListener('touchmove', (e) => {
    e.preventDefault()
    for (const touch of Array.from(e.changedTouches)) {
      if (touch.identifier === joystick.touchId) {
        updateJoystickFromPointer(touch.clientX, touch.clientY)
      }
    }
  })

  const resetJoystickTouch = (e: TouchEvent) => {
    for (const touch of Array.from(e.changedTouches)) {
      if (touch.identifier === joystick.touchId) resetJoystickState()
    }
  }
  joystickZone.addEventListener('touchend', resetJoystickTouch)
  joystickZone.addEventListener('touchcancel', resetJoystickTouch)

  // Joystick: mouse (click-drag on joystick)
  let joystickMouseDown = false
  joystickZone.addEventListener('mousedown', (e) => {
    e.preventDefault()
    joystickMouseDown = true
    joystick.active = true
    joystickThumb.classList.add('active')
    updateJoystickFromPointer(e.clientX, e.clientY)
  })

  document.addEventListener('mousemove', (e) => {
    if (joystickMouseDown) {
      updateJoystickFromPointer(e.clientX, e.clientY)
    }
  })

  document.addEventListener('mouseup', () => {
    if (joystickMouseDown) {
      joystickMouseDown = false
      resetJoystickState()
    }
  })

  // Look touch (swipe on canvas)
  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault()
    if (lookTouch.id === -1) {
      const touch = e.changedTouches[0]
      lookTouch.id = touch.identifier
      lookTouch.lastX = touch.clientX
      lookTouch.lastY = touch.clientY
    }
  })

  // Pinch with two fingers on the view = zoom, like the mouse wheel: in to FPS, out to the far orbit
  let pinchD = 0, fpsOut = 0
  const pinchDist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
  canvas.addEventListener('touchstart', (e) => { if (e.targetTouches.length === 2) { pinchD = pinchDist(e.targetTouches); fpsOut = 0 } })
  canvas.addEventListener('touchend', (e) => { if (e.targetTouches.length < 2) pinchD = 0 })
  canvas.addEventListener('touchmove', (e) => {
    if (e.targetTouches.length !== 2 || !pinchD) return
    const d = pinchDist(e.targetTouches), dd = d - pinchD
    pinchD = d
    if (isFpsMode()) {
      // leave FPS only on a clear pinch out, not on finger jitter
      fpsOut += -dd
      if (fpsOut > 40) { zoomBy(100); fpsOut = 0 }
      return
    }
    zoomBy(-dd * 2.5)
  })

  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault()
    if (e.targetTouches.length >= 2) return // pinching: don't also turn the camera
    for (const touch of Array.from(e.changedTouches)) {
      if (touch.identifier === lookTouch.id) {
        const sensitivity = 0.004
        const dx = touch.clientX - lookTouch.lastX
        const dy = touch.clientY - lookTouch.lastY
        // the same turn as the mouse (swipe down tilts the view down in first person too)
        turnView(dx * sensitivity, dy * sensitivity)
        lookTouch.lastX = touch.clientX
        lookTouch.lastY = touch.clientY
      }
    }
  })

  const resetLook = (e: TouchEvent) => {
    for (const touch of Array.from(e.changedTouches)) {
      if (touch.identifier === lookTouch.id) lookTouch.id = -1
    }
  }
  canvas.addEventListener('touchend', resetLook)
  canvas.addEventListener('touchcancel', resetLook)

  // --- Action buttons (work with touch + mouse click) ---
  let sprintOn = false

  // Helper: add both touch and click handlers
  function setupBarButton(id: string, onActivate: () => void, onDeactivate?: () => void) {
    const btn = document.getElementById(id)
    if (!btn) return
    // Touch
    btn.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); onActivate() })
    if (onDeactivate) {
      btn.addEventListener('touchend', () => onDeactivate())
      btn.addEventListener('touchcancel', () => onDeactivate())
    }
    // Mouse
    let mouseActive = false
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); mouseActive = true; onActivate() })
    if (onDeactivate) document.addEventListener('mouseup', () => { if (mouseActive) { mouseActive = false; onDeactivate() } })
    btn.addEventListener('click', (e) => { e.stopPropagation() }) // prevent canvas click-through
  }

  setupBarButton('btn-jump',
    () => { keys['Space'] = true; btnJump.classList.add('active') },
    () => { keys['Space'] = false; btnJump.classList.remove('active') }
  )

  setupBarButton('btn-sprint', () => {
    sprintOn = !sprintOn
    keys['VirtualSprint'] = sprintOn
    btnSprint.classList.toggle('active', sprintOn)
  })

  setupBarButton('btn-camera', () => {
    cam.frontView = !cam.frontView
    btnCamera.classList.toggle('active', cam.frontView)
  })

  setupBarButton('btn-emote-mobile', () => {
    document.getElementById('emote-panel')!.classList.toggle('hidden')
  })

  setupBarButton('btn-chat-mobile', () => {
    openChat()
  })
}
