/**
 * Player settings (Esc → Settings), saved in localStorage `gubbe-settings`: mouse look
 * speed, the extra slow-down while aiming / scoped, invert Y, the first-person field of
 * view, gamepad look speed and the keys for the main actions.
 *
 * Keys are remapped once, at the source: a capture listener on window turns a press of the
 * key you chose into the game's own key for that action (and blocks the old key), so every
 * other listener keeps reading its usual `e.code` / `keys[...]` and nothing is written twice.
 * The look numbers are read by the input layer (src/input/keyboard.ts lookBy, gamepad.ts)
 * and the camera rig (src/tps/camera.ts) through `settings`.
 */

export type Action =
  | 'forward' | 'back' | 'left' | 'right' | 'jump' | 'crouch' | 'sprint' | 'reload' | 'use'
  | 'camera' | 'score'
  | 'w1' | 'w2' | 'w3' | 'w4' | 'w5' | 'w6' | 'w7' | 'w0'

/** The game's own key per action (what the rest of the code listens for) */
export const DEFAULT_KEYS: Record<Action, string> = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', crouch: 'KeyC',
  sprint: 'ShiftLeft', reload: 'KeyR', use: 'KeyG', camera: 'KeyM', score: 'Tab',
  w1: 'Digit1', w2: 'Digit2', w3: 'Digit3', w4: 'Digit4', w5: 'Digit5', w6: 'Digit6', w7: 'Digit7', w0: 'Digit0',
}
export const ACTION_LABEL: Record<Action, string> = {
  forward: 'Move forward', back: 'Move back', left: 'Move left', right: 'Move right', jump: 'Jump',
  crouch: 'Crouch', sprint: 'Sprint (scope: hold breath)', reload: 'Reload', use: 'Use / drive', camera: 'Camera mode',
  score: 'Scoreboard (hold)',
  w1: 'Railgun', w2: 'Machinegun', w3: 'Rocket launcher', w4: 'Grenade', w5: 'Sniper rifle', w6: 'Pistol', w7: 'Knife', w0: 'Fists',
}
export const ACTIONS = Object.keys(DEFAULT_KEYS) as Action[]

export interface Settings {
  /** mouse look speed (× the game's own; 0.1–3) */
  sens: number
  /** × on top while aiming down sights or scoped (0.2–2) */
  adsSens: number
  invertY: boolean
  /** first-person field of view (70–110°; the game's own is 90) */
  fov: number
  /** gamepad right-stick look speed (× the game's own; 0.1–3) */
  padSens: number
  /** only the actions moved off their default */
  keys: Partial<Record<Action, string>>
}

const KEY = 'gubbe-settings'
export const DEFAULTS: Settings = { sens: 1, adsSens: 1, invertY: false, fov: 90, padSens: 1, keys: {} }
const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Settings> | null
    if (!raw || typeof raw !== 'object') return { ...DEFAULTS, keys: {} }
    const keys: Partial<Record<Action, string>> = {}
    if (raw.keys && typeof raw.keys === 'object') {
      for (const a of ACTIONS) { const k = (raw.keys as Record<string, unknown>)[a]; if (typeof k === 'string' && k.length < 32) keys[a] = k }
    }
    return {
      sens: clamp(raw.sens, 0.1, 3, 1), adsSens: clamp(raw.adsSens, 0.2, 2, 1), invertY: raw.invertY === true,
      fov: clamp(raw.fov, 70, 110, 90), padSens: clamp(raw.padSens, 0.1, 3, 1), keys,
    }
  } catch {
    return { ...DEFAULTS, keys: {} }
  }
}

export const settings: Settings = load()
const listeners: Array<() => void> = []

/** Called on every change (and now) */
export function onSettingsChange(fn: () => void) {
  listeners.push(fn)
  fn()
}

export function saveSettings(patch: Partial<Settings>) {
  Object.assign(settings, patch)
  for (const a of ACTIONS) if (settings.keys[a] === DEFAULT_KEYS[a]) delete settings.keys[a]
  try { localStorage.setItem(KEY, JSON.stringify(settings)) } catch { /* storage blocked: this visit only */ }
  rebuildRemap()
  for (const fn of listeners) fn()
}

export function resetSettings() {
  saveSettings({ ...DEFAULTS, keys: {} })
}

export const keyFor = (a: Action) => settings.keys[a] ?? DEFAULT_KEYS[a]

/** Actions that share a key with another (the second and later ones lose it) */
export function conflicts(): Map<Action, Action> {
  const seen = new Map<string, Action>()
  const out = new Map<Action, Action>()
  for (const a of ACTIONS) {
    const k = keyFor(a)
    const first = seen.get(k)
    if (first) out.set(a, first)
    else seen.set(k, a)
  }
  return out
}

/** A key's short name for the hints ("KeyW" → "W", "ShiftLeft" → "Shift") */
export function keyName(code: string) {
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6)
  if (code.startsWith('Arrow')) return code.slice(5) === 'Up' ? '↑' : code.slice(5) === 'Down' ? '↓' : code.slice(5) === 'Left' ? '←' : '→'
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift'
  if (code === 'ControlLeft' || code === 'ControlRight') return 'Ctrl'
  if (code === 'AltLeft' || code === 'AltRight') return 'Alt'
  if (code === 'Space') return 'Space'
  return code
}

// ---------------------------------------------------------------- the key remap
/** pressed code → the game's code (null: the key is now unbound) */
let remap = new Map<string, string | null>()
function rebuildRemap() {
  const m = new Map<string, string | null>()
  // a key goes to the first action that has it (the same order conflicts() reports)
  const claimed = new Set<string>()
  for (const a of ACTIONS) {
    const k = keyFor(a)
    if (claimed.has(k)) continue
    claimed.add(k)
    if (k !== DEFAULT_KEYS[a]) m.set(k, DEFAULT_KEYS[a])
  }
  // a default key no action has any more does nothing
  for (const a of ACTIONS) {
    const d = DEFAULT_KEYS[a]
    if (keyFor(a) !== d && !claimed.has(d)) m.set(d, null)
  }
  remap = m
}
rebuildRemap()

const forwarded = new WeakSet<Event>()
/** While the settings panel listens for a key, the remap stands aside */
export const remapState = { paused: false }

function onKey(e: KeyboardEvent) {
  if (forwarded.has(e) || remapState.paused || !remap.has(e.code)) return
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
  const to = remap.get(e.code)
  e.preventDefault()
  e.stopImmediatePropagation()
  if (!to) return
  const ev = new KeyboardEvent(e.type, {
    code: to, key: e.key, repeat: e.repeat, shiftKey: e.shiftKey, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey,
    bubbles: true, cancelable: true,
  })
  forwarded.add(ev)
  ;(e.target ?? document).dispatchEvent(ev)
}
window.addEventListener('keydown', onKey, true)
window.addEventListener('keyup', onKey, true)

// ---------------------------------------------------------------- the hint line and the help text
/** The four move keys as one word when they are single letters ("WASD") */
function moveKeys() {
  const ks = (['forward', 'left', 'back', 'right'] as Action[]).map((a) => keyName(keyFor(a)))
  return ks.every((k) => k.length === 1) ? ks.join('') : ks.join('/')
}
function slotKeys() {
  const ks = (['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7'] as Action[]).map((a) => keyName(keyFor(a)))
  return ks.join('') === '1234567' ? '1–7' : ks.join(' ')
}

/** The desktop hint line (index.html #instructions), from the bindings */
export function hintText() {
  return `Click mouse look | Right aim | ${moveKeys()} move | Scroll zoom | ${keyName(keyFor('camera'))} camera mode | Alt free look | ${keyName(keyFor('score'))} score | ${keyName(keyFor('use'))} interact / drive | V front | Z prone | ${keyName(keyFor('jump'))} jump | ${keyName(keyFor('sprint'))} sprint (scope: hold breath) | ${slotKeys()} weapons, ${keyName(keyFor('w0'))} fists | X mount | E emotes | Enter chat | Esc menu | Shift+Enter fullscreen`
}

/** Controls Help (Esc menu), from the bindings */
export function helpText() {
  const k = (a: Action) => keyName(keyFor(a))
  return `* Controls: ${moveKeys()} move | Click to capture the mouse (Esc frees it) | Right aim | Drag orbit when zoomed out | ${k('camera')} camera mode | F first person | Alt free look (hold) | ${k('score')} scoreboard (hold) | ${slotKeys()} weapons, ${k('w0')} fists, Q last, ${k('reload')} reload | ${k('sprint')} sprint; in the scope, hold breath | ${k('use')} interact, get in/out of a vehicle | X mount | Z prone | ${k('crouch')} crouch | ${k('jump')} jump | E emotes | Enter chat | Esc menu | Shift+Enter fullscreen`
}
