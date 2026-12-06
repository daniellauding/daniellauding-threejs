import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

/** Window in the wall behind the desk, group-local metres (centred over the monitor) */
export const WINDOW = { x0: -0.47, x1: 0.57, y0: 1.47, y1: 2.07 }
/** Painted wall: wide to the left (towards the page text) and up, fading out at the edges */
const PAINT = { x0: -6.2, x1: 2.2, y1: 4.6 }
/** Depth of the wall at the window (the reveal) */
const DEPTH = 0.2

export interface RoomOptions {
  /** Facade, sand and sea seen from behind the wall (default true) */
  outside?: boolean
}

/**
 * The wall behind the desk and everything at the window.
 *
 * Inside: a white wall painted on one large plane (light falls off towards the
 * floor, a warm glow round the window, alpha-faded to the left and upwards so it
 * melts into the page), a window with a real reveal, rounded frame and sash
 * profiles, glass that picks up the environment, a warm light falling in and a
 * soft patch of it on the floor. The view is drawn in three layers at different
 * depths (parallax as the camera moves) and only through the hole (stencil).
 *
 * Outside (opts.outside): seen from behind the wall there is a white board
 * facade with the window into the room, sand running off to a low strip of sea
 * and a soft horizon in the same sunset colours. It fades in only while the
 * camera is behind the wall, so it never competes with the front view. With it
 * off, the window parts fade out instead (no floating frame from behind).
 *
 * Needs a renderer with `stencil: true`.
 */
export class WindowWall {
  readonly group = new THREE.Group()
  readonly view = new THREE.Group()
  readonly inside = new THREE.Group()
  readonly outside = new THREE.Group()
  private panes: { hinge: THREE.Group; dir: number }[] = []
  private open = 0
  private openT = 0
  private outsideOn: boolean
  private behind = 0
  /** Materials that fade with the camera side: material, base opacity/depthWrite, inside or outside */
  private fades: { m: THREE.Material; opacity: number; depthWrite: boolean; transparent: boolean; inside: boolean }[] = []
  private layers: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = []
  readonly wallZ: number
  readonly light: THREE.SpotLight
  private patch!: THREE.MeshBasicMaterial
  private wallMat!: THREE.MeshStandardMaterial
  /** The wall's own glow by night: only round the window and the lamp, fading out into the page */
  private nightGlow: THREE.CanvasTexture | null = null

  /**
   * Night (lights out, 0..1): no lit wall that the dark page shows the edges of –
   * the painted wall swaps to a dark, soft-edged version (only the window and
   * the lamp light it); the daylight patch on the floor goes.
   */
  setNight(k: number) {
    if (k === this.lastNight) return
    this.lastNight = k
    this.patch.color.setScalar(1 - k)
    this.nightGlow ??= nightWall()
    const m = this.wallMat
    if (k > 0.5 && m.map !== this.nightGlow) {
      this.dayMap ??= m.map
      m.map = this.nightGlow
      m.needsUpdate = true
    } else if (k <= 0.5 && this.dayMap && m.map !== this.dayMap) {
      m.map = this.dayMap
      m.needsUpdate = true
    }
    // cross-fade through low opacity so the swap is not seen (times the camera-side fade)
    this.wallBase ??= m.opacity
    m.opacity = Math.abs(k - 0.5) * 2 * this.wallBase * this.insideK
  }
  private lastNight = 0
  /** Last camera-side fade of the inside parts (kept for the night cross-fade) */
  private insideK = 1
  private dayMap: THREE.Texture | null = null
  private wallBase: number | undefined

  constructor(wallZ: number, opts: RoomOptions = {}) {
    this.wallZ = wallZ
    this.outsideOn = opts.outside !== false
    const { x0, x1, y0, y1 } = WINDOW
    const cx = (x0 + x1) / 2
    const cy = (y0 + y1) / 2
    const w = x1 - x0
    const h = y1 - y0

    // ---- inside wall: one painted plane (front side only)
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(PAINT.x1 - PAINT.x0, PAINT.y1),
      new THREE.MeshStandardMaterial({ map: wallTexture(false), transparent: true, roughness: 0.95, metalness: 0, depthWrite: true }),
    )
    wall.position.set((PAINT.x0 + PAINT.x1) / 2, PAINT.y1 / 2, wallZ)
    wall.receiveShadow = true
    this.inside.add(wall)
    this.wallMat = wall.material as THREE.MeshStandardMaterial
    // soft contact shadow where the wall meets the floor
    const foot = new THREE.Mesh(
      new THREE.PlaneGeometry(PAINT.x1 - PAINT.x0, 0.6),
      new THREE.MeshBasicMaterial({ map: footShadow(), transparent: true, depthWrite: false }),
    )
    foot.rotation.x = -Math.PI / 2
    foot.position.set((PAINT.x0 + PAINT.x1) / 2, 0.002, wallZ + 0.3)
    this.inside.add(foot)

    // ---- the opening: reveal (smyg) with a slightly shaded inside, sill
    // a little self-light keeps the white white from behind (the hemisphere's ground colour is lilac)
    const white = new THREE.MeshStandardMaterial({ color: 0xfcfbfd, roughness: 0.55, emissive: 0xffffff, emissiveIntensity: 0.12 })
    const reveal = new THREE.MeshStandardMaterial({ color: 0xebe8f0, roughness: 0.9, emissive: 0xffffff, emissiveIntensity: 0.08 })
    const rb = (bw: number, bh: number, bd: number, r: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(bw, bh, bd, 3, r), mat)
      m.castShadow = true
      m.receiveShadow = true
      return m
    }
    for (const [bw, bh, px, py] of [
      [0.03, h, x0 - 0.015, cy],
      [0.03, h, x1 + 0.015, cy],
      [w + 0.06, 0.03, cx, y1 + 0.015],
    ] as const) {
      const m = rb(bw, bh, DEPTH, 0.004, reveal)
      m.position.set(px, py, wallZ - DEPTH / 2)
      this.group.add(m)
    }
    const sill = rb(w + 0.16, 0.035, DEPTH + 0.16, 0.012, white)
    sill.position.set(cx, y0 - 0.0175, wallZ - DEPTH / 2 + 0.08)
    this.group.add(sill)
    // casing around the opening (flat architrave, rounded edges)
    for (const [bw, bh, px, py] of [
      [w + 0.16, 0.06, cx, y1 + 0.03],
      [0.06, h + 0.06, x0 - 0.03, cy + 0.015],
      [0.06, h + 0.06, x1 + 0.03, cy + 0.015],
    ] as const) {
      const m = rb(bw, bh, 0.025, 0.008, white)
      m.position.set(px, py, wallZ + 0.0125)
      this.group.add(m)
    }

    // ---- sashes: profiled frames (rounded boxes), a glazing bar, glass with reflections
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.1,
      roughness: 0.04,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      envMapIntensity: 2.2,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const pw = w / 2
    for (const [hx, dir] of [[x0, 1], [x1, -1]] as const) {
      const hinge = new THREE.Group()
      hinge.position.set(hx, cy, wallZ - DEPTH + 0.06)
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(pw - 0.05, h - 0.05), glass)
      pane.position.x = (dir * pw) / 2
      pane.renderOrder = 3
      hinge.add(pane)
      for (const [bw, bh, bx, by] of [
        [pw, 0.035, (dir * pw) / 2, h / 2 - 0.0175],
        [pw, 0.045, (dir * pw) / 2, -h / 2 + 0.0225],
        [0.035, h, dir * 0.0175, 0],
        [0.035, h, dir * (pw - 0.0175), 0],
        [pw - 0.05, 0.016, (dir * pw) / 2, 0.06],
      ]) {
        const b = rb(bw, bh, 0.045, 0.006, white)
        b.position.set(bx, by, 0)
        hinge.add(b)
      }
      this.group.add(hinge)
      this.panes.push({ hinge, dir })
    }

    // ---- warm light falling in, and its patch on the floor
    this.light = new THREE.SpotLight(0xffd6ad, 7, 0, 0.55, 0.95, 2)
    // in the opening (so the facade outside is not lit by it), clear of the frame
    this.light.position.set(cx, cy, wallZ - 0.04)
    this.light.target.position.set(cx + 0.1, 0, wallZ + 1.5)
    this.group.add(this.light, this.light.target)
    const patch = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 1.5),
      new THREE.MeshBasicMaterial({ map: lightPatch(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
    )
    patch.rotation.x = -Math.PI / 2
    patch.position.set(cx + 0.1, 0.004, wallZ + 1.25)
    this.inside.add(patch)
    this.patch = patch.material as THREE.MeshBasicMaterial

    // ---- the view: stencil writer in the opening, three layers behind it
    const hole = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: THREE.AlwaysStencilFunc,
        stencilZPass: THREE.ReplaceStencilOp,
      }),
    )
    hole.position.set(cx, cy, wallZ - DEPTH)
    hole.renderOrder = 1
    this.view.add(hole)
    const fallback = sunsetLayers()
    // far → near: [distance behind the wall, width, height, y offset]
    const L: [number, number, number, number][] = [
      [5.5, 12, 6.4, 0.9],
      [2.6, 6.4, 3.3, 0.15],
      [1.1, 3.4, 1.7, -0.45],
    ]
    L.forEach(([d, lw, lh, oy], i) => {
      const mat = new THREE.MeshBasicMaterial({
        map: fallback[i],
        transparent: i > 0,
        toneMapped: false,
        depthTest: false,
        depthWrite: false,
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: THREE.EqualStencilFunc,
      })
      const m = new THREE.Mesh(new THREE.PlaneGeometry(lw, lh), mat)
      m.position.set(cx, cy + oy, wallZ - DEPTH - d)
      m.renderOrder = 2
      this.view.add(m)
      this.layers.push({ mesh: m, mat })
    })
    this.group.add(this.view)

    // ---- outside: facade, sand, sea, horizon
    const facade = new THREE.Mesh(
      new THREE.PlaneGeometry(PAINT.x1 - PAINT.x0, PAINT.y1),
      // a touch of its own light: outside it faces away from the scene's sun and would turn grey-lilac
      new THREE.MeshStandardMaterial({ map: wallTexture(true), transparent: true, roughness: 0.85, side: THREE.BackSide, emissive: 0xffffff, emissiveIntensity: 0.55 }),
    )
    facade.position.set((PAINT.x0 + PAINT.x1) / 2, PAINT.y1 / 2, wallZ - DEPTH)
    this.outside.add(facade)
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(14, 9), new THREE.MeshStandardMaterial({ map: sandTexture(), transparent: true, roughness: 1, depthWrite: false }))
    sand.rotation.x = -Math.PI / 2
    sand.position.set(-1, 0.003, wallZ - DEPTH - 4.5)
    sand.renderOrder = 4 // over the floor's shadow catcher, so far-off sun shadows soften under the sand
    this.outside.add(sand)
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(22, 6), new THREE.MeshBasicMaterial({ map: seaTexture(), transparent: true, depthWrite: false, toneMapped: false }))
    sea.rotation.x = -Math.PI / 2
    sea.position.set(-1, 0.002, wallZ - DEPTH - 11)
    this.outside.add(sea)
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(30, 5), new THREE.MeshBasicMaterial({ map: horizonTexture(), transparent: true, depthWrite: false, toneMapped: false }))
    sky.position.set(-1, 2.2, wallZ - DEPTH - 14)
    this.outside.add(sky)

    this.group.add(this.inside, this.outside)
    // everything that should not hang in the air when seen from behind
    for (const o of [this.inside, this.outside, ...this.panes.map((p) => p.hinge)]) this.track(o, o === this.outside ? 0 : 1)
    for (const m of [sill, ...this.group.children.filter((c) => (c as THREE.Mesh).isMesh)]) this.track(m, 1)
    this.outside.visible = false
  }

  /** Fade these with the camera side too (e.g. the shelf on the wall) */
  track(o: THREE.Object3D, inside = 1) {
    o.traverse((c) => {
      const m = (c as THREE.Mesh).material as THREE.Material | undefined
      if (!m || this.fades.some((f) => f.m === m) || (m as THREE.MeshBasicMaterial).colorWrite === false) return
      this.fades.push({ m, opacity: m.opacity, depthWrite: m.depthWrite, transparent: m.transparent, inside: inside === 1 })
    })
  }

  get isOpen() {
    return this.openT > 0
  }

  setOpen(on: boolean) {
    this.openT = on ? 1 : 0
  }

  toggle() {
    this.setOpen(!this.isOpen)
  }

  /** Show the view through the window (false: the page shows through the opening) */
  setView(on: boolean) {
    this.view.visible = on
  }

  setOutside(on: boolean) {
    this.outsideOn = on
    this.behind = -1 // re-apply the fades on the next tick
  }

  /**
   * Use a real picture for the view: the middle layer gets it sharp, the far
   * layer a blurred, wider copy (depth of field); the near layer keeps the soft
   * foreground. Accepts an ImageBitmap / image / canvas.
   */
  setViewImage(img: CanvasImageSource & { width: number; height: number }) {
    const far = document.createElement('canvas')
    far.width = 512
    far.height = Math.round((512 * img.height) / img.width)
    const g = far.getContext('2d')!
    g.filter = 'blur(6px)'
    g.drawImage(img, -20, -20, far.width + 40, far.height + 40)
    const mid = new THREE.Texture(img as TexImageSource)
    mid.needsUpdate = true
    const farT = new THREE.CanvasTexture(far)
    for (const [i, t] of [[0, farT], [1, mid]] as const) {
      t.colorSpace = THREE.SRGBColorSpace
      const l = this.layers[i]
      l.mat.map?.dispose()
      l.mat.map = t
      l.mat.transparent = false
      l.mat.needsUpdate = true
      // keep the picture's aspect inside the layer's height
      const ar = img.width / img.height
      const hh = (l.mesh.geometry as THREE.PlaneGeometry).parameters.height
      l.mesh.scale.x = (ar * hh) / (l.mesh.geometry as THREE.PlaneGeometry).parameters.width
    }
  }

  /** Per frame: open/close the sashes, fade inside/outside by the camera's side */
  tick(dt: number, cameraLocal?: THREE.Vector3) {
    this.open += (this.openT - this.open) * (1 - Math.exp(-dt * 4))
    for (const p of this.panes) p.hinge.rotation.y = -p.dir * this.open * 1.75
    if (!cameraLocal) return
    // 0 in front of the wall, 1 a little behind it
    const b = THREE.MathUtils.smoothstep(this.wallZ - DEPTH - cameraLocal.z, -0.2, 0.8)
    if (Math.abs(b - this.behind) < 0.002) return
    this.behind = b
    const outside = this.outsideOn ? b : 0
    // with a facade the room stays (seen through the window); without, it fades away
    const insideK = this.outsideOn ? 1 : 1 - b
    this.insideK = insideK
    for (const f of this.fades) {
      const k = f.inside ? insideK : outside
      // the painted wall also cross-fades for the night (setNight)
      const night = f.m === this.wallMat ? Math.abs(this.lastNight - 0.5) * 2 : 1
      f.m.opacity = f.opacity * k * night
      f.m.transparent = f.transparent || k < 0.999
      f.m.depthWrite = f.depthWrite && k > 0.98
    }
    this.outside.visible = outside > 0.01
    this.inside.visible = insideK > 0.01
    for (const p of this.panes) p.hinge.visible = insideK > 0.01
  }
}

// ---------------------------------------------------------------- painted textures

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!] as const
}

function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c)
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** Fade the canvas' alpha with a linear gradient (from transparent to opaque) */
function fadeAlpha(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, stops: [number, number][]) {
  const gr = g.createLinearGradient(x0, y0, x1, y1)
  for (const [s, a] of stops) gr.addColorStop(s, `rgba(0,0,0,${a})`)
  g.globalCompositeOperation = 'destination-in'
  g.fillStyle = gr
  g.fillRect(0, 0, g.canvas.width, g.canvas.height)
  g.globalCompositeOperation = 'source-over'
}

/** Wall plane texture: inside = white with falling light, outside = white boards */
function wallTexture(outside: boolean) {
  const W = 1024
  const H = Math.round((W * PAINT.y1) / (PAINT.x1 - PAINT.x0))
  const [c, g] = canvas(W, H)
  const sx = W / (PAINT.x1 - PAINT.x0)
  const sy = H / PAINT.y1
  const X = (x: number) => (x - PAINT.x0) * sx
  const Y = (y: number) => H - y * sy
  const { x0, x1, y0, y1 } = WINDOW
  const base = g.createLinearGradient(0, 0, 0, H)
  base.addColorStop(0, '#ffffff')
  base.addColorStop(0.65, outside ? '#fbfaf8' : '#fbfafd')
  base.addColorStop(1, outside ? '#ece9e4' : '#efedf4')
  g.fillStyle = base
  g.fillRect(0, 0, W, H)
  if (outside) {
    // vertical boards: a soft shadow line and a highlight per board
    const bw = 0.16 * sx
    for (let x = 0; x < W; x += bw) {
      g.fillStyle = 'rgba(60,50,40,.07)'
      g.fillRect(x, 0, 1.2, H)
      g.fillStyle = 'rgba(255,255,255,.6)'
      g.fillRect(x + 1.5, 0, 1, H)
    }
  } else {
    // warm glow around the window
    const wx = X((x0 + x1) / 2)
    const wy = Y((y0 + y1) / 2)
    const glow = g.createRadialGradient(wx, wy, 0, wx, wy, 1.6 * sx)
    glow.addColorStop(0, 'rgba(255,214,170,.22)')
    glow.addColorStop(1, 'rgba(255,214,170,0)')
    g.fillStyle = glow
    g.fillRect(0, 0, W, H)
  }
  // the opening (a hair smaller: the casing covers the edge)
  g.clearRect(X(x0) + 1, Y(y1) + 1, X(x1) - X(x0) - 2, Y(y0) - Y(y1) - 2)
  // melt into the page: fade out to the left, upwards and a little to the right
  fadeAlpha(g, 0, 0, W, 0, [[0, 0], [0.38, 1], [0.9, 1], [1, 0]])
  fadeAlpha(g, 0, 0, 0, H, [[0, 0], [0.42, 1], [1, 1]])
  return tex(c)
}

/** Night wall: transparent except a soft warm light round the window and towards the lamp */
function nightWall() {
  const W = 512
  const H = Math.round((W * PAINT.y1) / (PAINT.x1 - PAINT.x0))
  const [c, g] = canvas(W, H)
  const sx = W / (PAINT.x1 - PAINT.x0)
  const sy = H / PAINT.y1
  const { x0, x1, y0, y1 } = WINDOW
  const wx = ((x0 + x1) / 2 - PAINT.x0) * sx
  const wy = H - ((y0 + y1) / 2) * sy
  const glow = g.createRadialGradient(wx, wy, 0, wx, wy, 1.5 * sx)
  glow.addColorStop(0, 'rgba(255,214,176,.55)')
  glow.addColorStop(0.5, 'rgba(160,140,170,.22)')
  glow.addColorStop(1, 'rgba(60,50,80,0)')
  g.fillStyle = glow
  g.fillRect(0, 0, W, H)
  g.clearRect((x0 - PAINT.x0) * sx + 1, H - y1 * sy + 1, (x1 - x0) * sx - 2, (y1 - y0) * sy - 2)
  return tex(c)
}

function footShadow() {
  const [c, g] = canvas(8, 64)
  const gr = g.createLinearGradient(0, 0, 0, 64)
  gr.addColorStop(0, 'rgba(40,30,70,.11)')
  gr.addColorStop(1, 'rgba(40,30,70,0)')
  g.fillStyle = gr
  g.fillRect(0, 0, 8, 64)
  const t = tex(c)
  return t
}

function lightPatch() {
  const [c, g] = canvas(256, 256)
  // the window's shape stretched across the floor, soft edges, two panes
  g.filter = 'blur(14px)'
  g.fillStyle = 'rgba(255,200,160,.2)'
  g.beginPath()
  g.moveTo(80, 40)
  g.lineTo(176, 40)
  g.lineTo(216, 216)
  g.lineTo(40, 216)
  g.closePath()
  g.fill()
  g.filter = 'none'
  fadeAlpha(g, 0, 0, 0, 256, [[0, 0.3], [0.5, 1], [1, 0.2]])
  return tex(c)
}

/** Fallback view in three layers: sky (far), sea and hills (mid), beach and grass (near) */
function sunsetLayers() {
  let s = 7
  const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
  // far: sky with the sun, softened
  const [c0, g0] = canvas(512, 256)
  const sky = g0.createLinearGradient(0, 0, 0, 256)
  sky.addColorStop(0, '#6f8fd0')
  sky.addColorStop(0.55, '#b9a9e3')
  sky.addColorStop(1, '#f7caa4')
  g0.fillStyle = sky
  g0.fillRect(0, 0, 512, 256)
  const sun = g0.createRadialGradient(340, 220, 0, 340, 220, 110)
  sun.addColorStop(0, 'rgba(255,232,196,.95)')
  sun.addColorStop(1, 'rgba(255,232,196,0)')
  g0.fillStyle = sun
  g0.fillRect(0, 0, 512, 256)
  // mid: hills and the sea, transparent above the hills
  const [c1, g1] = canvas(1024, 512)
  g1.fillStyle = 'rgba(132,118,178,.55)'
  g1.beginPath()
  g1.moveTo(0, 290)
  for (let i = 0; i <= 1024; i += 16) g1.lineTo(i, 270 - Math.sin(i * 0.009) * 22 - Math.sin(i * 0.027) * 9)
  g1.lineTo(1024, 300)
  g1.lineTo(0, 300)
  g1.fill()
  const sea = g1.createLinearGradient(0, 290, 0, 512)
  sea.addColorStop(0, '#8095cb')
  sea.addColorStop(1, '#a7b9da')
  g1.fillStyle = sea
  g1.fillRect(0, 290, 1024, 222)
  g1.fillStyle = 'rgba(255,238,214,.55)'
  for (let i = 0; i < 46; i++) g1.fillRect(560 + r() * 300, 296 + r() * 70, 18 + r() * 60, 2)
  // near: beach and a few blades of grass, slightly out of focus
  const [c2, g2] = canvas(1024, 512)
  g2.filter = 'blur(2px)'
  const sand = g2.createLinearGradient(0, 300, 0, 512)
  sand.addColorStop(0, '#eadcc5')
  sand.addColorStop(1, '#d6c1a1')
  g2.fillStyle = sand
  g2.beginPath()
  g2.moveTo(0, 330)
  g2.quadraticCurveTo(512, 290, 1024, 340)
  g2.lineTo(1024, 512)
  g2.lineTo(0, 512)
  g2.fill()
  g2.fillStyle = 'rgba(96,124,84,.7)'
  for (let i = 0; i < 40; i++) {
    const x0 = r() * 1024
    const y0 = 400 + r() * 110
    g2.beginPath()
    g2.moveTo(x0, y0)
    g2.lineTo(x0 - 8, y0 - 40 - r() * 40)
    g2.lineTo(x0 + 4, y0)
    g2.fill()
  }
  return [tex(c0), tex(c1), tex(c2)]
}

function sandTexture() {
  const [c, g] = canvas(512, 512)
  const gr = g.createLinearGradient(0, 0, 0, 512)
  gr.addColorStop(0, '#ece3d3')
  gr.addColorStop(1, '#f3ece0')
  g.fillStyle = gr
  g.fillRect(0, 0, 512, 512)
  let s = 11
  const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = `rgba(150,120,90,${0.04 + r() * 0.05})`
    g.fillRect(r() * 512, r() * 512, 1.5, 1.5)
  }
  // fade out far away (top) and to the sides
  fadeAlpha(g, 0, 0, 0, 512, [[0, 0], [0.55, 0.85], [1, 0.85]])
  fadeAlpha(g, 0, 0, 512, 0, [[0, 0], [0.35, 1], [0.65, 1], [1, 0]])
  return tex(c)
}

function seaTexture() {
  const [c, g] = canvas(512, 256)
  const gr = g.createLinearGradient(0, 0, 0, 256)
  gr.addColorStop(0, '#9aa8d6')
  gr.addColorStop(1, '#a9bddc')
  g.fillStyle = gr
  g.fillRect(0, 0, 512, 256)
  g.fillStyle = 'rgba(255,240,222,.45)'
  let s = 3
  const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
  for (let i = 0; i < 60; i++) g.fillRect(r() * 512, r() * 256, 10 + r() * 40, 1.5)
  fadeAlpha(g, 0, 0, 0, 256, [[0, 0], [0.4, 1], [0.85, 1], [1, 0]])
  fadeAlpha(g, 0, 0, 512, 0, [[0, 0], [0.2, 1], [0.8, 1], [1, 0]])
  return tex(c)
}

function horizonTexture() {
  const [c, g] = canvas(512, 256)
  const gr = g.createLinearGradient(0, 0, 0, 256)
  gr.addColorStop(0, 'rgba(185,169,227,0)')
  gr.addColorStop(0.6, 'rgba(214,180,214,.55)')
  gr.addColorStop(1, 'rgba(247,202,164,.85)')
  g.fillStyle = gr
  g.fillRect(0, 0, 512, 256)
  fadeAlpha(g, 0, 0, 512, 0, [[0, 0], [0.2, 1], [0.8, 1], [1, 0]])
  return tex(c)
}
