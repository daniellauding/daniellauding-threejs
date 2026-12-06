/**
 * Stamina bar and cast bar, in the ammo panel's style (dark glass, 1px light
 * border, small caps label). DOM is written only when a value changes.
 */

const stamina = document.createElement('div')
const staminaFill = document.createElement('div')
const cast = document.createElement('div')
const castLabel = document.createElement('span')
const castTime = document.createElement('span')
const castFill = document.createElement('div')

let staminaShown = false
let staminaLow = false
let lastStamina = -1
let castShown = false
let lastCast = -1
let castText = ''

export function initHud() {
  stamina.id = 'tps-stamina'
  stamina.className = 'hidden'
  stamina.setAttribute('role', 'meter')
  stamina.setAttribute('aria-label', 'Stamina')
  stamina.setAttribute('aria-valuemin', '0')
  stamina.setAttribute('aria-valuemax', '100')
  const sLabel = document.createElement('span')
  sLabel.className = 'tps-label'
  sLabel.textContent = 'STAMINA'
  const track = document.createElement('div')
  track.className = 'tps-track'
  staminaFill.className = 'tps-fill'
  track.append(staminaFill)
  stamina.append(sLabel, track)

  cast.id = 'tps-cast'
  cast.className = 'hidden'
  cast.setAttribute('role', 'progressbar')
  cast.setAttribute('aria-live', 'polite')
  castLabel.className = 'tps-label'
  castTime.className = 'tps-time'
  const cTrack = document.createElement('div')
  cTrack.className = 'tps-track'
  castFill.className = 'tps-fill'
  cTrack.append(castFill)
  const row = document.createElement('div')
  row.className = 'tps-row'
  row.append(castLabel, castTime)
  cast.append(row, cTrack)

  // after the ammo panel in the DOM, so CSS can stack the bar above it while it shows
  document.body.append(stamina, cast)
}

/** value 0..1; shown while it is not full */
export function setStamina(value: number, exhausted: boolean) {
  const show = value < 0.999
  if (show !== staminaShown) {
    staminaShown = show
    stamina.classList.toggle('hidden', !show)
  }
  if (exhausted !== staminaLow) {
    staminaLow = exhausted
    stamina.classList.toggle('low', exhausted)
  }
  const q = Math.round(value * 100)
  if (q !== lastStamina) {
    lastStamina = q
    staminaFill.style.transform = `scaleX(${q / 100})`
    stamina.setAttribute('aria-valuenow', String(q))
  }
}

/** label + progress 0..1 while casting; null hides it (with a short "Interrupted" when given) */
export function setCast(label: string | null, progress = 0, total = 0) {
  if (label === null) {
    if (castShown) {
      castShown = false
      cast.classList.add('hidden')
      lastCast = -1
    }
    return
  }
  if (!castShown) {
    castShown = true
    cast.classList.remove('hidden', 'failed')
  }
  if (label !== castText) {
    castText = label
    castLabel.textContent = label
  }
  const q = Math.round(progress * 100)
  if (q !== lastCast) {
    lastCast = q
    castFill.style.transform = `scaleX(${q / 100})`
    castTime.textContent = total > 0 ? `${Math.max(0, total * (1 - progress)).toFixed(1)} s` : ''
  }
}

/** Flash the cast bar red with a reason, then hide it */
let failTimer = 0
export function failCast(reason: string) {
  castText = reason
  castLabel.textContent = reason
  castTime.textContent = ''
  cast.classList.remove('hidden')
  cast.classList.add('failed')
  castShown = true
  clearTimeout(failTimer)
  failTimer = window.setTimeout(() => {
    cast.classList.remove('failed')
    setCast(null)
  }, 700)
}
