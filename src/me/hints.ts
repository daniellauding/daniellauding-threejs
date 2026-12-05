import type { Me } from './me'

export type Lang = 'sv' | 'en'

type Hint = [key: string, sv: string, en: string]

const SPACE = 'Space'

export type HintStyle = 'keys' | 'touch'

/** Touch: one quiet line per situation (gestures, not keys) */
function touchHints(m: Me): Hint[] {
  if (m.seatedNow) return [['', 'tryck på stolen för att resa dig · svep för att gå', 'tap the chair to stand up · swipe to walk']]
  return [['', 'svep för att gå · tryck på mig eller stolen · dra för att vrida, nyp för att zooma', 'swipe to walk · tap me or the chair · drag to turn, pinch to zoom']]
}

/** Only what works right now – changes with state and what he stands next to */
export function hintsFor(m: Me, style: HintStyle = 'keys'): Hint[] {
  if (style === 'touch') return touchHints(m)
  switch (m.state) {
    case 'seated':
    case 'ridingChair':
      return [
        ['WASD', 'åk', 'ride'],
        ['Shift', 'fortare', 'faster'],
        [SPACE, 'snurra', 'spin'],
        ['K', 'kaffe', 'coffee'],
        ['F', 'luta dig bakåt', 'lean back'],
        ['E', 'res dig', 'stand up'],
      ]
    case 'sipping':
      return []
    case 'leaningBack':
      return [['F', 'sitt upp', 'sit up'], [SPACE, 'snurra', 'spin'], ['E', 'res dig', 'stand up']]
    case 'sleeping':
      return [['', 'valfri tangent väcker', 'any key wakes him']]
    case 'sittingDown':
    case 'standingUp':
      return []
    case 'hanging':
      return [[SPACE, 'släpp', 'let go']]
    case 'held':
      return [['', 'släpp med fart för att kasta', 'let go with speed to throw']]
    case 'thrown':
      return []
    case 'walkToChair':
      return [['WASD', 'avbryt', 'cancel'], ['E', 'avbryt', 'cancel']]
  }
  const out: Hint[] = [['WASD', 'gå', 'walk'], ['Shift', 'spring', 'run'], ['C', 'smyg', 'sneak']]
  if (m.nearShelf()) out.push([SPACE, 'hoppa och häng i hyllan', 'jump and hang'])
  else if (m.nearDesk()) out.push([SPACE, 'hoppa upp på bordet', 'jump onto the desk'])
  else out.push([SPACE, 'hoppa', 'jump'])
  out.push(m.nearChair() ? ['E', 'sätt dig', 'sit down'] : ['E', 'gå till stolen', 'go to the chair'])
  out.push(['K', 'kaffe', 'coffee'], ['T', 'känslor', 'emotes'])
  return out
}

/** Quiet single line, bottom centre, grey text */
export class HintBar {
  readonly el = document.createElement('div')
  private last = ''

  private lang: Lang
  private extra: Hint[]
  style: HintStyle = 'keys'

  constructor(parent: HTMLElement, lang: Lang, extra: Hint[]) {
    this.lang = lang
    this.extra = extra
    this.el.className = 'me-hints'
    this.el.setAttribute('aria-live', 'polite')
    parent.appendChild(this.el)
  }

  update(m: Me) {
    const hints = [...hintsFor(m, this.style), ...(m.state === 'idle' || m.state === 'walk' ? this.extra : [])]
    const html = hints
      .map(([k, sv, en]) => `<span>${k ? `<kbd>${k}</kbd> ` : ''}${this.lang === 'sv' ? sv : en}</span>`)
      .join('')
    if (html === this.last) return
    this.last = html
    this.el.innerHTML = html
  }

  dispose() {
    this.el.remove()
  }
}

/** Inherits the host page's text colour, dimmed – works on light and dark pages */
export const HINT_CSS = `
.me-hints{position:absolute;left:0;right:0;bottom:12px;display:flex;flex-wrap:wrap;justify-content:center;gap:4px 14px;padding:0 16px;
  font:12px/1.5 system-ui,-apple-system,sans-serif;color:inherit;opacity:.5;pointer-events:none;text-align:center;user-select:none}
.me-hints kbd{font:inherit;font-weight:600}
.me-root:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
.me-hints[hidden]{display:none}
.me-wheel{position:fixed;z-index:60;width:0;height:0}
.me-wheel[hidden]{display:none}
.me-wheel p{position:absolute;left:-22px;top:-22px;width:44px;height:44px;margin:0;border-radius:50%;display:grid;place-items:center;
  font:600 13px/1 var(--body,system-ui,sans-serif);color:var(--muted,#6b6480);background:color-mix(in oklab,var(--bg,#fff) 80%,transparent);backdrop-filter:blur(10px)}
.me-wheel button{position:absolute;left:-28px;top:-28px;width:56px;height:56px;border-radius:50%;border:0;padding:0;cursor:pointer;color:inherit;
  background:color-mix(in oklab,var(--bg,#fff) 88%,transparent);backdrop-filter:blur(12px);
  box-shadow:0 10px 24px -12px rgb(40 20 90 / .35),0 0 0 1px color-mix(in oklab,var(--ink,#2a2140) 6%,transparent);
  transform:translate(var(--x),var(--y));transition:transform .35s var(--ease-spring,cubic-bezier(.34,1.56,.64,1))}
.me-wheel button:hover,.me-wheel button:focus-visible{transform:translate(var(--x),var(--y)) scale(1.15);outline:none}
.me-wheel button span{font-size:24px;line-height:56px}
.me-wheel button i{position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:4px;font:500 11px/1.3 var(--body,system-ui,sans-serif);font-style:normal;
  color:var(--muted,#6b6480);white-space:nowrap;opacity:0;transition:opacity .2s}
.me-wheel button:hover i,.me-wheel button:focus-visible i{opacity:1}
@media (prefers-reduced-motion:no-preference){.me-wheel:not([hidden]) button{animation:me-win .4s var(--ease-spring,cubic-bezier(.34,1.56,.64,1)) both}
  @keyframes me-win{from{transform:translate(0,0) scale(.4);opacity:0}}}
`
