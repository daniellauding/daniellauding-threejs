import * as THREE from 'three'
import './scope.css'
import { camera } from '../scene'
import { keys } from '../input/keyboard'
import { aimHook } from '../input/aimHook'
import { SCOPE_FOV } from './defs'

/**
 * The sniper's scope. Aiming down sights (right mouse, gamepad LT, the touch AIM button)
 * with the sniper rifle in hand looks through it:
 *  - the FOV eases to 14° (scroll: 7°) through the camera rig's own ADS ramp
 *    (src/input/aimHook.ts: `fov`), and look sensitivity drops with the zoom (`look`)
 *  - a black vignette with a round sight picture and a duplex reticle (DOM, over the canvas);
 *    the viewmodel and the normal crosshair hide
 *  - the sight sways a little: less crouched, least prone, more on the move; Shift holds
 *    the breath for a few seconds (sprint is off while aiming, so Shift is free in the scope)
 * Nothing here runs unless the sniper is the weapon in hand.
 */

/** ADS FOV of the first-person rig (src/tps/camera.ts FPS_ADS_FOV): look speed scales from it */
const RIG_ADS_FOV = 30
/** Sway amplitude (radians) at the 14° zoom, standing still */
const SWAY = 0.0042
/** Breath: held this long, then it runs out and the sway is worse while he gets it back */
const BREATH = 4
const RECOVER = 2.5

const _q = new THREE.Quaternion()
const _e = new THREE.Euler(0, 0, 0, 'YXZ')

export interface ScopeInput {
  /** the sniper is in hand, raised, not holstered, alive */
  ready: boolean
  /** aiming (right mouse / LT / touch AIM) */
  aiming: boolean
  /** the rig's ADS blend 0..1 (src/tps/camera.ts rig.ads) */
  ads: number
  /** horizontal speed (m/s) */
  speed: number
  crouching: boolean
  prone: boolean
}

export class Scope {
  /** 0 = 14°, 1 = 7° */
  step = 0
  /** the scope picture is up (QA and the HUD) */
  on = false
  /** holding the breath now */
  holding = false
  /** 0..1 breath left */
  breath = 1
  /** the sway offset applied this frame (radians), for QA */
  readonly sway = { x: 0, y: 0 }
  private el = document.createElement('div')
  private zoomEl = document.createElement('span')
  private breathEl = document.createElement('i')
  private t = Math.random() * 10
  private tired = 0
  private active = false
  private shownStep = -1
  private shownBreath = ''
  private reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

  constructor() {
    this.el.id = 'sniper-scope'
    this.el.setAttribute('aria-hidden', 'true')
    this.el.innerHTML = `<svg class="sc-reticle" viewBox="-100 -100 200 200" preserveAspectRatio="xMidYMid meet">
      <g class="sc-thick"><path d="M-100 0H-34M34 0H100M0 34V100M0 -100V-34"/></g>
      <g class="sc-thin"><path d="M-34 0H-2M2 0H34M0 -34V-2M0 2V34"/></g>
      <g class="sc-dots">${[-24, -16, -8, 8, 16, 24].map((v) => `<circle cx="${v}" cy="0" r="0.9"/><circle cx="0" cy="${v}" r="0.9"/>`).join('')}</g>
      <circle class="sc-dot" cx="0" cy="0" r="0.8"/>
    </svg>
    <div class="sc-info"><span class="sc-name">SNIPER</span></div>`
    this.zoomEl.className = 'sc-zoom'
    const bar = document.createElement('span')
    bar.className = 'sc-breath'
    bar.title = 'Breath (hold Shift)'
    bar.append(this.breathEl)
    this.el.querySelector('.sc-info')!.append(this.zoomEl, bar)
    document.body.append(this.el)
    // scroll: zoom step while scoped (before the camera's own wheel zoom on the canvas)
    window.addEventListener('wheel', (e) => {
      if (!this.on) return
      e.preventDefault()
      e.stopImmediatePropagation()
      this.step = e.deltaY < 0 ? 1 : 0
    }, { capture: true, passive: false })
  }

  /** Nothing on screen and nothing written to the aim hook */
  get idle() {
    return !this.on && !this.active
  }

  get fov() {
    return SCOPE_FOV[this.step]
  }

  /** Magnification against the unzoomed first-person view (90°) */
  get power() {
    return Math.round(Math.tan(THREE.MathUtils.degToRad(45)) / Math.tan(THREE.MathUtils.degToRad(this.fov / 2)))
  }

  /**
   * Per frame, after the camera rig (src/weapon/arsenal.ts update). Writes the aim hook,
   * sways the camera and shows or hides the picture.
   */
  update(dt: number, s: ScopeInput) {
    const scoping = s.ready && s.aiming
    // the hook: our FOV while scoping and while easing back out (the rig's ADS ramp blends it)
    if (scoping) {
      this.active = true
      aimHook.fov = this.fov
      aimHook.look = this.fov / RIG_ADS_FOV
    } else if (this.active && (!s.ready || s.ads <= 0.001)) {
      this.active = false
      aimHook.fov = null
      aimHook.look = 1
    } else if (this.active) aimHook.look = 1
    const on = scoping && s.ads > 0.85
    if (on !== this.on) {
      this.on = on
      this.el.classList.toggle('on', on)
      document.body.classList.toggle('sniper-scoped', on)
      if (!on) { this.holding = false; this.step = 0 }
    }

    // breath: Shift holds it while scoped; it runs out, then needs a moment
    const want = on && !!(keys['ShiftLeft'] || keys['ShiftRight'])
    if (want && this.breath > 0 && this.tired <= 0) {
      this.holding = true
      this.breath = Math.max(0, this.breath - dt / BREATH)
      if (this.breath <= 0) this.tired = RECOVER
    } else {
      this.holding = false
      this.tired = Math.max(0, this.tired - dt)
      this.breath = Math.min(1, this.breath + dt / RECOVER)
    }

    // sway: a slow figure of eight, scaled by stance, movement and breath
    this.t += dt
    this.sway.x = this.sway.y = 0
    if (on) {
      const stance = s.prone ? 0.25 : s.crouching ? 0.55 : 1
      const move = 1 + Math.min(1, s.speed / 4) * 2.5
      const breath = this.holding ? 0.12 : this.tired > 0 ? 1.7 : 1
      const a = SWAY * stance * move * breath * (this.fov / SCOPE_FOV[0]) ** 0.5 * (this.reduceMotion ? 0.6 : 1)
      this.sway.x = Math.sin(this.t * 0.9) * a + Math.sin(this.t * 2.3) * a * 0.25
      this.sway.y = Math.sin(this.t * 1.8 + 0.6) * a * 0.6
      _e.set(this.sway.y, this.sway.x, 0)
      camera.quaternion.multiply(_q.setFromEuler(_e))
      camera.updateMatrixWorld()
    }

    if (this.on) {
      if (this.shownStep !== this.step) {
        this.shownStep = this.step
        this.zoomEl.textContent = `×${this.power}`
      }
      const b = `${Math.round(this.breath * 100)}${this.holding ? 'h' : ''}${this.tired > 0 ? 't' : ''}`
      if (b !== this.shownBreath) {
        this.shownBreath = b
        this.breathEl.style.transform = `scaleX(${this.breath.toFixed(2)})`
        this.el.classList.toggle('holding', this.holding)
        this.el.classList.toggle('tired', this.tired > 0)
      }
    }
  }

  /** Put down / switched away / died: straight out of the scope */
  drop() {
    if (this.active) { aimHook.fov = null; aimHook.look = 1; this.active = false }
    if (this.on) {
      this.on = false
      this.el.classList.remove('on')
      document.body.classList.remove('sniper-scoped')
    }
    this.step = 0
    this.holding = false
  }
}
