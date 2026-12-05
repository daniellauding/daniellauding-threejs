import type { Me } from './me'
import type { Lang } from './hints'

type Emote = 'dance' | 'coffee' | 'wave' | 'look' | 'lie' | 'sit' | 'lean' | 'sleep'

const ITEMS: [Emote, string, string, string][] = [
  ['dance', '💃', 'Dansa', 'Dance'],
  ['coffee', '☕', 'Kaffe', 'Coffee'],
  ['wave', '👋', 'Vinka', 'Wave'],
  ['look', '👀', 'Titta hit', 'Look here'],
  ['lie', '🛌', 'Ligg ner', 'Lie down'],
  ['sit', '🪑', 'Sätt dig', 'Sit down'],
  ['lean', '😌', 'Luta dig bakåt', 'Lean back'],
  ['sleep', '😴', 'Sov', 'Sleep'],
]

/**
 * Emote wheel (T): a ring of round buttons around his head. Digits pick, Esc or
 * a click outside closes. Same look as the page's own emote wheel; it reads the
 * host page's --bg/--ink/--muted/--ease-spring when they exist.
 */
export class EmoteWheel {
  readonly el = document.createElement('div')
  open = false
  private items = ITEMS
  private me: Me
  private lang: Lang
  private anchor: () => [number, number]

  constructor(me: Me, lang: Lang, anchor: () => [number, number]) {
    this.me = me
    this.lang = lang
    this.anchor = anchor
    this.el.className = 'me-wheel'
    this.el.hidden = true
    this.el.addEventListener('click', this.onClick)
    document.body.appendChild(this.el)
    document.addEventListener('pointerdown', this.onOutside, true)
  }

  /** Chair emotes are hidden where there is no chair (strip) */
  private visibleItems() {
    const chair = new Set<Emote>(['sit', 'lean', 'sleep'])
    return this.me.chairOn ? this.items : this.items.filter(([k]) => !chair.has(k))
  }

  toggle() {
    if (this.open) return this.close()
    const items = this.visibleItems()
    const n = items.length
    const arc = !this.me.chairOn
    const r = arc ? 96 : 100
    // strip (sits at the bottom of the window): an arc above his head; otherwise a ring
    const angle = (i: number) => (arc ? -Math.PI / 2 + (i - (n - 1) / 2) * 0.58 : -Math.PI / 2 + (i * Math.PI * 2) / n)
    this.el.innerHTML =
      items
        .map(([, icon, sv, en], i) => {
          const a = angle(i)
          const label = this.lang === 'sv' ? sv : en
          return `<button type="button" data-i="${i}" aria-label="${label}" style="--x:${(Math.cos(a) * r).toFixed(1)}px;--y:${(Math.sin(a) * r).toFixed(1)}px"><span aria-hidden="true">${icon}</span><i>${i + 1} · ${label}</i></button>`
        })
        .join('') + '<p aria-hidden="true">T</p>'
    let [x, y] = this.anchor()
    // keep the whole ring inside the window
    const m = r + 36
    x = Math.min(Math.max(x, m), innerWidth - m)
    y = Math.min(Math.max(y, m), innerHeight - (arc ? 40 : m))
    this.el.style.left = `${Math.round(x)}px`
    this.el.style.top = `${Math.round(y)}px`
    this.el.hidden = false
    this.open = true
  }

  close() {
    this.open = false
    this.el.hidden = true
  }

  /** 1-based index from a digit key */
  pick(i: number) {
    const it = this.visibleItems()[i]
    this.close()
    if (it) this.me.emote(it[0])
  }

  private onClick = (e: MouseEvent) => {
    const b = (e.target as HTMLElement).closest('button')
    if (b) this.pick(Number(b.dataset.i))
  }

  private onOutside = (e: PointerEvent) => {
    if (this.open && !this.el.contains(e.target as Node)) this.close()
  }

  dispose() {
    document.removeEventListener('pointerdown', this.onOutside, true)
    this.el.remove()
  }
}
