import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { Avatar } from './avatar'
import { Chair } from './chair'
import { DeskCorner } from './world'
import { Keys, type KeyMode } from './input'
import { OrbitRig } from './camera'
import { Grab } from './grab'
import { HintBar, HINT_CSS, type Lang } from './hints'
import { Me } from './me'
import type { Bounds } from './physics'
import type { StateName } from './states'
import * as TUNING from './tuning'

export type { StateName } from './states'
export { Me } from './me'

export interface MountOptions {
  /** Folder with me.glb, desk.glb, chair.glb (default '/models/me/') */
  assetBase?: string
  /** 'focus' (default): keys only while the scene has focus. 'global': whole page while visible. */
  keys?: KeyMode
  /** Show the shortcut line at the bottom (default true) */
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
}

export interface MeHandle {
  me: Me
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
  /** Live tuning objects (mutable, for experiments) */
  tuning: typeof TUNING
}

const ASSETS = ['me.glb', 'desk.glb', 'chair.glb'] as const

/**
 * Mount the interactive character + desk corner into any element.
 * The element should have a size (the canvas fills it).
 */
export async function mountMe(container: HTMLElement, opts: MountOptions = {}): Promise<MeHandle> {
  const base = opts.assetBase ?? '/models/me/'
  const lang = opts.lang ?? (document.documentElement.lang === 'sv' ? 'sv' : 'en')

  if (!document.getElementById('me-hints-css')) {
    const st = document.createElement('style')
    st.id = 'me-hints-css'
    st.textContent = HINT_CSS
    document.head.appendChild(st)
  }
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative'
  if (!container.hasAttribute('tabindex')) container.tabIndex = 0
  container.classList.add('me-root')
  if (opts.background) container.style.background = opts.background

  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none'
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', lang === 'sv' ? 'Daniel i 3D vid sitt skrivbord' : 'Daniel in 3D at his desk')
  container.appendChild(canvas)

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: !!opts.debug })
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
  scene.add(new THREE.HemisphereLight(0xffffff, 0xcfc3f5, 1.1))
  const sun = new THREE.DirectionalLight(0xfff6ee, 1.5)
  sun.position.set(-2.5, 6, 4)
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
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.ShadowMaterial({ opacity: 0.16 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)
  const [meG, deskG, chairG] = (await Promise.all(ASSETS.map((f) => loader.loadAsync(base + f)))) as GLTF[]

  const bounds: Bounds = { minX: -3.4, maxX: 3.4, minZ: -2.2, maxZ: 1.5, ceiling: 3.6 }
  const deskYaw = -0.35
  const desk = new DeskCorner(deskG, new THREE.Vector3(1.05, 0, -0.75), deskYaw)
  scene.add(desk.group)
  const chair = new Chair(chairG)
  const home = new THREE.Vector3(0, 0, desk.deskBox.max.z + 0.26).applyMatrix4(desk.group.matrixWorld)
  chair.setHome(home, deskYaw + Math.PI)
  scene.add(chair.group)

  const avatar = new Avatar(meG)
  scene.add(avatar.root)

  const rig = new OrbitRig(
    { yaw: 0, pitch: 0.17, distance: 7.6, target: new THREE.Vector3(0.2, 0.85, -0.3) },
    canvas,
    opts.wheelZoom ?? 'modifier',
  )
  const keys = new Keys(container, opts.keys ?? 'focus')
  const me = new Me(avatar, chair, desk, keys, rig, bounds)
  me.pos.set(-0.9, 0, 0.3)
  me.yaw = 0.25
  if (opts.onState) me.onState(opts.onState)
  const grab = new Grab(canvas, me, rig)
  canvas.addEventListener('pointerdown', () => container.focus({ preventScroll: true }))
  const hints = opts.hints === false ? null : new HintBar(container, lang, [])

  // ---- size / visibility
  const resize = () => {
    const w = container.clientWidth
    const h = container.clientHeight
    renderer.setSize(w, h, false)
    rig.resize(w, h)
  }
  const ro = new ResizeObserver(resize)
  ro.observe(container)
  resize()
  let onScreen = true
  const io = new IntersectionObserver((es) => {
    onScreen = es[0].isIntersecting
    keys.visible = onScreen
    if (!onScreen) keys.clear()
  })
  io.observe(container)

  // ---- page scroll while walking down (opt-in)
  let scrollV = 0
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const scrollStep = (dt: number) => {
    if (!opts.scrollOnWalk) return
    let want = me.scrollIntent()
    if (want < 0 && !(container.getBoundingClientRect().top < 0 && window.scrollY > 0)) want = 0
    const target = want * (keys.shift ? 1500 : 800) * (reduced ? 0.5 : 1)
    const rate = want ? 3 : 6 // ease in gently, ease out a bit faster
    scrollV += (target - scrollV) * (1 - Math.exp(-dt * rate))
    if (Math.abs(scrollV) > 1) window.scrollBy(0, scrollV * dt)
    else scrollV = 0
  }

  // ---- loop
  const timer = new THREE.Timer()
  timer.connect(document)
  let raf = 0
  let paused = false
  const frame = (dt: number) => {
    me.update(dt)
    if (!reduced) desk.tick(me.clock)
    rig.update(dt, me.pos)
    hints?.update(me)
    scrollStep(dt)
  }
  const render = () => renderer.render(scene, rig.camera)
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
    destroy() {
      cancelAnimationFrame(raf)
      timer.dispose()
      ro.disconnect()
      io.disconnect()
      keys.dispose()
      rig.dispose()
      grab.dispose()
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
      screenOf(x, y, z) {
        const v = new THREE.Vector3(x, y, z).project(rig.camera)
        const r = canvas.getBoundingClientRect()
        return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]
      },
      hints: () => hints?.el.textContent ?? '',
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
        return {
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
