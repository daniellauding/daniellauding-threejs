import { addChatMessage, handleChatCommand, showSpeechBubble } from '../ui/chat'
import { emotePanel } from '../ui/emotePanel'
import { toggleMenu, isMenuOpen, menuEl } from '../ui/menu'
import { keys, cam, cycleCameraMode, turnView, actionHooks, holdingRifle, setAim, isAiming } from './keyboard'
import { joystick } from './touch'
import { settings } from './settings'

// --- Gamepad support ---
const gamepadState: {
  connected: boolean; index: number;
  prev: Record<number, boolean>;
  menuIndex?: number; emoteIndex?: number;
  /** false until a button is pressed or a stick moves from where it rested at connect */
  live: boolean; rest: number[];
} = {
  connected: false, index: -1,
  prev: {},
  live: false, rest: [],
}
/** Sticks: under this they read as centred (worn pads drift past 0.15) */
const DEADZONE = 0.2
/** A stick this far from its resting value at connect means someone is using the pad */
const WAKE = 0.35

// Quick-chat options for gamepad users (no keyboard needed)
const QUICK_CHATS = [
  'Hello!', 'GG!', 'Nice!', 'Thanks!', 'Bye!',
  '/dance', '/backflip', '/box', '/sleep', '/spin',
]
let quickChatOpen = false
/** LT is held as aim-down-sights (only while the rifle is in hand) */
let ltAiming = false
let quickChatIndex = 0

export function initGamepad() {
  window.addEventListener('gamepadconnected', (e) => {
    gamepadState.connected = true
    gamepadState.index = e.gamepad.index
    gamepadState.live = false
    gamepadState.rest = [...e.gamepad.axes]
    addChatMessage(`* Gamepad connected: ${e.gamepad.id}`, 'system-msg')
  })

  window.addEventListener('gamepaddisconnected', () => {
    gamepadState.connected = false
    gamepadState.index = -1
    joystick.x = 0
    joystick.y = 0
    joystick.active = false
    keys['GamepadSprint'] = false
    keys['GamepadA'] = false
    keys['GamepadFire'] = false
    keys['GamepadReload'] = false
    keys['GamepadFireTrigger'] = false
    if (ltAiming) { ltAiming = false; void setAim(false) }
    addChatMessage('* Gamepad disconnected', 'system-msg')
  })

  document.body.appendChild(quickChatEl)
}

export function pollGamepad() {
  if (!gamepadState.connected) return
  const gp = navigator.getGamepads()[gamepadState.index]
  if (!gp) return
  // a pad lying on the desk (or a drifting stick) does nothing until it is picked up
  if (!gamepadState.live) {
    const moved = gp.axes.some((a, i) => Math.abs(a - (gamepadState.rest[i] ?? 0)) > WAKE)
    if (!moved && !gp.buttons.some((b) => b.pressed)) return
    gamepadState.live = true
  }

  // Left stick = movement (axes 0, 1)
  const deadzone = DEADZONE
  const lx = Math.abs(gp.axes[0]) > deadzone ? gp.axes[0] : 0
  const ly = Math.abs(gp.axes[1]) > deadzone ? gp.axes[1] : 0
  joystick.x = lx
  joystick.y = ly
  joystick.active = lx !== 0 || ly !== 0

  // Right stick = camera (axes 2, 3)
  const rx = Math.abs(gp.axes[2]) > deadzone ? gp.axes[2] : 0
  const ry = Math.abs(gp.axes[3]) > deadzone ? gp.axes[3] : 0
  if (rx !== 0 || ry !== 0) {
    // stick down tilts the view down in first and third person alike
    turnView(rx * 0.04 * settings.padSens, ry * 0.04 * settings.padSens * (settings.invertY ? -1 : 1))
  }

  // Helper: detect button press (not hold)
  function pressed(i: number): boolean {
    const now = gp!.buttons[i]?.pressed || false
    const was = gamepadState.prev[i] || false
    gamepadState.prev[i] = now
    return now && !was
  }

  // --- Context-sensitive controls ---
  // (uses module-level emotePanel const — avoids per-frame getElementById)
  const emoteOpen = !emotePanel.classList.contains('hidden')

  // Clear gameplay gamepad keys when in any UI
  if (isMenuOpen() || quickChatOpen || emoteOpen) {
    keys['GamepadA'] = false
    keys['GamepadSprint'] = false
    keys['GamepadFire'] = false
    keys['GamepadReload'] = false
    keys['GamepadFireTrigger'] = false
  }

  if (isMenuOpen()) {
    // IN MENU: D-pad navigates, A selects
    const btns = menuEl.querySelectorAll<HTMLButtonElement>('.menu-btn')
    const menuIndex = gamepadState.menuIndex ?? 0

    if (pressed(12)) gamepadState.menuIndex = Math.max(0, menuIndex - 1) // D-up
    if (pressed(13)) gamepadState.menuIndex = Math.min(btns.length - 1, menuIndex + 1) // D-down

    // Highlight current
    btns.forEach((b, i) => b.classList.toggle('active', i === (gamepadState.menuIndex ?? 0)))

    if (pressed(0)) btns[gamepadState.menuIndex ?? 0]?.click() // A = select
    if (pressed(1)) toggleMenu() // B = close

  } else if (quickChatOpen) {
    // IN QUICK-CHAT: D-pad picks, A sends, B closes
    if (pressed(12)) quickChatIndex = (quickChatIndex - 1 + QUICK_CHATS.length) % QUICK_CHATS.length // D-up
    if (pressed(13)) quickChatIndex = (quickChatIndex + 1) % QUICK_CHATS.length // D-down

    updateQuickChatUI()

    if (pressed(0)) { // A = send
      const msg = QUICK_CHATS[quickChatIndex]
      if (msg.startsWith('/')) {
        handleChatCommand(msg)
      } else {
        showSpeechBubble(msg, false)
      }
      quickChatOpen = false
      updateQuickChatUI()
    }
    if (pressed(1)) { // B = close
      quickChatOpen = false
      updateQuickChatUI()
    }

  } else if (emoteOpen) {
    // IN EMOTE PANEL: D-pad navigates, A triggers, B closes
    const emoteBtns = emotePanel.querySelectorAll<HTMLButtonElement>('.emote-btn')
    const ei = gamepadState.emoteIndex ?? 0

    if (pressed(12)) gamepadState.emoteIndex = Math.max(0, ei - 4) // D-up (grid row)
    if (pressed(13)) gamepadState.emoteIndex = Math.min(emoteBtns.length - 1, ei + 4) // D-down
    if (pressed(14)) gamepadState.emoteIndex = Math.max(0, ei - 1) // D-left
    if (pressed(15)) gamepadState.emoteIndex = Math.min(emoteBtns.length - 1, ei + 1) // D-right

    emoteBtns.forEach((b, i) => b.classList.toggle('gp-focus', i === (gamepadState.emoteIndex ?? 0)))

    if (pressed(0)) emoteBtns[gamepadState.emoteIndex ?? 0]?.click() // A = select
    if (pressed(1)) emotePanel.classList.add('hidden') // B = close

  } else {
    // GAMEPLAY: normal controls
    // A = jump (gamepad tracks separately so keyboard isn't overridden)
    keys['GamepadA'] = gp.buttons[0]?.pressed || false

    if (pressed(1)) { // B = emote panel
      gamepadState.emoteIndex = 0
      emotePanel.classList.toggle('hidden')
    }

    if (pressed(2)) { // X = quick chat (gamepad-friendly, no keyboard needed)
      quickChatOpen = true
      quickChatIndex = 0
      updateQuickChatUI()
    }

    if (pressed(3)) { // Y = cycle camera mode
      cycleCameraMode()
    }

    if (pressed(12)) cam.frontView = !cam.frontView // D-up = front view
    if (pressed(15)) actionHooks.nextWeapon() // D-right / D-left = weapons
    if (pressed(14)) actionHooks.prevWeapon()

    if (pressed(9)) toggleMenu() // Start = menu

    // Bumpers = rifle: RB fires, LB reloads (read by the weapon, only while it is held)
    keys['GamepadFire'] = gp.buttons[5]?.pressed || false
    keys['GamepadReload'] = gp.buttons[4]?.pressed || false

    // R3 = crouch toggle (slide while sprinting), D-down = mount
    if (pressed(11)) actionHooks.crouch()
    if (pressed(13)) actionHooks.mount()
  }

  // Rifle in hand: LT = aim down sights, RT = fire (as in shooters). Otherwise the
  // triggers sprint, as before. L3 sprints either way.
  const lt = gp.buttons[6]?.pressed || false
  const rt = gp.buttons[7]?.pressed || false
  const rifle = holdingRifle()
  const inUi = isMenuOpen() || quickChatOpen || !emotePanel.classList.contains('hidden')
  const wantAim = rifle && lt && !inUi
  if (wantAim && !ltAiming) { ltAiming = true; void setAim(true) }
  else if (!wantAim && ltAiming) { ltAiming = false; if (isAiming()) void setAim(false) }
  keys['GamepadFireTrigger'] = rifle && rt && !inUi
  keys['GamepadSprint'] = (gp.buttons[10]?.pressed || false) || (!rifle && (lt || rt))
}

// --- Quick chat UI (for gamepad) ---
const quickChatEl = document.createElement('div')
quickChatEl.id = 'quick-chat'
quickChatEl.className = 'hidden'

let lastQuickChatOpen = false
let lastQuickChatIndex = -1

function updateQuickChatUI() {
  // Skip DOM writes when nothing changed since last call
  if (quickChatOpen === lastQuickChatOpen && quickChatIndex === lastQuickChatIndex) return
  lastQuickChatOpen = quickChatOpen
  lastQuickChatIndex = quickChatIndex

  if (!quickChatOpen) {
    quickChatEl.className = 'hidden'
    return
  }
  quickChatEl.className = ''
  quickChatEl.innerHTML = QUICK_CHATS.map((msg, i) =>
    `<div class="qc-item${i === quickChatIndex ? ' active' : ''}">${msg}</div>`
  ).join('')
}
