/**
 * Letters that get out of his way. The host page hands in a few text elements
 * (headline, intro); their text is split into per-letter spans (each word kept
 * together with nowrap so lines never re-break). Every letter sits on a spring
 * around its own place: he pushes the letters he walks through aside, a hop
 * close by knocks them loose and they settle back. Only transforms are touched,
 * so layout, selection and copy stay as they were.
 */
interface Letter {
  el: HTMLElement
  /** Which host element it belongs to */
  host: number
  /** Rest centre relative to the host's layout box (transforms ignored) */
  px: number
  py: number
  big: boolean
  ox: number
  oy: number
  vx: number
  vy: number
  r: number
  vr: number
  last: string
}

export interface Figure {
  /** His centre line on screen (client px): x, head top y, feet y */
  x: number
  top: number
  bottom: number
}

export class TextPush {
  private letters: Letter[] = []
  private hosts: HTMLElement[] = []
  private originals = new Map<HTMLElement, string>()
  private dirty = true
  private ro: ResizeObserver

  constructor(els: Element[]) {
    for (const el of els) if (el instanceof HTMLElement) this.split(el)
    this.ro = new ResizeObserver(() => (this.dirty = true))
    for (const h of this.hosts) this.ro.observe(h)
    document.fonts?.ready.then(() => (this.dirty = true))
    window.addEventListener('resize', this.onResize)
  }

  private onResize = () => {
    this.dirty = true
  }

  private split(host: HTMLElement) {
    this.originals.set(host, host.innerHTML)
    if (!host.hasAttribute('aria-label') && host.textContent) host.setAttribute('aria-label', host.textContent.trim().replace(/\s+/g, ' '))
    const walk = (node: Node) => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = child.textContent ?? ''
          if (!text.trim()) continue
          const frag = document.createDocumentFragment()
          for (const part of text.split(/(\s+)/)) {
            if (!part) continue
            if (/^\s+$/.test(part)) {
              frag.appendChild(document.createTextNode(part))
              continue
            }
            const word = document.createElement('span')
            word.style.whiteSpace = 'nowrap'
            word.setAttribute('aria-hidden', 'true')
            for (const ch of part) {
              const l = document.createElement('span')
              l.textContent = ch
              l.style.display = 'inline-block'
              word.appendChild(l)
              this.letters.push({ el: l, host: this.hosts.length, px: 0, py: 0, big: false, ox: 0, oy: 0, vx: 0, vy: 0, r: 0, vr: 0, last: '' })
            }
            frag.appendChild(word)
          }
          child.replaceWith(frag)
        } else if (child.nodeType === Node.ELEMENT_NODE && !/^(SCRIPT|STYLE|SVG|IMG)$/i.test((child as Element).tagName)) {
          walk(child)
        }
      }
    }
    walk(host)
    this.hosts.push(host)
  }

  /**
   * Re-read every letter's resting place (after layout changes), relative to its
   * host and from the layout (offset*), so neither the letters' own offsets nor a
   * page transform on an ancestor (panning text) skews it.
   */
  private measure() {
    const abs = (e: HTMLElement) => {
      let x = 0
      let y = 0
      for (let n: HTMLElement | null = e; n; n = n.offsetParent as HTMLElement | null) {
        x += n.offsetLeft
        y += n.offsetTop
      }
      return [x, y]
    }
    const hostAbs = this.hosts.map(abs)
    for (const l of this.letters) {
      const [x, y] = abs(l.el)
      const [hx, hy] = hostAbs[l.host]
      l.px = x - hx + l.el.offsetWidth / 2
      l.py = y - hy + l.el.offsetHeight / 2
      l.big = l.el.offsetHeight > 40
    }
    this.dirty = false
  }

  /** Hosts' current client positions (they may be transformed by the page) */
  private hostPos() {
    return this.hosts.map((h) => {
      const r = h.getBoundingClientRect()
      return [r.left, r.top]
    })
  }

  /** A hop at (x, y) client px: letters nearby jump loose */
  pop(x: number, y: number, strength = 1) {
    if (this.dirty) this.measure()
    const hp = this.hostPos()
    const R = 260
    for (const l of this.letters) {
      const dx = hp[l.host][0] + l.px - x
      const dy = hp[l.host][1] + l.py - y
      const d = Math.hypot(dx, dy)
      if (d > R) continue
      const f = (1 - d / R) * strength
      const n = d || 1
      l.vx += (dx / n) * 260 * f
      l.vy += (dy / n) * 120 * f - 380 * f
      l.vr += (Math.random() - 0.5) * 220 * f
    }
  }

  update(dt: number, fig: Figure | null) {
    if (!this.letters.length) return
    if (this.dirty) this.measure()
    const hp = this.hostPos()
    const h = Math.min(dt, 1 / 30)
    const R = 70
    for (const l of this.letters) {
      const cx = hp[l.host][0] + l.px
      const cy = hp[l.host][1] + l.py
      // where he pushes this letter to (0,0 when he is not near)
      let tx = 0
      let ty = 0
      if (fig && cy > fig.top - 20 && cy < fig.bottom + 20) {
        const dx = cx - fig.x
        const reach = R + (l.big ? 24 : 10)
        if (Math.abs(dx) < reach) {
          const f = 1 - Math.abs(dx) / reach
          tx = Math.sign(dx || 1) * f * (l.big ? 60 : 46)
          ty = -f * (l.big ? 34 : 10)
        }
      }
      // damped springs (offset towards the push target, rotation towards 0)
      l.vx += ((tx - l.ox) * 140 - l.vx * 16) * h
      l.vy += ((ty - l.oy) * 140 - l.vy * 16) * h
      l.vr += (-l.r * 120 - l.vr * 14) * h
      l.ox += l.vx * h
      l.oy += l.vy * h
      l.r += l.vr * h
      const still = Math.abs(l.ox) + Math.abs(l.oy) + Math.abs(l.r) < 0.15 && Math.abs(l.vx) + Math.abs(l.vy) < 1
      const t = still ? '' : `translate(${l.ox.toFixed(1)}px,${l.oy.toFixed(1)}px) rotate(${(l.r + l.ox * 0.25).toFixed(1)}deg)`
      if (t !== l.last) {
        l.el.style.transform = t
        l.last = t
      }
      if (still) {
        l.ox = l.oy = l.r = l.vx = l.vy = l.vr = 0
      }
    }
  }

  /** Put the text back exactly as it was */
  dispose() {
    this.ro.disconnect()
    window.removeEventListener('resize', this.onResize)
    for (const [host, html] of this.originals) host.innerHTML = html
    this.letters = []
  }
}
