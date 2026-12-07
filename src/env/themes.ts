/**
 * Time of day and weather: what a player (or a map) can pick, independent of the map.
 *
 * Two axes that combine: a time of day (the light) and a weather (what falls,
 * what lies on the ground). `auto` on either axis means "what the map says":
 * the map's own `env` field (format.ts), or its own sky when it has none, so
 * the published maps look exactly as before until someone picks something.
 *
 * Written as text the same way everywhere (the URL's ?env=, a map's `env`,
 * /weather, localStorage): tokens joined by '+', e.g. `night`, `rain`,
 * `night+rain`, `dusk+snow`, `auto`. No three.js here (the map format and
 * the server import it).
 */

export type TimeOfDay = 'auto' | 'day' | 'dusk' | 'night' | 'cycle'
export type Weather = 'auto' | 'clear' | 'rain' | 'storm' | 'winter' | 'snow'

export interface EnvChoice {
  time: TimeOfDay
  weather: Weather
}

export const AUTO: EnvChoice = { time: 'auto', weather: 'auto' }

/** In the order the menu cycles through them */
export const TIMES: TimeOfDay[] = ['auto', 'day', 'dusk', 'night', 'cycle']
export const WEATHERS: Weather[] = ['auto', 'clear', 'rain', 'storm', 'winter', 'snow']

export const TIME_LABEL: Record<TimeOfDay, string> = { auto: 'Auto', day: 'Day', dusk: 'Dusk', night: 'Night', cycle: 'Day–night cycle' }
export const WEATHER_LABEL: Record<Weather, string> = { auto: 'Auto', clear: 'Clear', rain: 'Rain', storm: 'Storm', winter: 'Winter', snow: 'Snowfall' }

/** Words accepted for each axis (a few synonyms: light/dark, dawn) */
const TOKENS: Record<string, Partial<EnvChoice>> = {
  auto: { time: 'auto', weather: 'auto' },
  day: { time: 'day' }, light: { time: 'day' }, noon: { time: 'day' },
  dusk: { time: 'dusk' }, dawn: { time: 'dusk' },
  night: { time: 'night' }, dark: { time: 'night' },
  cycle: { time: 'cycle' },
  clear: { weather: 'clear' },
  rain: { weather: 'rain' },
  storm: { weather: 'storm' },
  winter: { weather: 'winter' },
  snow: { weather: 'snow' },
}

/**
 * Text → choice. An axis that is not named stays `auto`; null when a word is
 * unknown or one axis is named twice (`day+night`)
 */
export function parseEnv(text: string | null | undefined): EnvChoice | null {
  if (typeof text !== 'string') return null
  const words = text.toLowerCase().split(/[\s+,|]+/).filter(Boolean)
  if (!words.length) return null
  const out: EnvChoice = { ...AUTO }
  const named = { time: false, weather: false }
  for (const w of words) {
    const t = TOKENS[w]
    if (!t) return null
    if (w === 'auto') continue
    if (t.time) {
      if (named.time) return null
      named.time = true
      out.time = t.time
    }
    if (t.weather) {
      if (named.weather) return null
      named.weather = true
      out.weather = t.weather
    }
  }
  return out
}

/** Choice → text (`auto`, `night`, `rain`, `night+rain`) */
export function formatEnv(c: EnvChoice): string {
  const parts = [c.time !== 'auto' ? c.time : '', c.weather !== 'auto' ? c.weather : ''].filter(Boolean)
  return parts.length ? parts.join('+') : 'auto'
}

export interface ResolvedEnv {
  /** null: the map's (or playground's) own light */
  time: Exclude<TimeOfDay, 'auto'> | null
  weather: Exclude<Weather, 'auto'>
}

/** The player's choice over the map's own `env`: what is actually shown */
export function resolveEnv(choice: EnvChoice, mapEnv?: string | null): ResolvedEnv {
  const map = parseEnv(mapEnv) ?? AUTO
  const time = choice.time !== 'auto' ? choice.time : map.time !== 'auto' ? map.time : null
  const weather = choice.weather !== 'auto' ? choice.weather : map.weather !== 'auto' ? map.weather : 'clear'
  return { time, weather }
}

/** Nothing to change: the world looks as it does without this module */
export function isUntouched(r: ResolvedEnv): boolean {
  return r.time === null && r.weather === 'clear'
}

/** One step through an axis (the menu's buttons), `dir` -1 goes back */
export function cycle<T>(list: readonly T[], at: T, dir = 1): T {
  const i = list.indexOf(at)
  return list[(i + dir + list.length) % list.length]
}
