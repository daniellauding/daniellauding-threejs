/**
 * "Click to play": shown after the browser took the mouse back (Esc) in a mode that
 * captures it. The whole view is the click target; the click only captures the mouse
 * again (it never reaches the game, so it does not fire).
 */
export function initPlayOverlay(onClick: () => void) {
  const el = document.createElement('div')
  el.id = 'play-overlay'
  el.className = 'hidden'
  el.innerHTML = '<button type="button" class="play-pill">Click to play</button>'
  el.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation() })
  el.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  el.addEventListener('contextmenu', (e) => e.preventDefault())
  document.body.appendChild(el)
  let shown = false
  return {
    show(on: boolean) {
      if (on === shown) return
      shown = on
      el.classList.toggle('hidden', !on)
    },
  }
}
