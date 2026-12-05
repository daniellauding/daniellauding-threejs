export interface MenuItem {
  label: string
  run: () => void
}

/**
 * Small context menu at the pointer (right-click on the chair, window, computer
 * or shelf). Plain buttons; Esc, a click outside or picking an item closes it.
 * Looks like the emote wheel (reads --bg/--ink/--muted from the page).
 */
export class ContextMenu {
  readonly el = document.createElement('div')
  open = false

  constructor() {
    this.el.className = 'me-menu'
    this.el.hidden = true
    this.el.addEventListener('click', this.onClick)
    this.el.addEventListener('keydown', this.onKey)
    document.addEventListener('pointerdown', this.onOutside, true)
    document.body.appendChild(this.el)
  }

  private items: MenuItem[] = []

  show(x: number, y: number, title: string, items: MenuItem[]) {
    this.items = items
    this.el.innerHTML =
      `<p>${title}</p>` + items.map((it, i) => `<button type="button" data-i="${i}">${it.label}</button>`).join('')
    this.el.hidden = false
    this.open = true
    // keep it inside the window
    const r = this.el.getBoundingClientRect()
    this.el.style.left = `${Math.round(Math.min(x, innerWidth - r.width - 8))}px`
    this.el.style.top = `${Math.round(Math.min(y, innerHeight - r.height - 8))}px`
    ;(this.el.querySelector('button') as HTMLButtonElement | null)?.focus({ preventScroll: true })
  }

  close() {
    this.open = false
    this.el.hidden = true
  }

  private onClick = (e: MouseEvent) => {
    const b = (e.target as HTMLElement).closest('button')
    if (!b) return
    const it = this.items[Number(b.dataset.i)]
    this.close()
    it?.run()
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      this.close()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const bs = [...this.el.querySelectorAll('button')]
    const i = bs.indexOf(document.activeElement as HTMLButtonElement)
    bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length]?.focus()
  }

  private onOutside = (e: PointerEvent) => {
    if (this.open && !this.el.contains(e.target as Node)) this.close()
  }

  dispose() {
    document.removeEventListener('pointerdown', this.onOutside, true)
    this.el.remove()
  }
}

export const MENU_CSS = `
.me-menu{position:fixed;z-index:61;min-width:180px;padding:6px;border-radius:14px;
  background:color-mix(in oklab,var(--bg,#fff) 92%,transparent);backdrop-filter:blur(12px);
  box-shadow:0 14px 30px -14px rgb(40 20 90 / .4),0 0 0 1px color-mix(in oklab,var(--ink,#2a2140) 7%,transparent);
  font:500 14px/1.3 var(--body,system-ui,sans-serif);color:var(--ink,#2a2140)}
.me-menu[hidden]{display:none}
.me-menu p{margin:4px 10px 6px;font-size:12px;color:var(--muted,#6b6480)}
.me-menu button{display:block;width:100%;min-height:40px;padding:0 10px;border:0;border-radius:9px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.me-menu button:hover,.me-menu button:focus-visible{background:color-mix(in oklab,var(--ink,#2a2140) 7%,transparent);outline:none}
`
