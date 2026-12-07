import { mapHooks } from '../maps/hooks'
import {
  AUTO, TIMES, WEATHERS, TIME_LABEL, WEATHER_LABEL, parseEnv, formatEnv, resolveEnv, isUntouched, cycle,
  type EnvChoice,
} from './themes'

/**
 * Time of day and weather, the light part: the player's choice (Esc menu,
 * ?env=, /weather, remembered in localStorage) and the map's own `env`.
 * The three.js side (./weather) loads only once something other than the
 * map's own look is wanted, so the published game is unchanged until then.
 *
 * Visual and local: each player sees their own choice. A map's `env` is the
 * same for everyone on it (it is in the map file).
 */

const STORE = 'gubbe-env'

let choice: EnvChoice = { ...AUTO }
let weatherMod: Promise<typeof import('./weather')> | null = null
let rowEl: HTMLElement | null = null

function stored(): EnvChoice | null {
  try { return parseEnv(localStorage.getItem(STORE)) } catch { return null }
}

function store(c: EnvChoice) {
  try { localStorage.setItem(STORE, formatEnv(c)) } catch { /* storage blocked: the choice lasts this visit */ }
}

function mapEnv(): string | null {
  return mapHooks.active?.def.env ?? null
}

/** Push the choice (and the map's env) to the renderer, loading it the first time it is needed */
function sync() {
  const resolved = resolveEnv(choice, mapEnv())
  if (!weatherMod && isUntouched(resolved)) { label(); return }
  weatherMod ??= import('./weather')
  void weatherMod.then((w) => { w.startWeather(); w.setEnv(choice, resolveEnv(choice, mapEnv())) })
  label()
}

export function setChoice(c: EnvChoice, save = true) {
  choice = c
  if (save) store(c)
  sync()
}

export function getChoice(): EnvChoice {
  return choice
}

// ---------------------------------------------------------------- Esc menu: two buttons that cycle

function label() {
  if (!rowEl) return
  const map = parseEnv(mapEnv()) ?? AUTO
  const t = rowEl.querySelector<HTMLButtonElement>('[data-env="time"]')!
  const w = rowEl.querySelector<HTMLButtonElement>('[data-env="weather"]')!
  // "Auto" says what auto means on this map when the map has a look of its own
  const tAuto = choice.time === 'auto' && map.time !== 'auto' ? ` (${TIME_LABEL[map.time]})` : ''
  const wAuto = choice.weather === 'auto' && map.weather !== 'auto' ? ` (${WEATHER_LABEL[map.weather]})` : ''
  t.textContent = `Time: ${TIME_LABEL[choice.time]}${tAuto}`
  w.textContent = `Weather: ${WEATHER_LABEL[choice.weather]}${wAuto}`
  t.setAttribute('aria-label', `Time of day: ${TIME_LABEL[choice.time]}${tAuto}. Change`)
  w.setAttribute('aria-label', `Weather: ${WEATHER_LABEL[choice.weather]}${wAuto}. Change`)
}

/**
 * Adds the "Time / Weather" buttons to the Esc menu, under the environments. They carry
 * no data-action, so the menu's own click handler ignores them; the menu stays
 * open so the change shows behind it. Shift-click steps back.
 */
function mountMenuRow(menuEl: HTMLElement) {
  const panel = menuEl.querySelector('.menu-panel') ?? menuEl
  rowEl = document.createElement('div')
  rowEl.className = 'menu-env'
  // stacked like the maps group (labels such as "Weather: Auto (Snowfall)" need the full width)
  rowEl.style.cssText = 'display:flex;flex-direction:column;gap:8px'
  rowEl.setAttribute('role', 'group')
  rowEl.setAttribute('aria-label', 'Time of day and weather')
  rowEl.innerHTML = '<button type="button" class="menu-btn" data-env="time"></button><button type="button" class="menu-btn" data-env="weather"></button>'
  const divider = document.createElement('div')
  divider.className = 'menu-divider'
  // right after the environments (the world's look, together), else above the maps,
  // else at the end; any other section (the Game buttons) stays below its own divider
  const envs = panel.querySelectorAll('[data-action^="env-"]')
  const maps = panel.querySelector('.menu-maps')
  const before = envs.length ? envs[envs.length - 1].nextElementSibling
    : maps?.previousElementSibling?.classList.contains('menu-divider') ? maps.previousElementSibling : maps
  if (before) { panel.insertBefore(divider, before); panel.insertBefore(rowEl, before) }
  else { panel.appendChild(divider); panel.appendChild(rowEl) }
  rowEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-env]')
    if (!b) return
    const dir = e.shiftKey ? -1 : 1
    if (b.dataset.env === 'time') setChoice({ ...choice, time: cycle(TIMES, choice.time, dir) })
    else setChoice({ ...choice, weather: cycle(WEATHERS, choice.weather, dir) })
  })
  label()
}

// ---------------------------------------------------------------- /weather

function command(say: (m: string) => void) {
  return (text: string): boolean => {
    const m = text.trim().match(/^\/(?:weather|env)(?:\s+(.+))?$/i)
    if (!m) return false
    if (!m[1]) {
      say(`* Weather: ${formatEnv(choice)}${mapEnv() ? ` (this map: ${mapEnv()})` : ''}. Set with /weather <time> <weather>: ${TIMES.join(', ')} · ${WEATHERS.join(', ')} (e.g. /weather night rain, /weather auto)`)
      return true
    }
    const c = parseEnv(m[1])
    if (!c) { say(`* Unknown: "${m[1]}". Times: ${TIMES.join(', ')} · weathers: ${WEATHERS.join(', ')}`); return true }
    setChoice(c)
    say(`* Weather: ${formatEnv(c)}`)
    return true
  }
}

// ---------------------------------------------------------------- init

export interface WeatherDeps {
  menuEl: HTMLElement
  onMapChange: (fn: (id: string) => void) => void
  addChatCommand: (fn: (text: string) => boolean) => void
  say: (m: string) => void
}

/** ?env= wins for this visit (not saved: a shared link does not change your own setting) */
export function initWeather(d: WeatherDeps) {
  const param = new URLSearchParams(location.search).get('env')
  const fromUrl = param !== null ? parseEnv(param) : null
  if (param !== null && !fromUrl) console.warn(`?env=${param}: unknown (use e.g. night, rain, night+rain, auto)`)
  choice = fromUrl ?? stored() ?? { ...AUTO }
  mountMenuRow(d.menuEl)
  d.addChatCommand(command(d.say))
  d.onMapChange(() => sync())
  sync()
  if (new URLSearchParams(location.search).has('test')) {
    ;(window as unknown as { __weather: unknown }).__weather = {
      get choice() { return formatEnv(choice) },
      set: (text: string) => { const c = parseEnv(text); if (c) setChoice(c); return !!c },
      state: async () => (weatherMod ? (await weatherMod).weatherState : null),
      strike: async () => (weatherMod ? (await weatherMod).strike() : undefined),
    }
  }
}
