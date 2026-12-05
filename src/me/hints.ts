import type { Me } from './me'

export type Lang = 'sv' | 'en'

type Hint = [key: string, sv: string, en: string]

const SPACE = 'Space'

/** Only what works right now – changes with state and what he stands next to */
export function hintsFor(m: Me): Hint[] {
  switch (m.state) {
    case 'seated':
    case 'ridingChair':
      return [
        ['WASD', 'åk', 'ride'],
        ['Shift', 'fortare', 'faster'],
        [SPACE, 'snurra', 'spin'],
        ['F', 'luta dig bakåt', 'lean back'],
        ['E', 'res dig', 'stand up'],
      ]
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
  out.push(['H', 'vinka', 'wave'], ['B', 'dansa', 'dance'])
  return out
}

/** Quiet single line, bottom centre, grey text */
export class HintBar {
  readonly el = document.createElement('div')
  private last = ''

  private lang: Lang
  private extra: Hint[]

  constructor(parent: HTMLElement, lang: Lang, extra: Hint[]) {
    this.lang = lang
    this.extra = extra
    this.el.className = 'me-hints'
    this.el.setAttribute('aria-live', 'polite')
    parent.appendChild(this.el)
  }

  update(m: Me) {
    const hints = [...hintsFor(m), ...(m.state === 'idle' || m.state === 'walk' ? this.extra : [])]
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
`
