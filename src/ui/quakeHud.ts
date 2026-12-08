import './quakeHud.css'
import type { WeaponId } from '../weapon/defs'
import { ORDER, WEAPONS } from '../weapon/defs'

/**
 * Classic bottom HUD: health and armour, the weapon slots (number, icon, ammo;
 * the one in hand lit, empty ones red, ones you do not have dim), a red vignette
 * when hurt and a centre line for deaths. Shown once there is something to show
 * (a weapon out or owned, less than full health, or a multiplayer match), so the
 * plain playground looks as before. Same glass panel as the ammo counter.
 * DOM is written only when a value changes.
 */

const SVG = 'http://www.w3.org/2000/svg'
const ICONS: Record<WeaponId | 'health' | 'armor', string> = {
  rail: 'M2 13h17l3-2h6v3h-6l-3 2H2z M8 16h3v4H8z',
  mg: 'M2 11h18v-2h6v2h2v3h-2v1H14l-1 5h-4l1-5H2z M16 15h4v3h-4z',
  rl: 'M2 9h22l4 2v3l-4 2H2z M10 16h3v5h-3z M6 6h6v3H6z',
  gr: 'M15 9a7 7 0 1 1-0.01 0z M13 4h5v4h-5z M18 5h6v2h-6z',
  sn: 'M1 14h19l2-1h7v2h-7l-2 1h-4l-3 4H9l1-4H1z M8 9h9v3H8z M10 12h2v1h-2z M14 12h2v1h-2z',
  pi: 'M6 9h19v5H14l-1 2h-3l-1 6H4l2-8H6z M17 14h3v2h-3z',
  kn: 'M3 17l14-7h9l-2 4H17L5 19z M17 10h2v4h-2z',
  fi: 'M7 11h16v3h2v7l-3 4H10l-3-4z M8 7h3v4H8z M12 6h3v5h-3z M16 6h3v5h-3z M20 7h3v4h-3z',
  health: 'M11 3h8v8h8v8h-8v8h-8v-8H3v-8h8z',
  armor: 'M15 3l11 4v7c0 7-5 11-11 14C9 25 4 21 4 14V7z',
}

function icon(name: keyof typeof ICONS) {
  const s = document.createElementNS(SVG, 'svg')
  s.setAttribute('viewBox', '0 0 30 30')
  s.setAttribute('aria-hidden', 'true')
  const p = document.createElementNS(SVG, 'path')
  p.setAttribute('d', ICONS[name])
  s.append(p)
  return s
}

export interface SlotState {
  owned: boolean
  ammo: number | null
  low: boolean
}

export class QuakeHud {
  readonly root = document.createElement('div')
  private hpEl = document.createElement('b')
  private arEl = document.createElement('b')
  private hpBox = document.createElement('div')
  private slots = new Map<WeaponId, { el: HTMLButtonElement; n: HTMLSpanElement; key: string }>()
  private vignette = document.createElement('div')
  private center = document.createElement('div')
  private shown = false
  private hp = -1
  private ar = -1
  private current: WeaponId | '' = ''
  private flashT = 0
  private centerTimer = 0

  constructor(onSelect: (w: WeaponId) => void) {
    this.root.id = 'q-hud'
    this.root.className = 'hidden'
    this.root.setAttribute('role', 'group')
    this.root.setAttribute('aria-label', 'Health and weapons')

    const vit = document.createElement('div')
    vit.className = 'q-vitals'
    this.hpBox.className = 'q-stat q-hp'
    this.hpBox.setAttribute('role', 'meter')
    this.hpBox.setAttribute('aria-label', 'Health')
    this.hpBox.setAttribute('aria-valuemin', '0')
    this.hpBox.setAttribute('aria-valuemax', '100')
    this.hpBox.append(icon('health'), this.hpEl)
    const arBox = document.createElement('div')
    arBox.className = 'q-stat q-ar'
    arBox.setAttribute('aria-label', 'Armour')
    arBox.append(icon('armor'), this.arEl)
    vit.append(this.hpBox, arBox)

    const row = document.createElement('div')
    row.className = 'q-slots'
    for (const id of ORDER) {
      const d = WEAPONS[id]
      const b = document.createElement('button')
      b.type = 'button'
      b.className = d.optional ? 'q-slot q-opt' : 'q-slot'
      b.dataset.w = id
      b.setAttribute('aria-label', `${d.name} (${d.slot})`)
      const k = document.createElement('span')
      k.className = 'q-key'
      k.textContent = String(d.slot)
      const n = document.createElement('span')
      n.className = 'q-n'
      b.append(k, icon(id), n)
      // touch: tap the icon to switch; mouse clicks too (not into the canvas)
      const pick = (e: Event) => { e.preventDefault(); e.stopPropagation(); onSelect(id) }
      b.addEventListener('touchstart', pick, { passive: false })
      b.addEventListener('mousedown', pick)
      b.addEventListener('click', (e) => e.stopPropagation())
      row.append(b)
      this.slots.set(id, { el: b, n, key: '' })
    }
    this.root.append(vit, row)

    this.vignette.id = 'q-vignette'
    this.vignette.setAttribute('aria-hidden', 'true')
    this.center.id = 'q-center'
    this.center.className = 'hidden'
    this.center.setAttribute('role', 'status')
    document.body.append(this.vignette, this.root, this.center)
  }

  show(on: boolean) {
    if (on === this.shown) return
    this.shown = on
    this.root.classList.toggle('hidden', !on)
    document.body.classList.toggle('q-hud-on', on)
  }

  set(hp: number, armor: number, current: WeaponId | '', slots: Record<WeaponId, SlotState>) {
    if (hp !== this.hp) {
      this.hp = hp
      this.hpEl.textContent = String(hp)
      this.hpBox.setAttribute('aria-valuenow', String(hp))
      this.hpBox.classList.toggle('low', hp <= 25)
    }
    if (armor !== this.ar) {
      this.ar = armor
      this.arEl.textContent = String(armor)
    }
    if (current !== this.current) {
      this.current = current
      for (const [id, s] of this.slots) s.el.classList.toggle('current', id === current)
    }
    for (const [id, s] of this.slots) {
      const st = slots[id]
      const key = `${st.owned ? 1 : 0}${st.low ? 1 : 0}${st.ammo ?? ''}`
      if (key === s.key) continue
      s.key = key
      s.el.classList.toggle('owned', st.owned)
      s.el.classList.toggle('low', st.owned && st.low)
      s.n.textContent = st.ammo === null ? '' : st.ammo === Infinity ? '∞' : String(st.ammo)
    }
  }

  /** Red vignette, stronger for bigger hits */
  hurt(amount: number) {
    this.flashT = Math.min(1, 0.35 + amount / 60)
    this.vignette.style.opacity = this.flashT.toFixed(2)
  }

  message(text: string, ms = 1800) {
    this.center.textContent = text
    this.center.classList.remove('hidden')
    clearTimeout(this.centerTimer)
    this.centerTimer = window.setTimeout(() => this.center.classList.add('hidden'), ms)
  }

  update(dt: number) {
    if (this.flashT <= 0) return
    this.flashT = Math.max(0, this.flashT - dt * 1.6)
    this.vignette.style.opacity = this.flashT.toFixed(2)
  }
}
