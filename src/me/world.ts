import * as THREE from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { WindowWall, type RoomOptions } from './room'

/**
 * Desk corner: desk model + wall with a window + shelf + rug, all inside one group so the
 * whole corner can be placed/rotated. Collision uses a height field in the
 * group's local frame (rasterised once from the desk mesh + analytic wall box),
 * so "can I stand here / am I blocked" is one lookup.
 */

export const DESK_WIDTH = 1.6
export const WALL = { height: 2.5, thickness: 0.06, width: 3.0 }
/** Collision for the wall: where the painted wall is solid (it fades out further left) */
const WALL_SOLID = { x0: -3.0, x1: 1.9, depth: 0.2 }
/** Shelf on the wall left of the window, beside the desk (so hanging clears it) */
export const SHELF = { y: 2.05, length: 0.6, depth: 0.3, thickness: 0.035, x: -1.2 }

const CELL = 0.04
/** Monitor panel centre in group-local metres (measured from desk.glb) */
const MONITOR = { x: 0.05, y: 1.16, z: -0.08, width: 0.85, height: 0.42 }

export interface ShelfInfo {
  /** Grip line, world space: centre of the shelf front edge */
  grip: THREE.Vector3
  /** Unit vector along the shelf, world */
  along: THREE.Vector3
  /** Unit vector from the wall outwards (towards the room), world */
  out: THREE.Vector3
  halfLength: number
}

export class DeskCorner {
  readonly group = new THREE.Group()
  readonly deskModel: THREE.Object3D
  /** Desk bounds in group-local space */
  readonly deskBox = new THREE.Box3()
  tableTop = 0.75
  wallZ = 0
  readonly shelf: ShelfInfo
  readonly screen: ScreenPainter | null
  readonly window: WindowWall
  private lastT = 0

  // height field (group-local grid)
  private hx0 = 0
  private hz0 = 0
  private nx = 0
  private nz = 0
  private heights = new Float32Array(0)
  private inv = new THREE.Matrix4()

  constructor(gltf: GLTF, position: THREE.Vector3, yaw: number, room: RoomOptions = {}) {

    // Desk model: footprint DESK_WIDTH wide, centred, feet on the floor
    const dm = gltf.scene
    const bb = new THREE.Box3().setFromObject(dm)
    const sz = bb.getSize(new THREE.Vector3())
    const k = DESK_WIDTH / Math.max(sz.x, sz.z)
    dm.scale.setScalar(k)
    const c = bb.getCenter(new THREE.Vector3())
    dm.position.set(-c.x * k, -bb.min.y * k, -c.z * k)
    dm.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh) {
        m.castShadow = true
        m.receiveShadow = true
        const mat = m.material as THREE.MeshStandardMaterial
        if (mat && 'roughness' in mat) mat.roughness = 0.8
      }
    })
    this.deskModel = dm
    this.group.add(dm)
    // measure in the group's own frame (an AABB of the rotated desk would be too big)
    this.group.updateMatrixWorld(true)
    this.deskBox.setFromObject(dm)
    this.group.position.copy(position)
    this.group.rotation.y = yaw
    this.group.updateMatrixWorld(true)

    // Wall behind the desk with a window over the monitor, shelf to the left
    this.wallZ = this.deskBox.min.z - 0.1
    this.window = new WindowWall(this.wallZ, room)
    this.group.add(this.window.group)

    const wood = new THREE.MeshStandardMaterial({ color: 0xd9c4a5, roughness: 0.7 })
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(SHELF.length, SHELF.thickness, SHELF.depth), wood)
    shelf.position.set(SHELF.x, SHELF.y, this.wallZ - WALL.thickness / 2 + SHELF.depth / 2 - 0.02)
    shelf.castShadow = true
    this.group.add(shelf)
    this.window.track(shelf)

    // Soft rug
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 1.9),
      new THREE.MeshStandardMaterial({ map: rugTexture(), transparent: true, roughness: 1 }),
    )
    rug.rotation.x = -Math.PI / 2
    rug.position.set(0, 0.003, this.deskBox.max.z - 0.35)
    rug.receiveShadow = true
    this.group.add(rug)

    this.group.updateMatrixWorld(true)
    this.inv.copy(this.group.matrixWorld).invert()

    const front = new THREE.Vector3(SHELF.x, SHELF.y, this.wallZ - WALL.thickness / 2 + SHELF.depth - 0.02)
    this.shelf = {
      grip: front.applyMatrix4(this.group.matrixWorld),
      along: new THREE.Vector3(1, 0, 0).applyQuaternion(this.group.quaternion),
      out: new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion),
      halfLength: SHELF.length / 2,
    }

    this.rasterise()
    this.screen = ScreenPainter.fromModel(dm)
  }

  /** Rasterise the desk into a height grid by casting rays straight down */
  private rasterise() {
    const pad = 0.1
    const b = this.deskBox
    this.hx0 = Math.min(b.min.x, WALL_SOLID.x0) - pad
    this.hz0 = Math.min(b.min.z, this.wallZ - WALL_SOLID.depth) - pad
    const hx1 = Math.max(b.max.x, WALL_SOLID.x1) + pad
    const hz1 = b.max.z + pad
    this.nx = Math.ceil((hx1 - this.hx0) / CELL)
    this.nz = Math.ceil((hz1 - this.hz0) / CELL)
    this.heights = new Float32Array(this.nx * this.nz)
    const ray = new THREE.Raycaster()
    const o = new THREE.Vector3()
    const down = new THREE.Vector3(0, -1, 0)
    const m = this.group.matrixWorld
    const dirW = down.clone().transformDirection(m)
    for (let iz = 0; iz < this.nz; iz++) {
      for (let ix = 0; ix < this.nx; ix++) {
        const lx = this.hx0 + (ix + 0.5) * CELL
        const lz = this.hz0 + (iz + 0.5) * CELL
        let h = 0
        if (lx > b.min.x && lx < b.max.x && lz > b.min.z && lz < b.max.z) {
          o.set(lx, 3, lz).applyMatrix4(m)
          ray.set(o, dirW)
          const hit = ray.intersectObject(this.deskModel, true)[0]
          if (hit) h = this.group.worldToLocal(hit.point.clone()).y
        }
        // half-wall
        if (lx > WALL_SOLID.x0 && lx < WALL_SOLID.x1 && lz > this.wallZ - WALL_SOLID.depth && lz < this.wallZ) {
          h = Math.max(h, WALL.height)
        }
        this.heights[iz * this.nx + ix] = h
      }
    }
    // Table top = most common height in the front half of the desk
    const hist = new Map<number, number>()
    for (let iz = 0; iz < this.nz; iz++) {
      const lz = this.hz0 + (iz + 0.5) * CELL
      if (lz < (b.min.z + b.max.z) / 2) continue
      for (let ix = 0; ix < this.nx; ix++) {
        const h = Math.round(this.heights[iz * this.nx + ix] * 50) / 50
        if (h > 0.3) hist.set(h, (hist.get(h) ?? 0) + 1)
      }
    }
    let best = 0
    for (const [h, n] of hist) if (n > best) { best = n; this.tableTop = h }
  }

  private _l = new THREE.Vector3()

  /** Height of whatever is under world point (x,z): floor 0, table top, monitor, wall… */
  heightAt(x: number, z: number) {
    const l = this._l.set(x, 0, z).applyMatrix4(this.inv)
    const ix = Math.floor((l.x - this.hx0) / CELL)
    const iz = Math.floor((l.z - this.hz0) / CELL)
    if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) return 0
    return this.heights[iz * this.nx + ix]
  }

  /** Max height inside a circle (centre + 8 rim samples) */
  heightUnder(x: number, z: number, r: number) {
    let h = this.heightAt(x, z)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      h = Math.max(h, this.heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r))
    }
    return h
  }

  /** World → desk-local (x, z) */
  toLocal(p: THREE.Vector3, out = new THREE.Vector3()) {
    return out.copy(p).applyMatrix4(this.inv)
  }

  /** Is the world point within `dist` of the desk footprint? */
  near(p: THREE.Vector3, dist: number) {
    const l = this.toLocal(p, this._l)
    const b = this.deskBox
    const dx = Math.max(b.min.x - l.x, 0, l.x - b.max.x)
    const dz = Math.max(b.min.z - l.z, 0, l.z - b.max.z)
    return Math.hypot(dx, dz) < dist
  }

  tick(t: number, camera?: THREE.Vector3) {
    this.screen?.tick(t)
    this.window.tick(Math.min(0.1, Math.max(0, t - this.lastT)), camera ? this.toLocal(camera, this._c) : undefined)
    this.lastT = t
  }
  private _c = new THREE.Vector3()

  /** Monitor centre (world) and the direction it faces */
  monitor(center: THREE.Vector3, normal: THREE.Vector3) {
    center.set(MONITOR.x, MONITOR.y, MONITOR.z).applyMatrix4(this.group.matrixWorld)
    normal.set(0, 0, 1).applyQuaternion(this.group.quaternion)
  }
}

function rugTexture() {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 192
  const g = c.getContext('2d')!
  // a soft, nearly white rug with a blurred edge: no coloured plate on the floor
  g.filter = 'blur(6px)'
  g.fillStyle = '#efedf3'
  g.beginPath()
  g.roundRect(14, 14, 228, 164, 56)
  g.fill()
  g.filter = 'none'
  g.strokeStyle = 'rgba(60,50,90,.07)'
  g.lineWidth = 2
  g.beginPath()
  g.roundRect(26, 26, 204, 140, 44)
  g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export type ScreenScene = 'saver' | 'editor' | 'prototype'

/** Case names shown as the editor/prototype title, one per work session */
export const SCREEN_CASES = ['Odyssey', 'Spintr', 'Qasa', 'Vromm']

const C = {
  bg: '#140f26',
  panel: '#1c1636',
  line: '#2a2350',
  text: '#d9d2f5',
  dim: '#8c83b8',
  tokens: ['#b49cff', '#7fb2ff', '#ff9ad5', '#8be3c2', '#d9d2f5', '#ffd479'],
  app: '#f6f3fc',
  appInk: '#2a2140',
  accent: '#7c5cff',
}

/** Small deterministic random (same "code" every time for a case) */
function rng(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
}

/**
 * Paints the monitor straight into the desk's own base-colour map. The monitor's
 * purple pixels (r>110, b>170, g<110, b-g>90) become a mask; at 12 fps a scene is
 * drawn in screen space (landscape), turned into the texture's orientation (the
 * screen is stored rotated 90° in the atlas) and drawn through the mask over a
 * copy of the original texture. Scenes follow what he does at the desk:
 *   editor    – code lines appear as he types, a component card gets drawn
 *   prototype – a small app with a cursor that clicks around (hand on the mouse)
 *   saver     – soft blobs and a clock (asleep, away)
 */
export class ScreenPainter {
  private last = -1
  private out: CanvasRenderingContext2D
  private base: HTMLCanvasElement
  private fx: CanvasRenderingContext2D
  private mask: HTMLCanvasElement
  private rect: { x: number; y: number; w: number; h: number }
  readonly texture: THREE.CanvasTexture
  /** Only the screen's pixels (black elsewhere): the desk's emissive map, so the monitor can glow at night */
  readonly glow: THREE.CanvasTexture
  private material: THREE.MeshStandardMaterial | null = null
  /** Screen-space canvas (landscape: width = rect.h, height = rect.w) */
  private scr: CanvasRenderingContext2D
  scene: ScreenScene = 'saver'
  caseName = SCREEN_CASES[0]
  private caseIdx = -1
  /** Characters typed in the current editor session */
  private typed = 0
  private lines: { indent: number; tokens: [number, number][] }[] = []

  private constructor(
    out: CanvasRenderingContext2D,
    base: HTMLCanvasElement,
    fx: CanvasRenderingContext2D,
    mask: HTMLCanvasElement,
    rect: { x: number; y: number; w: number; h: number },
    texture: THREE.CanvasTexture,
  ) {
    this.out = out
    this.base = base
    this.fx = fx
    this.mask = mask
    this.rect = rect
    this.texture = texture
    const c = document.createElement('canvas')
    c.width = rect.h
    c.height = rect.w
    this.scr = c.getContext('2d')!
    this.glow = new THREE.CanvasTexture(fx.canvas)
    this.glow.flipY = texture.flipY
    this.glow.colorSpace = texture.colorSpace
    this.makeLines()
  }

  /** Switch scene; a new editor session after a break moves on to the next case */
  setScene(scene: ScreenScene) {
    if (scene === this.scene) return
    if (scene !== 'saver' && this.scene === 'saver') {
      this.caseIdx = (this.caseIdx + 1) % SCREEN_CASES.length
      this.caseName = SCREEN_CASES[this.caseIdx]
      this.typed = 0
      this.makeLines()
    }
    this.scene = scene
    this.last = -1
  }

  /** Key strokes from the typing hands */
  type(chars: number) {
    this.typed += chars
  }

  private makeLines() {
    const r = rng(this.caseIdx * 977 + 13)
    this.lines = []
    let indent = 0
    for (let i = 0; i < 60; i++) {
      const tokens: [number, number][] = []
      const n = 1 + Math.floor(r() * 4)
      for (let k = 0; k < n; k++) tokens.push([5 + Math.floor(r() * 16), Math.floor(r() * C.tokens.length)])
      this.lines.push({ indent, tokens })
      const d = r()
      if (d < 0.25 && indent < 3) indent++
      else if (d > 0.75 && indent > 0) indent--
    }
  }

  static fromModel(model: THREE.Object3D): ScreenPainter | null {
    let mat: THREE.MeshStandardMaterial | null = null
    model.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
      if (!mat && m && m.map) mat = m
    })
    const material = mat as THREE.MeshStandardMaterial | null
    const img = material?.map?.image as CanvasImageSource & { width: number; height: number } | undefined
    if (!material || !img || !img.width) return null
    const W = img.width
    const H = img.height
    const base = document.createElement('canvas')
    base.width = W
    base.height = H
    const bx = base.getContext('2d', { willReadFrequently: true })!
    bx.drawImage(img, 0, 0)
    const src = bx.getImageData(0, 0, W, H).data
    const mask = document.createElement('canvas')
    mask.width = W
    mask.height = H
    const mx = mask.getContext('2d')!
    const md = mx.createImageData(W, H)
    let x0 = W, y0 = H, x1 = 0, y1 = 0, n = 0
    for (let i = 0; i < src.length; i += 4) {
      const r = src[i], g = src[i + 1], b = src[i + 2]
      if (r > 110 && b > 170 && g < 110 && b - g > 90) {
        md.data[i + 3] = 255
        n++
        const px = (i / 4) % W
        const py = (i / 4 / W) | 0
        if (px < x0) x0 = px
        if (px > x1) x1 = px
        if (py < y0) y0 = py
        if (py > y1) y1 = py
      }
    }
    if (n < 200) return null
    mx.putImageData(md, 0, 0)
    const outC = document.createElement('canvas')
    outC.width = W
    outC.height = H
    const fxC = document.createElement('canvas')
    fxC.width = W
    fxC.height = H
    const old = material.map!
    const tex = new THREE.CanvasTexture(outC)
    tex.flipY = old.flipY
    tex.colorSpace = old.colorSpace
    tex.wrapS = old.wrapS
    tex.wrapT = old.wrapT
    tex.anisotropy = 4
    material.map = tex
    material.needsUpdate = true
    old.dispose()
    const outX = outC.getContext('2d')!
    outX.drawImage(base, 0, 0) // full copy once; later frames only repaint the screen rect
    const p = new ScreenPainter(outX, base, fxC.getContext('2d')!, mask, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, tex)
    material.emissive = new THREE.Color(0xffffff)
    material.emissiveMap = p.glow
    material.emissiveIntensity = 0
    p.material = material
    p.paint(0)
    return p
  }

  tick(t: number) {
    const f = Math.floor(t * 12)
    if (f === this.last) return
    this.last = f
    this.paint(t)
  }

  private paint(t: number) {
    const { x, y, w, h } = this.rect
    const s = this.scr
    const SW = s.canvas.width
    const SH = s.canvas.height
    if (this.scene === 'editor') this.editor(s, SW, SH, t)
    else if (this.scene === 'prototype') this.prototype(s, SW, SH, t)
    else this.saver(s, SW, SH, t)
    // screen space → atlas: the screen is stored rotated (screen x runs up the atlas)
    const g = this.fx
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(x, y, w, h)
    g.setTransform(0, -1, 1, 0, x, y + h)
    g.drawImage(s.canvas, 0, 0)
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.globalCompositeOperation = 'destination-in'
    g.drawImage(this.mask, x, y, w, h, x, y, w, h)
    g.globalCompositeOperation = 'source-over'
    this.out.drawImage(this.base, x, y, w, h, x, y, w, h)
    this.out.drawImage(this.fx.canvas, x, y, w, h, x, y, w, h)
    this.texture.needsUpdate = true
    if (this.material && this.material.emissiveIntensity > 0.001) this.glow.needsUpdate = true
  }

  /** How much the monitor glows (0 by day, ~1.3 with the lights out) */
  setGlow(k: number) {
    if (!this.material) return
    this.material.emissiveIntensity = k
    if (k > 0.001) this.glow.needsUpdate = true
  }

  private saver(g: CanvasRenderingContext2D, W: number, H: number, t: number) {
    g.fillStyle = '#120c26'
    g.fillRect(0, 0, W, H)
    const blobs: [number, string][] = [[0, '124,92,255'], [1, '200,120,255'], [2, '80,150,255']]
    for (const [k, c] of blobs) {
      const cx = W * (0.5 + Math.sin(t * 0.4 + k * 2.1) * 0.38)
      const cy = H * (0.5 + Math.cos(t * 0.33 + k * 1.7) * 0.38)
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.55)
      gr.addColorStop(0, `rgba(${c},.9)`)
      gr.addColorStop(1, `rgba(${c},0)`)
      g.fillStyle = gr
      g.fillRect(0, 0, W, H)
    }
    const d = new Date()
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    g.fillStyle = 'rgba(255,255,255,.92)'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = `600 ${Math.round(H * 0.3)}px system-ui, sans-serif`
    g.fillText(hm, W / 2, H / 2)
  }

  private titleBar(g: CanvasRenderingContext2D, W: number, label: string, dark: boolean) {
    g.fillStyle = dark ? C.panel : '#e9e3f8'
    g.fillRect(0, 0, W, 18)
    for (const [i, c] of ['#ff7a90', '#ffd479', '#8be3c2'].entries()) {
      g.fillStyle = c
      g.beginPath()
      g.arc(9 + i * 9, 9, 3, 0, Math.PI * 2)
      g.fill()
    }
    g.fillStyle = dark ? C.text : C.appInk
    g.textAlign = 'left'
    g.textBaseline = 'middle'
    g.font = '600 10px system-ui, sans-serif'
    g.fillText(label, 40, 9.5)
  }

  private editor(g: CanvasRenderingContext2D, W: number, H: number, t: number) {
    g.fillStyle = C.bg
    g.fillRect(0, 0, W, H)
    this.titleBar(g, W, `${this.caseName.toLowerCase()} — App.tsx`, true)
    const codeW = W * 0.6
    // gutter
    g.fillStyle = C.panel
    g.fillRect(0, 18, 16, H - 18)
    const LH = 11
    const top = 24
    const rows = Math.floor((H - top - 4) / LH)
    // how much of the code is typed: tokens appear char by char
    let left = this.typed
    const shown: { indent: number; tokens: [number, number][] }[] = []
    for (const l of this.lines) {
      if (left <= 0) break
      const toks: [number, number][] = []
      for (const [len, c] of l.tokens) {
        if (left <= 0) break
        const n = Math.min(len, left)
        toks.push([n, c])
        left -= len
      }
      shown.push({ indent: l.indent, tokens: toks })
    }
    const first = Math.max(0, shown.length - rows)
    let cx = 22
    let cy = top
    for (let i = first; i < shown.length; i++) {
      const l = shown[i]
      cy = top + (i - first) * LH
      g.fillStyle = C.dim
      g.globalAlpha = 0.5
      g.fillRect(5, cy + 3, 6, 3)
      g.globalAlpha = 1
      cx = 22 + l.indent * 10
      for (const [len, c] of l.tokens) {
        g.fillStyle = C.tokens[c]
        const wpx = Math.min(len * 3.2, codeW - cx - 4)
        if (wpx <= 0) break
        g.beginPath()
        g.roundRect(cx, cy + 2, wpx, 5, 2.5)
        g.fill()
        cx += wpx + 4
      }
    }
    // blinking caret at the end of the last line
    if (Math.floor(t * 2) % 2 === 0) {
      g.fillStyle = '#ffffff'
      g.fillRect(Math.min(cx, codeW - 4), cy + 1, 2, 8)
    }
    // preview panel: a component card that builds up with the code
    const px = codeW + 8
    const pw = W - px - 8
    g.fillStyle = C.panel
    g.fillRect(codeW, 18, W - codeW, H - 18)
    const k = Math.min(1, shown.length / 24)
    if (k > 0.05) {
      g.fillStyle = C.app
      g.beginPath()
      g.roundRect(px, 30, pw, (H - 44) * Math.min(1, k * 1.6), 8)
      g.fill()
      if (k > 0.3) {
        g.fillStyle = C.accent
        g.beginPath()
        g.roundRect(px + 8, 40, pw * 0.55, 6, 3)
        g.fill()
        g.fillStyle = '#cfc6ee'
        for (let i = 0; i < 3; i++) if (k > 0.4 + i * 0.12) g.fillRect(px + 8, 54 + i * 9, pw * (0.8 - i * 0.15), 4)
      }
      if (k > 0.85) {
        g.fillStyle = C.accent
        g.beginPath()
        g.roundRect(px + 8, H - 38, pw * 0.5, 14, 7)
        g.fill()
      }
    }
  }

  private prototype(g: CanvasRenderingContext2D, W: number, H: number, t: number) {
    g.fillStyle = '#e9e3f8'
    g.fillRect(0, 0, W, H)
    this.titleBar(g, W, `${this.caseName} — prototyp`, false)
    // phone-ish app in the middle
    const aw = 120
    const ax = (W - aw) / 2
    const ay = 24
    const ah = H - 30
    g.fillStyle = C.app
    g.beginPath()
    g.roundRect(ax, ay, aw, ah, 10)
    g.fill()
    g.fillStyle = C.appInk
    g.font = '700 11px system-ui, sans-serif'
    g.textAlign = 'left'
    g.textBaseline = 'middle'
    g.fillText(this.caseName, ax + 10, ay + 14)
    const items = 3
    const targets: [number, number][] = []
    for (let i = 0; i < items; i++) {
      const iy = ay + 28 + i * 26
      g.fillStyle = '#ffffff'
      g.beginPath()
      g.roundRect(ax + 8, iy, aw - 16, 20, 6)
      g.fill()
      g.fillStyle = '#cfc6ee'
      g.fillRect(ax + 14, iy + 8, aw * 0.45, 4)
      targets.push([ax + aw - 22, iy + 10])
    }
    g.fillStyle = C.accent
    g.beginPath()
    g.roundRect(ax + 8, ay + ah - 26, aw - 16, 18, 9)
    g.fill()
    targets.push([ax + aw / 2, ay + ah - 17])
    // cursor: glide to a target, click, next
    const step = 1.6
    const i = Math.floor(t / step) % targets.length
    const from = targets[(i + targets.length - 1) % targets.length]
    const to = targets[i]
    const u = Math.min(1, (t % step) / (step * 0.6))
    const e = u * u * (3 - 2 * u)
    const mx = from[0] + (to[0] - from[0]) * e
    const my = from[1] + (to[1] - from[1]) * e
    if (u >= 1) {
      const r = ((t % step) - step * 0.6) * 30
      g.strokeStyle = `rgba(124,92,255,${Math.max(0, 0.8 - r / 20)})`
      g.lineWidth = 2
      g.beginPath()
      g.arc(mx, my, 3 + r, 0, Math.PI * 2)
      g.stroke()
    }
    g.fillStyle = '#ffffff'
    g.strokeStyle = C.appInk
    g.lineWidth = 1.2
    g.beginPath()
    g.moveTo(mx, my)
    g.lineTo(mx, my + 13)
    g.lineTo(mx + 3.5, my + 10)
    g.lineTo(mx + 8, my + 10)
    g.closePath()
    g.fill()
    g.stroke()
  }
}
