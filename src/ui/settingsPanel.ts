import {
  settings, saveSettings, resetSettings, onSettingsChange, conflicts, keyFor, keyName, remapState,
  ACTIONS, ACTION_LABEL, type Action, type Settings,
} from '../input/settings'

/**
 * Esc → Settings: sliders for mouse, aim/scope and gamepad look speed and the field of view,
 * invert Y, and a key for each main action (click, then press the key; Esc cancels). Every
 * change applies at once and is saved (src/input/settings.ts).
 */

type Slider = { key: 'sens' | 'adsSens' | 'padSens' | 'fov'; label: string; min: number; max: number; step: number; unit: string }
const SLIDERS: Slider[] = [
  { key: 'sens', label: 'Mouse sensitivity', min: 0.1, max: 3, step: 0.05, unit: '×' },
  { key: 'adsSens', label: 'Aim / scope sensitivity', min: 0.2, max: 2, step: 0.05, unit: '×' },
  { key: 'padSens', label: 'Gamepad look speed', min: 0.1, max: 3, step: 0.05, unit: '×' },
  { key: 'fov', label: 'Field of view (first person)', min: 70, max: 110, step: 1, unit: '°' },
]

export function initSettingsPanel(menuEl: HTMLElement) {
  const main = menuEl.querySelector('.menu-panel') as HTMLElement
  const panel = document.createElement('div')
  panel.className = 'menu-panel settings-panel'
  panel.hidden = true
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', 'Settings')
  panel.innerHTML = '<h2>Settings</h2>'
  menuEl.appendChild(panel)

  const fmt = (s: Slider, v: number) => (s.unit === '°' ? `${Math.round(v)}°` : `${v.toFixed(2)}×`)
  const outs = new Map<string, { input: HTMLInputElement; out: HTMLOutputElement; s: Slider }>()
  for (const s of SLIDERS) {
    const row = document.createElement('label')
    row.className = 'set-row'
    const id = `set-${s.key}`
    row.innerHTML = `<span>${s.label}</span><output for="${id}"></output>`
    const input = document.createElement('input')
    input.type = 'range'
    input.id = id
    input.min = String(s.min); input.max = String(s.max); input.step = String(s.step)
    input.addEventListener('input', () => saveSettings({ [s.key]: Number(input.value) } as Partial<Settings>))
    row.appendChild(input)
    panel.appendChild(row)
    outs.set(s.key, { input, out: row.querySelector('output')!, s })
  }
  const inv = document.createElement('label')
  inv.className = 'set-row set-check'
  inv.innerHTML = '<input type="checkbox" id="set-invert"> <span>Invert Y (mouse and gamepad)</span>'
  const invBox = inv.querySelector('input')!
  invBox.addEventListener('change', () => saveSettings({ invertY: invBox.checked }))
  panel.appendChild(inv)

  const keysTitle = document.createElement('h3')
  keysTitle.className = 'set-h3'
  keysTitle.textContent = 'Keys'
  panel.appendChild(keysTitle)
  const keyBtns = new Map<Action, { btn: HTMLButtonElement; warn: HTMLElement }>()
  let listening: Action | null = null
  for (const a of ACTIONS) {
    const row = document.createElement('div')
    row.className = 'set-key'
    const name = document.createElement('span')
    name.textContent = ACTION_LABEL[a]
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'menu-btn set-key-btn'
    btn.addEventListener('click', () => listen(a))
    const warn = document.createElement('small')
    warn.className = 'set-warn'
    warn.hidden = true
    row.append(name, btn, warn)
    panel.appendChild(row)
    keyBtns.set(a, { btn, warn })
  }

  const reset = document.createElement('button')
  reset.type = 'button'
  reset.className = 'menu-btn'
  reset.textContent = 'Reset to default'
  reset.addEventListener('click', () => resetSettings())
  const back = document.createElement('button')
  back.type = 'button'
  back.className = 'menu-btn'
  back.dataset.settings = 'back'
  back.textContent = 'Back'
  back.addEventListener('click', () => show(false))
  panel.append(reset, back)

  function listen(a: Action) {
    listening = a
    remapState.paused = true
    const { btn } = keyBtns.get(a)!
    btn.textContent = 'Press a key… (Esc: cancel)'
  }
  function stopListening() {
    listening = null
    remapState.paused = false
    sync()
  }
  // the next key while listening: bound (Esc cancels); nothing else hears it
  window.addEventListener('keydown', (e) => {
    if (!listening) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.code !== 'Escape') saveSettings({ keys: { ...settings.keys, [listening]: e.code } })
    stopListening()
  }, true)

  function sync() {
    for (const { input, out, s } of outs.values()) {
      const v = settings[s.key]
      input.value = String(v)
      out.textContent = fmt(s, v)
    }
    invBox.checked = settings.invertY
    const clash = conflicts()
    for (const [a, { btn, warn }] of keyBtns) {
      if (a !== listening) btn.textContent = keyName(keyFor(a))
      btn.setAttribute('aria-label', `${ACTION_LABEL[a]}: ${keyName(keyFor(a))}. Change`)
      const other = clash.get(a)
      warn.hidden = !other
      warn.textContent = other ? `Also ${ACTION_LABEL[other]}: this one is not used` : ''
    }
  }
  onSettingsChange(sync)

  function show(on: boolean) {
    if (!on && listening) stopListening()
    panel.hidden = !on
    main.hidden = on
    if (on) (panel.querySelector('input') as HTMLInputElement | null)?.focus()
  }
  return { show, get open() { return !panel.hidden } }
}
