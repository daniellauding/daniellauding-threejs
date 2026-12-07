// Unit tests for src/env/themes.ts (parsing, formatting, the player's choice over the map's env).
//   node scripts/env-themes.test.mjs
import assert from 'node:assert/strict'
import { parseEnv, formatEnv, resolveEnv, isUntouched, cycle, TIMES, WEATHERS } from '../src/env/themes.ts'

let n = 0
const t = (name, fn) => { fn(); n++; console.log(`ok   ${name}`) }

t('single words fill one axis, the other stays auto', () => {
  assert.deepEqual(parseEnv('night'), { time: 'night', weather: 'auto' })
  assert.deepEqual(parseEnv('rain'), { time: 'auto', weather: 'rain' })
  assert.deepEqual(parseEnv('auto'), { time: 'auto', weather: 'auto' })
})
t('synonyms: dark, light, dawn', () => {
  assert.equal(parseEnv('dark').time, 'night')
  assert.equal(parseEnv('light').time, 'day')
  assert.equal(parseEnv('dawn').time, 'dusk')
})
t('combinations with + , space (a URL + arrives as a space), any case', () => {
  for (const s of ['night+rain', 'night,rain', 'night rain', 'Rain+NIGHT']) assert.deepEqual(parseEnv(s), { time: 'night', weather: 'rain' })
})
t('unknown words, empty and one axis twice are rejected', () => {
  for (const s of ['fog', '', '  ', 'day+night', 'rain+snow', null, undefined, 42]) assert.equal(parseEnv(s), null)
})
t('format round-trips every combination', () => {
  for (const time of TIMES) for (const weather of WEATHERS) assert.deepEqual(parseEnv(formatEnv({ time, weather })), { time, weather })
  assert.equal(formatEnv({ time: 'auto', weather: 'auto' }), 'auto')
  assert.equal(formatEnv({ time: 'dusk', weather: 'snow' }), 'dusk+snow')
})
t('auto follows the map; the player overrides each axis on its own', () => {
  assert.deepEqual(resolveEnv(parseEnv('auto')), { time: null, weather: 'clear' })
  assert.deepEqual(resolveEnv(parseEnv('auto'), 'night+snow'), { time: 'night', weather: 'snow' })
  assert.deepEqual(resolveEnv(parseEnv('day'), 'night+snow'), { time: 'day', weather: 'snow' })
  assert.deepEqual(resolveEnv(parseEnv('rain'), 'night+snow'), { time: 'night', weather: 'rain' })
  assert.deepEqual(resolveEnv(parseEnv('clear'), 'storm'), { time: null, weather: 'clear' })
  assert.deepEqual(resolveEnv(parseEnv('auto'), 'nonsense'), { time: null, weather: 'clear' })
})
t('untouched only when nothing changes', () => {
  assert.equal(isUntouched(resolveEnv(parseEnv('auto'))), true)
  assert.equal(isUntouched(resolveEnv(parseEnv('clear'))), true)
  assert.equal(isUntouched(resolveEnv(parseEnv('night'))), false)
  assert.equal(isUntouched(resolveEnv(parseEnv('auto'), 'rain')), false)
})
t('cycle wraps both ways', () => {
  assert.equal(cycle(TIMES, 'cycle'), 'auto')
  assert.equal(cycle(TIMES, 'auto', -1), 'cycle')
  assert.equal(cycle(WEATHERS, 'clear'), 'rain')
})
console.log(`${n} tests passed`)
