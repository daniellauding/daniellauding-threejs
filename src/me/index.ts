import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { Avatar } from './avatar'
import { Chair } from './chair'
import { DeskCorner } from './world'
import { Keys, STRIP_KEYS, type KeyMode } from './input'
import { OrbitRig, type CameraHome } from './camera'
import { Grab } from './grab'
import { HintBar, HINT_CSS, type Lang } from './hints'
import { Me } from './me'
import { BODY_RADIUS, type Bounds } from './physics'
import type { StateName } from './states'
import { StripTap, TouchControls, Wander, rayAt, screenOf as screenOfCam } from './touch'
import { EmoteWheel } from './wheel'
import { bytesOnlyImages } from './bytes-images'
import { Bubble, DragWalk, GamePad, StripSwipe } from './controls'
import { lineFor } from './lines'
import { TextPush } from './pushtext'
import { ContextMenu, MENU_CSS, type MenuItem } from './menu'
import { WINDOW } from './room'
import type { Activity } from './me'
import * as TUNING from './tuning'

export type { StateName } from './states'
export type { Activity } from './me'
export { Me } from './me'

/**
 * hero   – desk corner, chair, everything (keyboard + mouse)
 * strip  – "desktop dancer": only him, transparent, strolls along the whole width
 * mobile – the whole corner framed for a portrait phone, touch gestures
 */
export type SceneMode = 'hero' | 'strip' | 'mobile'

/** GLB files as bytes, for pages that cannot fetch (single-file embeds) */
export interface MeAssets {
  me: ArrayBuffer
  desk: ArrayBuffer
  chair: ArrayBuffer
}

export type EmoteName = 'dance' | 'coffee' | 'sit' | 'lean' | 'sleep' | 'wave' | 'lie' | 'look' | 'sideLie' | 'handstand'

export interface MountOptions {
  /** Folder with me.glb, desk.glb, chair.glb (default '/models/me/') */
  assetBase?: string
  /** Use these bytes instead of fetching from assetBase (GLTFLoader.parse, no network) */
  assets?: MeAssets
  /** Start mode (default 'hero'); switch later with handle.setMode() */
  mode?: SceneMode
  /** Strip: pixels the canvas may draw ABOVE the container, so hops never clip the head (default 0) */
  headroom?: number
  /** Strip: stroll on his own when nobody steers (default true; off under reduced motion) */
  wander?: boolean
  /** 'focus': keys only while the scene has focus. 'global': whole page while visible.
   *  Default 'focus', except the strip ('global' – it can't take focus). */
  keys?: KeyMode
  /** Show the shortcut line at the bottom (default true; never in the strip) */
  hints?: boolean
  lang?: Lang
  /** Walking/riding down against the front edge scrolls the host page (default false) */
  scrollOnWalk?: boolean
  /** Wheel zooms always, or only with Ctrl/Alt/⌘ held so the page can still scroll (default 'modifier') */
  wheelZoom?: 'always' | 'modifier'
  /** Wave hello once loaded (default true) */
  greet?: boolean
  /** CSS colour behind the scene, or null for transparent (default null) */
  background?: string | null
  /** Expose a test/debug API on the handle */
  debug?: boolean
  onState?: (to: StateName, from: StateName) => void
  /** What he does changed (typing, testing, sleeping, coffee …) + the case on his screen */
  onActivity?: (activity: Activity, caseName: string) => void
  /** Let him say a fitting line now and then while nobody steers (default false) */
  chatter?: boolean
  /** Hero: text elements whose letters he pushes aside (split into letter spans; restored on destroy) */
  pushText?: Element[]
  /** Hero: page elements that slide the other way when the camera follows him past the edge */
  panEls?: Element[]
  /** O near the desk / seated: open the page's computer menu */
  onComputer?: () => void
  /** Sunset through the window (default true; the visitor's toggle is remembered) */
  view?: boolean
  /** A real picture for the view (bytes or URL); the painted sunset is the fallback */
  viewImage?: ArrayBuffer | string
  /** From behind the wall: a facade with the window into the room, sand and sea (default true) */
  outside?: boolean
  /** Hero framing in the container, 0..1 across its width: where the desk corner sits and where he starts */
  frame?: { deskX?: number; startX?: number }
  /** Page sections he can pull up into view (next/prev section, N, drag up from the bottom of the hero) */
  sections?: Element[]
  /** Lights switched off/on (L / emote): the page can follow with a dark theme */
  onLights?: (on: boolean) => void
}

export interface MeHandle {
  me: Me
  readonly mode: SceneMode
  /** Switch mode in place (keeps the loaded models) */
  setMode(mode: SceneMode): void
  /** Same as the emote wheel / K; false when it can't happen right now */
  emote(name: EmoteName): boolean
  /** Hop (or spin the chair while seated) */
  hop(): void
  /** Walk to a spot across the scene: 0 = left edge of the view, 1 = right edge */
  walkTo(xNorm: number): void
  /** A step to the left (-1) or right (1) of the view */
  step(dir: -1 | 1): void
  /** Open/close the emote wheel (T; long-press on him on touch) */
  toggleWheel(): void
  /** Camera close-up on the monitor (Z / click on the screen); null toggles */
  zoomScreen(on?: boolean): void
  /** Window casements (V) */
  openWindow(on?: boolean): void
  /** Scroll to the next/previous page section (opts.sections); next: he pulls it up */
  nextSection(): void
  prevSection(): void
  /** Room lights (L); off = night: dark room, glowing screen and window, a warm lamp */
  setLights(on: boolean): void
  /** Sunset view through the window on/off (remembered in localStorage) */
  setView(on: boolean): void
  /** Speech bubble; while it shows and nobody steers he stands still facing the camera.
   *  Asleep he only says "Zzz…"; the bubble closes when what he does changes. */
  say(text: string, seconds?: number): void
  /** What he is doing right now + the case on his screen */
  activity(): { activity: Activity; caseName: string }
  /** A line that matches what he is doing (null = he should stay quiet) */
  line(): string | null
  destroy(): void
  /** Present when opts.debug */
  debug?: MeDebug
}

export interface MeDebug {
  pause(): void
  resume(): void
  /** Advance the simulation by `seconds` in 1/60 s steps and render */
  step(seconds: number): void
  render(): void
  view(yaw: number, pitch: number, distance: number, target?: [number, number, number]): void
  place(x: number, z: number, yaw: number): void
  placeChair(x: number, z: number, yaw: number): void
  chairHome(): void
  press(code: string): void
  release(code: string): void
  hold(code: string, seconds: number): void
  /** Simulate a grab-and-throw: world velocity of release */
  throwWith(vx: number, vy: number, vz: number, from?: [number, number, number]): void
  metrics(): Record<string, unknown>
  /** Page (client) coordinates of a world point */
  screenOf(x: number, y: number, z: number): [number, number]
  hints(): string
  cameraYaw(): number
  /** Client rect of the canvas (strip: taller than the container by headroom) */
  canvasRect(): [number, number, number, number]
  /** Live tuning objects (mutable, for experiments) */
  tuning: typeof TUNING
  /** The letter pusher (tests) */
  push(): unknown
  /** A few three.js classes for probes in tests (not the whole namespace: that would defeat tree-shaking) */
  three: { Vector3: typeof THREE.Vector3; Raycaster: typeof THREE.Raycaster }
}

const ASSETS = ['me', 'desk', 'chair'] as const

const BOUNDS: Record<Exclude<SceneMode, 'strip'>, Bounds> = {
  // hero: free roam far out into the empty floor (the camera follows him)
  hero: { minX: -14, maxX: 14, minZ: -9, maxZ: 9, ceiling: 3.6 },
  mobile: { minX: -1.7, maxX: 2.2, minZ: -1.9, maxZ: 1.0, ceiling: 3.2 },
}
const HERO_VIEW: CameraHome = { yaw: 0, pitch: 0.17, distance: 7.6, target: new THREE.Vector3(0.2, 0.85, -0.3) }
const START: Record<SceneMode, [number, number, number]> = { hero: [-0.9, 0.3, 0.25], mobile: [-0.45, 0.35, 0.3], strip: [0, 0, 0] }

/**
 * Mount the interactive character + desk corner into any element.
 * The element should have a size (the canvas fills it).
 */
export async function mountMe(container: HTMLElement, opts: MountOptions = {}): Promise<MeHandle> {
  const base = opts.assetBase ?? '/models/me/'
  const headroom = Math.max(0, opts.headroom ?? 0)
  let mode: SceneMode = opts.mode ?? 'hero'
  const lang = opts.lang ?? (document.documentElement.lang === 'sv' ? 'sv' : 'en')

  if (!document.getElementById('me-hints-css')) {
    const st = document.createElement('style')
    st.id = 'me-hints-css'
    st.textContent = HINT_CSS + MENU_CSS
    document.head.appendChild(st)
  }
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative'
  const ownTabindex = !container.hasAttribute('tabindex')
  container.classList.add('me-root')
  if (opts.background) container.style.background = opts.background

  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;touch-action:none'
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', lang === 'sv' ? 'Daniel i 3D vid sitt skrivbord' : 'Daniel in 3D at his desk')
  container.appendChild(canvas)

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, stencil: true, preserveDrawingBuffer: !!opts.debug })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 0.95
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap

  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environmentIntensity = 0.45
  const hemi = new THREE.HemisphereLight(0xffffff, 0xcfc3f5, 1.1)
  scene.add(hemi)
  const sun = new THREE.DirectionalLight(0xfff6ee, 1.5)
  const SUN_OFFSET = new THREE.Vector3(-2.5, 6, 4)
  sun.position.copy(SUN_OFFSET)
  scene.add(sun.target)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.camera.left = -5
  sun.shadow.camera.right = 5
  sun.shadow.camera.top = 5
  sun.shadow.camera.bottom = -5
  sun.shadow.bias = -0.0005
  sun.shadow.normalBias = 0.02
  scene.add(sun)
  const rim = new THREE.DirectionalLight(0xb9a6ff, 1.0)
  rim.position.set(3, 2, -3)
  scene.add(rim)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.16 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)
  // bytes in → no URL, no fetch, also for the textures inside the GLBs
  if (opts.assets) loader.register(bytesOnlyImages)
  const [meG, deskG, chairG] = (await Promise.all(
    ASSETS.map((f) => (opts.assets ? loader.parseAsync(opts.assets[f], '') : loader.loadAsync(`${base}${f}.glb`))),
  )) as GLTF[]

  const bounds: Bounds = { ...BOUNDS.hero }
  const deskYaw = -0.35
  const desk = new DeskCorner(deskG, new THREE.Vector3(1.05, 0, -0.75), deskYaw, { outside: opts.outside })
  if (opts.viewImage) {
    // bytes: decoded without a URL or fetch; a URL: an <img> (img-src)
    const src = opts.viewImage
    const ready = typeof src === 'string'
      ? new Promise<HTMLImageElement>((ok, no) => {
          const im = new Image()
          im.onload = () => ok(im)
          im.onerror = no
          im.src = src
        })
      : createImageBitmap(new Blob([src]))
    ready.then((img) => desk.window.setViewImage(img)).catch(() => {
      /* keep the painted view */
    })
  }
  scene.add(desk.group)
  const chair = new Chair(chairG)
  const home = new THREE.Vector3(0, 0, desk.deskBox.max.z + 0.26).applyMatrix4(desk.group.matrixWorld)
  chair.setHome(home, deskYaw + Math.PI)
  scene.add(chair.group)

  const avatar = new Avatar(meG)
  scene.add(avatar.root)

  const rig = new OrbitRig(HERO_VIEW, canvas, opts.wheelZoom ?? 'modifier')
  // strip: straight side view, orthographic so "the whole width" is exact in pixels
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60)
  const STRIP_PITCH = 0.08
  ortho.position.set(0, Math.sin(STRIP_PITCH) * 20, Math.cos(STRIP_PITCH) * 20)
  ortho.rotation.x = -STRIP_PITCH
  const camera = () => (mode === 'strip' ? ortho : rig.camera)

  const keys = new Keys(container, opts.keys ?? 'focus')
  const fullKeys = keys.owned
  const me = new Me(avatar, chair, desk, keys, rig, bounds)
  me.pos.set(START.hero[0], 0, START.hero[1])
  me.yaw = START.hero[2]
  if (opts.onState) me.onState(opts.onState)
  const grab = new Grab(canvas, me, rig)
  const touch = new TouchControls(canvas, me, rig)
  const stripTap = new StripTap(canvas, me, camera)
  const wander = new Wander()
  const dragWalk = new DragWalk(canvas, me, rig)
  const pad = new GamePad(container, canvas, me, rig, lang)
  const stripSwipe = new StripSwipe(container, me)
  const bubble = new Bubble(container)
  me.faceCamera = () => {
    if (mode === 'strip') return 0
    const c = rig.camera.position
    return Math.atan2(c.x - me.pos.x, c.z - me.pos.z)
  }
  // focus ring only for keyboard users: a click marks the focus as pointer focus
  container.addEventListener('pointerdown', () => container.setAttribute('data-pointer', ''), true)
  const onTab = (e: KeyboardEvent) => {
    if (e.key === 'Tab') container.removeAttribute('data-pointer')
  }
  window.addEventListener('keydown', onTab, true)
  // keyboard focus on click (mouse/pen); a touch should not draw a focus ring
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' && mode !== 'strip') container.focus({ preventScroll: true })
  })
  const hints = opts.hints === false ? null : new HintBar(container, lang, [])
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const headPoint = (): [number, number] => {
    const p = me.avatar.root.position
    return screenOfCam(camera(), canvas.getBoundingClientRect(), p.x, p.y + 1.15, p.z)
  }
  const wheel = new EmoteWheel(me, lang, headPoint)

  // ---- room: window, view, monitor close-up, computer
  const VIEW_KEY = 'me-view'
  let viewOn = opts.view !== false
  try {
    const v = localStorage.getItem(VIEW_KEY)
    if (v) viewOn = v === 'on'
  } catch {
    /* storage blocked: use the option */
  }
  desk.window.setView(viewOn)
  const setView = (on: boolean) => {
    viewOn = on
    desk.window.setView(on)
    try {
      localStorage.setItem(VIEW_KEY, on ? 'on' : 'off')
    } catch {
      /* not remembered, still switched */
    }
  }
  const openWindow = (on?: boolean) => desk.window.setOpen(on ?? !desk.window.isOpen)
  wheel.onRoom = (item) => (item === 'window' ? openWindow() : item === 'lights' ? setLights(!lightsOn) : setView(!viewOn))

  // ---- right-click: the object's own menu (chair, window, computer, shelf), empty floor: the emote wheel
  const menu = new ContextMenu()
  const sv = lang === 'sv'
  const T = (a: string, b: string) => (sv ? a : b)
  const wp = new THREE.Vector3()
  const near = (x: number, y: number, p: THREE.Vector3, r: number) => {
    const [sx, sy] = screenOfCam(camera(), canvas.getBoundingClientRect(), p.x, p.y, p.z)
    return Math.hypot(x - sx, y - sy) < r
  }
  const objectMenu = (x: number, y: number): [string, MenuItem[]] | null => {
    if (mode === 'strip') return null
    if (near(x, y, chair.seatPoint(wp), 70)) {
      const items: MenuItem[] = [
        me.seatedNow
          ? { label: T('Res dig', 'Stand up'), run: () => me.state !== 'sittingDown' && me.state !== 'standingUp' && me.go('standingUp') }
          : { label: T('Sätt dig', 'Sit down'), run: () => me.emote('sit') },
      ]
      if (me.seatedNow) items.push({ label: T('Hoppa med stolen', 'Hop the chair'), run: () => chair.hop() })
      if (!me.atDesk() && !me.seatedNow) items.push({ label: T('Ställ stolen vid bordet', 'Push the chair to the desk'), run: () => (chair.homing = true) })
      items.push({ label: T('Snurra stolen', 'Spin the chair'), run: () => (chair.spin += 8) })
      return [T('Stolen', 'Chair'), items]
    }
    desk.monitor(mc, mn)
    if (near(x, y, mc, 80)) {
      const items: MenuItem[] = [{ label: rig.focused ? T('Tillbaka', 'Back') : T('Närbild på skärmen', 'Screen close-up'), run: () => zoomScreen() }]
      if (opts.onComputer) items.push({ label: T('Öppna datorn', 'Open the computer'), run: () => opts.onComputer!() })
      return [T('Datorn', 'Computer'), items]
    }
    wp.set((WINDOW.x0 + WINDOW.x1) / 2, (WINDOW.y0 + WINDOW.y1) / 2, desk.wallZ).applyMatrix4(desk.group.matrixWorld)
    if (near(x, y, wp, 110)) {
      return [
        T('Fönstret', 'Window'),
        [
          { label: desk.window.isOpen ? T('Stäng fönstret', 'Close the window') : T('Öppna fönstret', 'Open the window'), run: () => openWindow() },
          { label: viewOn ? T('Utsikt av', 'View off') : T('Utsikt på', 'View on'), run: () => setView(!viewOn) },
        ],
      ]
    }
    if (near(x, y, desk.shelf.grip, 80)) {
      return [
        T('Hyllan', 'Shelf'),
        [
          {
            label: T('Hoppa upp och häng', 'Jump up and hang'),
            run: () => {
              if (!me.grounded) return
              const s = desk.shelf
              me.steer = s.grip.clone().addScaledVector(s.out, 0.22).setY(0)
              me.steerRun = false
              me.onArrive = () => (me.pendingHop = true)
            },
          },
        ],
      ]
    }
    return null
  }
  let rdown: { x: number; y: number; t: number } | null = null
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 2) rdown = { x: e.clientX, y: e.clientY, t: performance.now() }
  })
  const onRightUp = (e: PointerEvent) => {
    if (e.button !== 2 || !rdown) return
    const d = rdown
    rdown = null
    // a right-drag turns the camera; only a click opens a menu
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 700) return
    wheel.close()
    const m = objectMenu(e.clientX, e.clientY)
    if (m) menu.show(e.clientX, e.clientY, m[0], m[1])
    else wheel.toggle()
  }
  window.addEventListener('pointerup', onRightUp)
  const mc = new THREE.Vector3()
  const mn = new THREE.Vector3()
  const zoomScreen = (on?: boolean) => {
    const next = on ?? !rig.focused
    if (!next || mode === 'strip') return rig.focus(null)
    desk.monitor(mc, mn)
    // close enough that the monitor fills the view, with a little air
    const v = THREE.MathUtils.degToRad(rig.camera.fov) / 2
    // fit the monitor (0.85 × 0.42 m + air), but never further back than the room in
    // front of the wall allows, and never nearer than the near plane needs
    const dist = THREE.MathUtils.clamp(Math.max(0.3 / Math.tan(v), 0.52 / (Math.tan(v) * rig.camera.aspect)), 0.5, 2.4)
    rig.focus(mc.clone().addScaledVector(mn, dist).add(new THREE.Vector3(0, 0.02, 0)), mc.clone())
  }
  const screenHit = (x: number, y: number, r: number) => {
    desk.monitor(mc, mn)
    const [sx, sy] = screenOfCam(rig.camera, canvas.getBoundingClientRect(), mc.x, mc.y, mc.z)
    return Math.hypot(x - sx, y - sy) < r
  }
  // click on the monitor: close-up; any click while close: back (runs before grab/drag-walk)
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (mode !== 'hero' || e.button !== 0) return
      if (rig.focused || screenHit(e.clientX, e.clientY, 60)) {
        zoomScreen(!rig.focused)
        e.stopImmediatePropagation()
      }
    },
    true,
  )

  // ---- letters he pushes aside, page text that pans with the camera
  const push = opts.pushText?.length ? new TextPush(opts.pushText) : null
  const panEls = (opts.panEls ?? []).filter((e): e is HTMLElement => e instanceof HTMLElement)
  let panX = 0
  me.onState((to, from) => {
    if (!push || mode !== 'hero' || reduced) return
    if (to === 'jump' && ['idle', 'walk', 'run', 'sneak', 'duck', 'dance', 'wave'].includes(from)) {
      const p = me.avatar.root.position
      const [x, y] = screenOfCam(camera(), canvas.getBoundingClientRect(), p.x, p.y + 1.2, p.z)
      push.pop(x, y, me.state === 'jump' ? 1 : 0.6)
    }
  })
  const textStep = (dt: number) => {
    if (push) {
      let fig = null
      if (mode === 'hero' && !reduced && onScreen) {
        const r = canvas.getBoundingClientRect()
        const p = me.avatar.root.position
        const [x, top] = screenOfCam(camera(), r, p.x, p.y + 1.9, p.z)
        const [, bottom] = screenOfCam(camera(), r, p.x, p.y, p.z)
        fig = { x, top, bottom }
      }
      push.update(dt, fig)
    }
    if (panEls.length) {
      // how far the follow camera has moved the corner on screen → the text moves with it
      let want = 0
      if (mode === 'hero' && !reduced && !rig.focused) {
        const r = canvas.getBoundingClientRect()
        // where the camera would look with the usual light follow; the extra follow past the edge is the pan
        const t0 = mc.copy(HERO_VIEW.target).lerp(me.pos, 0.35).setY(HERO_VIEW.target.y)
        const [hx] = screenOfCam(rig.camera, r, t0.x, t0.y, t0.z)
        want = THREE.MathUtils.clamp(hx - (r.left + r.width / 2 - rig.viewShift), -innerWidth, innerWidth)
        if (Math.abs(want) < 2) want = 0
      }
      if (Math.abs(want - panX) > 0.3 || (want === 0 && panX !== 0)) {
        panX = Math.abs(want) < 0.5 ? 0 : want
        for (const el of panEls) el.style.transform = panX ? `translateX(${panX.toFixed(1)}px)` : ''
      }
    }
  }
  touch.onLongPress = () => wheel.toggle()
  pad.onEmotes = () => wheel.toggle()
  pad.onTap = (x, y) => touch.tap(x, y)
  stripTap.onLongPress = () => wheel.toggle()
  keys.onPress((code) => {
    if (code === 'KeyT') return wheel.toggle()
    if (code === 'Escape') {
      if (rig.focused) zoomScreen(false)
      return wheel.close()
    }
    if (mode !== 'strip') {
      if (code === 'KeyV') return openWindow()
      if (code === 'KeyZ') return zoomScreen()
      if (code === 'KeyO' && (me.seatedNow || me.nearDesk() || me.chairDistance() < 1.6)) return opts.onComputer?.()
      if (code === 'KeyL') return setLights(!lightsOn)
      if (code === 'KeyN') return keys.shift ? prevSection() : nextSection()
    }
    const d = /^Digit([1-9])$/.exec(code)
    if (d && wheel.open) wheel.pick(Number(d[1]) - 1)
  })

  // ---- framing per mode
  /** Strip: px per metre so he plus a hop fit the canvas; lane = the full width */
  let stripK = 60
  const frameStrip = (w: number, h: number) => {
    const ch = h + headroom
    const apex = (TUNING.JUMP_VELOCITY_STRIP ** 2) / (2 * 17)
    const need = 1.8 + apex + 0.16
    stripK = Math.max(8, Math.min((ch - 4) / need, (h - 4) / 1.9))
    const bottom = 5 / stripK
    ortho.left = -w / 2 / stripK
    ortho.right = w / 2 / stripK
    ortho.bottom = -bottom
    ortho.top = ch / stripK - bottom
    ortho.updateProjectionMatrix()
    const half = Math.max(0.3, w / 2 / stripK - 0.32)
    bounds.minX = -half
    bounds.maxX = half
    bounds.minZ = -BODY_RADIUS
    bounds.maxZ = BODY_RADIUS
    bounds.ceiling = 3
    me.pos.x = THREE.MathUtils.clamp(me.pos.x, -half + BODY_RADIUS, half - BODY_RADIUS)
  }
  /** Mobile: portrait-friendly orbit home that keeps both him and the desk in view */
  let mobileW = 0
  const frameMobile = (w: number, h: number, force: boolean) => {
    rig.camera.fov = 36
    rig.camera.updateProjectionMatrix()
    if (!force && Math.abs(w - mobileW) < 2) return
    mobileW = w
    const vf = THREE.MathUtils.degToRad(36)
    const hf = 2 * Math.atan(Math.tan(vf / 2) * (w / Math.max(h, 1)))
    // fit ≈ 3.7 m across (him at the left, the desk's far end at the right) and ≈ 2.6 m tall
    const dist = THREE.MathUtils.clamp(Math.max(1.85 / Math.tan(hf / 2), 1.25 / Math.tan(vf / 2)), 5, 16)
    rig.setHome({ yaw: 0.12, pitch: 0.26, distance: dist, target: new THREE.Vector3(0.5, 1.12, -0.3) })
    // pinch never makes the corner tiny or fills the screen with his face
    pad.minDist = touch.minDist = dist * 0.6
    pad.maxDist = touch.maxDist = dist * 1.3
  }

  // ---- hero framing (opts.frame): shift the picture so the desk corner sits at deskX
  /** The hero home camera (no follow), with the current shift, for framing maths */
  const homeCam = (w: number, h: number, shift: number) => {
    const cam = rig.camera.clone()
    const H = HERO_VIEW
    const c = Math.cos(H.pitch)
    cam.position.set(H.target.x + Math.sin(H.yaw) * c * H.distance, H.target.y + Math.sin(H.pitch) * H.distance, H.target.z + Math.cos(H.yaw) * c * H.distance)
    cam.lookAt(H.target)
    cam.aspect = w / Math.max(h, 1)
    if (shift) cam.setViewOffset(w, h, shift, 0, w, h)
    else cam.clearViewOffset()
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    return cam
  }
  const frameHero = (w: number, h: number) => {
    const fx = opts.frame?.deskX
    if (mode !== 'hero' || fx == null || !w) {
      rig.viewShift = 0
      return
    }
    const v = desk.group.position.clone().project(homeCam(w, h, 0))
    rig.viewShift = ((v.x + 1) / 2 - fx) * w
  }
  /** Floor point (at his usual depth) under a spot across the container, 0..1 */
  const floorAt = (xNorm: number, z: number) => {
    const w = container.clientWidth
    const h = container.clientHeight
    const cam = homeCam(w, h, rig.viewShift)
    const ref = new THREE.Vector3(0, 0, z).project(cam)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(xNorm * 2 - 1, ref.y), cam)
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3())
  }

  // ---- size / visibility
  const resize = (force = false) => {
    const w = container.clientWidth
    const h = container.clientHeight
    const ch = mode === 'strip' ? h + headroom : h
    renderer.setSize(w, ch, false)
    frameHero(w, h)
    rig.resize(w, h)
    if (mode === 'strip') frameStrip(w, h)
    else if (mode === 'mobile') frameMobile(w, h, force)
  }

  function setMode(next: SceneMode, first = false) {
    const prev = mode
    mode = next
    const strip = next === 'strip'
    desk.group.visible = !strip
    chair.group.visible = !strip
    me.desk = strip ? null : desk
    me.chairOn = !strip
    me.lane = strip
    me.jumpV = strip ? TUNING.JUMP_VELOCITY_STRIP : TUNING.JUMP_VELOCITY
    keys.owned = strip ? STRIP_KEYS : fullKeys
    keys.mode = opts.keys ?? (strip ? 'global' : 'focus')
    keys.clear()
    // the strip listens page-wide and is not a tab stop of its own
    if (ownTabindex) {
      if (strip) container.removeAttribute('tabindex')
      else container.tabIndex = 0
    }
    grab.enabled = next === 'hero'
    dragWalk.enabled = next === 'hero'
    // mobile: the game pad owns the scene's touches (taps, stick, look, pinch)
    touch.enabled = false
    pad.setEnabled(next === 'mobile')
    stripSwipe.enabled = strip
    container.classList.toggle('me-has-bar', next === 'mobile')
    me.pad = null
    stripTap.enabled = strip
    wander.enabled = strip && opts.wander !== false && !reduced
    wheel.close()
    const cs = canvas.style
    if (next !== 'mobile') cs.touchAction = next === 'hero' ? 'none' : 'pan-y'
    cs.pointerEvents = strip ? 'none' : ''
    cs.top = strip ? `${-headroom}px` : '0'
    cs.height = strip ? `calc(100% + ${headroom}px)` : '100%'
    canvas.setAttribute('aria-label', strip
      ? (lang === 'sv' ? 'Daniel i 3D som promenerar' : 'Daniel in 3D, strolling')
      : (lang === 'sv' ? 'Daniel i 3D vid sitt skrivbord' : 'Daniel in 3D at his desk'))
    if (hints) {
      hints.el.hidden = strip
      hints.style = next === 'mobile' ? 'touch' : 'keys'
    }
    if (!strip) Object.assign(bounds, BOUNDS[next])
    rig.camera.fov = 30
    rig.camera.updateProjectionMatrix()
    if (next === 'hero') rig.setHome(HERO_VIEW)
    rig.maxDist = next === 'hero' ? 26 : 18
    rig.follow = next === 'mobile' ? 0.3 : 0.35
    // hero: walking towards the camera is not followed, so he can come up close
    rig.holdToward = next === 'hero'
    rig.liftY = 0
    rig.pitchOffset = 0
    if (prev === 'strip' || strip || first) {
      chair.position.copy(chair.home)
      chair.yaw = chair.homeYaw
      chair.vel.set(0, 0)
      chair.spin = 0
    }
    if (first || prev !== next) {
      const [x, z, yaw] = START[next]
      if (strip || prev === 'strip' || !me.grounded || first) me.reset(x, z, strip ? Math.PI / 2 : yaw)
    }
    resize(true)
    // hero: start where the page wants him (opts.frame.startX)
    if (next === 'hero' && (first || prev !== next) && opts.frame?.startX != null) {
      const p = floorAt(opts.frame.startX, START.hero[1])
      if (p) me.reset(THREE.MathUtils.clamp(p.x, bounds.minX + 0.5, bounds.maxX - 0.5), START.hero[1], START.hero[2])
    }
  }
  const ro = new ResizeObserver(() => resize())
  ro.observe(container)
  setMode(mode, true)
  let onScreen = true
  const io = new IntersectionObserver((es) => {
    onScreen = es[0].isIntersecting
    keys.visible = onScreen
    if (!onScreen) {
      keys.clear()
      pad.setActive(false) // scrolled away: the page gets its touches back
    }
  })
  io.observe(container)

  // ---- close-up: he may walk up to the camera; it lowers and looks at his face
  /** Closest he may come to the camera (m, on the floor): his head and shoulders fill the picture */
  const NEAR = 1.6
  /** He stood at the close-up limit and pushed on towards the camera this frame */
  let atFront = false
  const closeUp = () => {
    atFront = false
    // the monitor close-up owns the camera; its position says nothing about him
    if (mode !== 'hero' || rig.focused || rig.focusAmount > 0.01) return
    const c = rig.camera.position
    const dx = me.pos.x - c.x
    const dz = me.pos.z - c.z
    const d = Math.hypot(dx, dz)
    if (d < NEAR && me.grounded) {
      // undo the step that came closer, keep the sideways part
      const k = NEAR / Math.max(d, 1e-3)
      const nx = c.x + dx * k
      const nz = c.z + dz * k
      me.avatar.root.position.x += nx - me.pos.x
      me.avatar.root.position.z += nz - me.pos.z
      me.pos.x = nx
      me.pos.z = nz
      me.avatar.root.updateMatrixWorld(true)
      atFront = me.axis().y > 0
    }
    // 5 m away: the usual view; at the limit: target at face height, camera at eye level
    const k = THREE.MathUtils.smoothstep(5 - d, 0, 5 - NEAR)
    rig.liftY = k * 0.7
    rig.pitchOffset = -k * 0.15
    me.pullDir.set(-dx, 0, -dz).normalize()
  }

  // ---- page scroll while walking down (opt-in): a real scroll, ~1200 px/s, eased.
  // Starts only once he is right up at the camera, so free roaming and the
  // close-up are untouched. scrollTo(instant) because a page with
  // scroll-behavior: smooth turns every scrollBy into a restarted animation (a crawl).
  let scrollV = 0
  let scrollY = 0
  const scrollStep = (dt: number) => {
    if (!opts.scrollOnWalk || mode !== 'hero' || pageAnim) return
    let want = 0
    // with page sections, pushing on pulls the next section instead (sectionStep)
    if (atFront && !sections.length && ['walk', 'run', 'sneak'].includes(me.state)) want = 1
    // walking away again while the hero is partly scrolled out: back up
    else if (me.axis().y < 0 && container.getBoundingClientRect().top < 0 && window.scrollY > 0 && ['walk', 'run', 'sneak'].includes(me.state)) want = -1
    const target = want * (keys.shift ? 2000 : 1200) * (reduced ? 0.5 : 1)
    const rate = want ? 4 : 7 // ease in, ease out a bit faster
    if (Math.abs(scrollV) < 1) scrollY = window.scrollY
    scrollV += (target - scrollV) * (1 - Math.exp(-dt * rate))
    if (Math.abs(scrollV) > 1) {
      scrollY = Math.max(0, scrollY + scrollV * dt)
      window.scrollTo({ top: scrollY, behavior: 'instant' })
    } else scrollV = 0
  }

  // ---- page sections: he pulls the next one up
  const sections = (opts.sections ?? []).filter((e): e is HTMLElement => e instanceof HTMLElement)
  let pageAnim = 0
  const scrollPageTo = (top: number, ms: number, done?: () => void) => {
    cancelAnimationFrame(pageAnim)
    const from = window.scrollY
    const to = Math.max(0, Math.min(top, document.documentElement.scrollHeight - innerHeight))
    if (reduced || ms <= 0) {
      window.scrollTo({ top: to, behavior: 'instant' })
      pageAnim = 0
      done?.()
      return
    }
    const t0 = performance.now()
    const stepPage = () => {
      const u = Math.min(1, (performance.now() - t0) / ms)
      const e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2
      window.scrollTo({ top: from + (to - from) * e, behavior: 'instant' })
      if (u < 1) pageAnim = requestAnimationFrame(stepPage)
      else {
        pageAnim = 0
        done?.()
      }
    }
    pageAnim = requestAnimationFrame(stepPage)
  }
  const sectionTop = (el: HTMLElement) => el.getBoundingClientRect().top + window.scrollY
  const nextSection = () => {
    const next = sections.map(sectionTop).find((t) => t > window.scrollY + 8)
    if (next === undefined || pageAnim) return
    // he grabs the bottom edge of the picture and walks backwards while the page slides up
    if (mode === 'hero' && me.grounded && onScreen && !reduced) me.go('pulling')
    scrollPageTo(next, 1100, () => {
      if (me.state === 'pulling') me.go('idle')
    })
  }
  const prevSection = () => {
    const tops = sections.map(sectionTop).filter((t) => t < window.scrollY - 8)
    if (pageAnim) return
    scrollPageTo(tops.length ? tops[tops.length - 1] : 0, 900)
  }
  // at the front edge with sections: pushing on pulls the next section instead of a plain scroll
  let pushFor = 0
  const sectionStep = (dt: number) => {
    if (!sections.length || mode !== 'hero') return
    pushFor = atFront ? pushFor + dt : 0
    if (pushFor > 0.45) {
      pushFor = -2
      nextSection()
    }
  }
  // mouse: press near the bottom of the hero and drag up = pull the next section
  let dragUp: { y: number; id: number } | null = null
  canvas.addEventListener('pointerdown', (e) => {
    if (!sections.length || mode !== 'hero' || e.button !== 0) return
    const r = canvas.getBoundingClientRect()
    if (e.clientY > r.bottom - r.height * 0.16) dragUp = { y: e.clientY, id: e.pointerId }
  })
  const onDragUp = (e: PointerEvent) => {
    if (!dragUp || e.pointerId !== dragUp.id) return
    if (dragUp.y - e.clientY > 70) {
      dragUp = null
      me.pad = null
      nextSection()
    }
  }
  const onDragEnd = (e: PointerEvent) => {
    if (dragUp && e.pointerId === dragUp.id) dragUp = null
  }
  window.addEventListener('pointermove', onDragUp)
  window.addEventListener('pointerup', onDragEnd)

  // ---- lights out: dark room, the monitor and the window glow, a warm desk lamp
  const lamp = new THREE.PointLight(0xffb36b, 0, 4.5, 1.6)
  lamp.position.set(-0.55, 1.35, -0.05).applyMatrix4(desk.group.matrixWorld)
  scene.add(lamp)
  let lightsOn = true
  let night = 0
  const DAY = { hemi: hemi.intensity, sun: sun.intensity, rim: rim.intensity, env: scene.environmentIntensity, exp: renderer.toneMappingExposure, win: desk.window.light.intensity }
  const setLights = (on: boolean) => {
    if (on === lightsOn) return
    lightsOn = on
    opts.onLights?.(on)
  }
  const lightsStep = (dt: number) => {
    night += ((lightsOn ? 0 : 1) - night) * (reduced ? 1 : 1 - Math.exp(-dt * 4))
    if (Math.abs(night - Math.round(night)) < 0.001) night = Math.round(night)
    const k = night
    hemi.intensity = DAY.hemi * (1 - 0.85 * k)
    sun.intensity = DAY.sun * (1 - 0.92 * k)
    rim.intensity = DAY.rim * (1 - 0.7 * k)
    scene.environmentIntensity = DAY.env * (1 - 0.8 * k)
    renderer.toneMappingExposure = DAY.exp * (1 - 0.12 * k)
    desk.window.light.intensity = DAY.win * (1 - k)
    lamp.intensity = 2.6 * k
    desk.screen?.setGlow(1.3 * k)
    desk.window.setNight(k)
  }

  // ---- loop
  const timer = new THREE.Timer()
  timer.connect(document)
  let raf = 0
  let paused = false
  const before = new THREE.Vector3()
  const camLocal = new THREE.Vector3()
  const ndc = new THREE.Vector3()
  /** Is a world point inside the visible frame (with a margin)? */
  const inFrame = (x: number, y: number, z: number, m: number) => {
    ndc.set(x, y, z).project(camera())
    return Math.abs(ndc.x) < m && ndc.y < 0.97
  }
  /**
   * Never walk out of the picture: if this frame's step takes his feet or head
   * past the edge of what the camera shows, undo the step and drop the walk target.
   */
  const keepInFrame = () => {
    if (!me.grounded && me.state !== 'walkToChair' && me.state !== 'jump') return
    // hero: free roam – the camera follows instead of a wall at the frame
    if (mode === 'hero') return
    const p = me.pos
    const m = mode === 'strip' ? 0.97 : 0.9
    if (inFrame(p.x, p.y, p.z, m) && inFrame(p.x, p.y + 1.75, p.z, m)) return
    // only block steps that make it worse (he may always walk back in)
    const out = (q: THREE.Vector3) => (ndc.set(q.x, q.y + 0.9, q.z).project(camera()), Math.abs(ndc.x))
    if (out(p) <= out(before)) return
    const dx = before.x - p.x
    const dz = before.z - p.z
    me.blockStep(p.x - before.x, p.z - before.z)
    p.x = before.x
    p.z = before.z
    me.avatar.root.position.x += dx
    me.avatar.root.position.z += dz
    me.avatar.root.updateMatrixWorld(true)
    me.steer = null
  }

  // ---- what he does → the monitor, the speech bubble, the page
  let activity: Activity = me.activity()
  let bubbleFor: Activity | null = null
  let nextChat = 6
  const screen = desk.screen
  const say = (text: string, seconds = Math.min(6, 1.6 + text.length * 0.06)) => {
    if (activity === 'sleeping') text = 'Zzz…'
    bubble.show(text, me.clock, seconds)
    bubbleFor = activity
    if (activity !== 'sleeping' && !me.seatedNow) me.talkUntil = me.clock + seconds
    me.steer = null
  }
  const activityStep = (dt: number) => {
    const a = me.activity()
    if (a !== activity) {
      activity = a
      // a line about typing must not stay up once he falls asleep (and so on)
      if (bubbleFor && bubbleFor !== a && !bubble.el.hidden) {
        bubble.el.hidden = true
        me.talkUntil = -1
      }
      opts.onActivity?.(a, screen?.caseName ?? '')
    }
    if (screen) {
      if (a === 'typing') {
        screen.setScene('editor')
        screen.type(dt * 40 * me.typing.w)
      } else if (a === 'testing') screen.setScene('prototype')
      else if (!me.seatedNow || a === 'sleeping') screen.setScene('saver')
    }
    if (opts.chatter && !reduced && me.clock > nextChat && bubble.el.hidden && !me.steering() && !me.steer) {
      nextChat = me.clock + 9 + Math.random() * 7
      const l = lineFor(a, lang, screen?.caseName ?? '')
      if (l) say(l)
    }
  }

  const frame = (dt: number) => {
    wander.update(me, bounds.minX + 0.4, bounds.maxX - 0.4)
    before.copy(me.pos)
    // the head turns to the viewer: the orbit camera, or straight out of the strip
    if (mode === 'strip') me.lookTarget.set(me.pos.x, 1.4, 20)
    else me.lookTarget.copy(rig.camera.position)
    me.update(dt)
    keepInFrame()
    closeUp()
    sectionStep(dt)
    lightsStep(dt)
    activityStep(dt)
    textStep(dt)
    if (mode !== 'strip') {
      if (reduced) desk.window.tick(1, desk.toLocal(rig.camera.position, camLocal))
      else desk.tick(me.clock, rig.camera.position)
    }
    // hero: the view stays framed on the corner while he is inside it (so he can
    // walk up to the page text and push it); near the edge of the picture it
    // starts to follow him, fully when he is far out
    if (mode === 'hero') {
      const away = Math.hypot(me.pos.x - HERO_VIEW.target.x, me.pos.z - HERO_VIEW.target.z)
      const half = rig.distance * Math.tan(THREE.MathUtils.degToRad(rig.camera.fov / 2)) * rig.camera.aspect
      rig.follow = THREE.MathUtils.clamp(0.35 + (away - half * 0.95) * 0.3, 0.35, 1)
    }
    rig.update(dt, me.pos)
    // close-up on the monitor: he and the chair would block it (camera is where he sits)
    const hide = rig.focusAmount > 0.35 && me.pos.distanceTo(mc.copy(desk.group.position)) < 2.2
    avatar.root.visible = !hide
    chair.group.visible = mode !== 'strip' && !hide
    // the shadow camera only covers ±5 m: in the long strip it walks along with him
    if (mode === 'strip') sun.target.position.set(me.pos.x, 0, 0)
    else if (Math.hypot(me.pos.x, me.pos.z) > 3.5) sun.target.position.set(me.pos.x * 0.6, 0, me.pos.z * 0.6)
    else sun.target.position.set(0, 0, 0)
    sun.position.copy(sun.target.position).add(SUN_OFFSET)
    hints?.update(me)
    if (pad.enabled) pad.update()
    if (!bubble.el.hidden) {
      const r = container.getBoundingClientRect()
      const p = me.avatar.root.position
      const [x, y] = screenOfCam(camera(), canvas.getBoundingClientRect(), p.x, p.y + 1.9, p.z)
      bubble.update(me.clock, x - r.left, y - r.top)
    }
    scrollStep(dt)
  }
  const render = () => renderer.render(scene, camera())
  const loop = () => {
    raf = requestAnimationFrame(loop)
    timer.update()
    const dt = Math.min(timer.getDelta(), 0.05)
    if (paused || !onScreen || document.hidden) return
    frame(dt)
    render()
  }
  frame(0)
  render()
  loop()

  if (opts.greet !== false && !reduced) {
    window.setTimeout(() => {
      if (me.state === 'idle' && me.lastInput < 0) me.go('wave')
    }, 900)
  }

  const handle: MeHandle = {
    me,
    get mode() {
      return mode
    },
    setMode: (m) => {
      if (m !== mode) setMode(m)
    },
    emote: (name) => me.emote(name),
    hop: () => me.hop(),
    walkTo(xNorm) {
      if (!me.grounded) return
      const t = THREE.MathUtils.clamp(xNorm, 0, 1)
      if (mode === 'strip') {
        me.steer = new THREE.Vector3(bounds.minX + 0.4 + t * (bounds.maxX - bounds.minX - 0.8), 0, 0)
      } else {
        // the floor point under that spot of the view, at his depth on screen
        const r = canvas.getBoundingClientRect()
        const [, fy] = screenOfCam(camera(), r, me.pos.x, 0, me.pos.z)
        const ray = rayAt(camera(), r, r.left + t * r.width, fy)
        const hit = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3())
        if (!hit) return
        me.steer = hit
      }
      me.steerRun = me.pos.distanceTo(me.steer) > 2.5
    },
    step(dir) {
      if (!me.grounded) return
      const f = new THREE.Vector3()
      const r = new THREE.Vector3()
      if (mode === 'strip') r.set(1, 0, 0)
      else rig.floorBasis(f, r)
      me.steer = me.pos.clone().addScaledVector(r, dir * (mode === 'strip' ? 1.5 : 0.9))
      me.steerRun = false
    },
    toggleWheel: () => wheel.toggle(),
    nextSection,
    prevSection,
    setLights,
    zoomScreen,
    openWindow,
    setView,
    say,
    activity: () => ({ activity, caseName: screen?.caseName ?? '' }),
    line: () => lineFor(activity, lang, screen?.caseName ?? ''),
    destroy() {
      cancelAnimationFrame(raf)
      timer.dispose()
      ro.disconnect()
      io.disconnect()
      keys.dispose()
      rig.dispose()
      grab.dispose()
      touch.dispose()
      dragWalk.dispose()
      pad.dispose()
      cancelAnimationFrame(pageAnim)
      window.removeEventListener('pointermove', onDragUp)
      window.removeEventListener('pointerup', onDragEnd)
      menu.dispose()
      window.removeEventListener('pointerup', onRightUp)
      push?.dispose()
      for (const el of panEls) el.style.transform = ''
      window.removeEventListener('keydown', onTab, true)
      stripSwipe.dispose()
      bubble.dispose()
      stripTap.dispose()
      wheel.dispose()
      hints?.dispose()
      renderer.dispose()
      pmrem.dispose()
      canvas.remove()
    },
  }

  if (opts.debug) {
    const step = (s: number) => {
      const n = Math.max(1, Math.round(s * 60))
      for (let i = 0; i < n; i++) frame(1 / 60)
      render()
    }
    handle.debug = {
      pause: () => { paused = true },
      resume: () => { paused = false; timer.update() },
      step,
      render,
      view(yaw, pitch, distance, target) {
        rig.snap(yaw, pitch, distance, target ? new THREE.Vector3(...target) : undefined)
        rig.follow = target ? 0 : 0.35
        rig.update(0, null)
        render()
      },
      place(x, z, yaw) {
        me.pos.set(x, desk.heightUnder(x, z, 0.1), z)
        me.vel.set(0, 0, 0)
        me.yaw = yaw
      },
      placeChair(x, z, yaw) {
        chair.position.set(x, 0, z)
        chair.yaw = yaw
        chair.vel.set(0, 0)
        chair.spin = 0
      },
      chairHome() {
        chair.position.copy(chair.home)
        chair.yaw = chair.homeYaw
        chair.vel.set(0, 0)
        chair.spin = 0
      },
      press: (c) => keys.press(c),
      release: (c) => keys.release(c),
      hold(c, s) {
        keys.press(c)
        step(s)
        keys.release(c)
      },
      throwWith(vx, vy, vz, from) {
        if (!me.go('held')) return
        if (from) me.pos.set(...from)
        me.holdTarget.copy(me.pos)
        step(0.05)
        me.vel.set(vx, vy, vz)
        me.go('thrown')
      },
      tuning: TUNING,
      three: { Vector3: THREE.Vector3, Raycaster: THREE.Raycaster },
      push: () => push,
      screenOf: (x, y, z) => screenOfCam(camera(), canvas.getBoundingClientRect(), x, y, z),
      hints: () => hints?.el.textContent ?? '',
      canvasRect() {
        const r = canvas.getBoundingClientRect()
        return [r.left, r.top, r.width, r.height]
      },
      cameraYaw: () => rig.yawT,
      metrics() {
        avatar.root.updateMatrixWorld(true)
        const hips = avatar.boneWorld('Hips', new THREE.Vector3())
        const seat = chair.seatPoint(new THREE.Vector3())
        const lf = avatar.boneWorld('LeftFoot', new THREE.Vector3())
        const rf = avatar.boneWorld('RightFoot', new THREE.Vector3())
        const lh = avatar.boneWorld('LeftHand', new THREE.Vector3())
        const rh = avatar.boneWorld('RightHand', new THREE.Vector3())
        const r3 = (v: THREE.Vector3) => [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)]
        const cr = canvas.getBoundingClientRect()
        const head = avatar.boneWorld('Head', new THREE.Vector3())
        return {
          mode,
          bounds: { ...bounds },
          headScreen: screenOfCam(camera(), cr, head.x, head.y + 0.14, head.z).map((v) => +v.toFixed(1)),
          feetScreen: screenOfCam(camera(), cr, me.pos.x, me.pos.y, me.pos.z).map((v) => +v.toFixed(1)),
          canvasTop: +cr.top.toFixed(1),
          steer: me.steer ? r3(me.steer) : null,
          typing: +me.typing.w.toFixed(3),
          state: me.state,
          clip: avatar.current,
          weight: +avatar.totalWeight().toFixed(3),
          pos: r3(me.pos),
          root: r3(avatar.root.position),
          yaw: +me.yaw.toFixed(3),
          hips: r3(hips),
          seat: r3(seat),
          seatErr: +Math.hypot(hips.x - seat.x, hips.z - seat.z).toFixed(3),
          feet: [r3(lf), r3(rf)],
          hands: [r3(lh), r3(rh)],
          chair: { pos: r3(chair.position), yaw: +chair.yaw.toFixed(3), seatY: +chair.seatY.toFixed(3), speed: +chair.vel.length().toFixed(3), home: chair.isHome() },
          desk: { tableTop: desk.tableTop, shelf: r3(desk.shelf.grip) },
          hipsRef: Object.fromEntries([...avatar.hips].map(([k, v]) => [k, r3(v)])),
        }
      },
    }
  }

  return handle
}
