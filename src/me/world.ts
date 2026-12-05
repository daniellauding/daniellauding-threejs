import * as THREE from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'

/**
 * Desk corner: desk model + half-wall + shelf + rug, all inside one group so the
 * whole corner can be placed/rotated. Collision uses a height field in the
 * group's local frame (rasterised once from the desk mesh + analytic wall box),
 * so "can I stand here / am I blocked" is one lookup.
 */

export const DESK_WIDTH = 1.6
export const WALL = { height: 1.15, thickness: 0.06, width: 3.0 }
/** Shelf hangs on a taller panel at the wall's left end, beside the desk (so hanging clears it) */
export const SHELF = { y: 2.05, length: 0.6, depth: 0.3, thickness: 0.035, x: -1.2 }
const PANEL = { height: 2.3, x0: -1.5, x1: -0.9 }

const CELL = 0.04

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

  // height field (group-local grid)
  private hx0 = 0
  private hz0 = 0
  private nx = 0
  private nz = 0
  private heights = new Float32Array(0)
  private inv = new THREE.Matrix4()

  constructor(gltf: GLTF, position: THREE.Vector3, yaw: number) {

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

    // Half-wall behind the desk, shelf on two slim posts above it
    this.wallZ = this.deskBox.min.z - 0.1
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf1edf8, roughness: 0.95 })
    const wall = new THREE.Mesh(new THREE.BoxGeometry(WALL.width, WALL.height, WALL.thickness), wallMat)
    wall.position.set(0, WALL.height / 2, this.wallZ - WALL.thickness / 2)
    wall.receiveShadow = true
    wall.castShadow = true
    this.group.add(wall)

    const wood = new THREE.MeshStandardMaterial({ color: 0xd9c4a5, roughness: 0.7 })
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(SHELF.length, SHELF.thickness, SHELF.depth), wood)
    shelf.position.set(SHELF.x, SHELF.y, this.wallZ - WALL.thickness / 2 + SHELF.depth / 2 - 0.02)
    shelf.castShadow = true
    this.group.add(shelf)
    const panelW = PANEL.x1 - PANEL.x0
    const panelH = PANEL.height - WALL.height
    const panel = new THREE.Mesh(new THREE.BoxGeometry(panelW, panelH, WALL.thickness), wallMat)
    panel.position.set((PANEL.x0 + PANEL.x1) / 2, WALL.height + panelH / 2, this.wallZ - WALL.thickness / 2)
    panel.castShadow = true
    panel.receiveShadow = true
    this.group.add(panel)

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
    this.hx0 = Math.min(b.min.x, -WALL.width / 2) - pad
    this.hz0 = Math.min(b.min.z, this.wallZ - WALL.thickness) - pad
    const hx1 = Math.max(b.max.x, WALL.width / 2) + pad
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
        if (Math.abs(lx) < WALL.width / 2 && lz > this.wallZ - WALL.thickness && lz < this.wallZ) {
          h = Math.max(h, lx > PANEL.x0 && lx < PANEL.x1 ? PANEL.height : WALL.height)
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

  tick(t: number) {
    this.screen?.tick(t)
  }
}

function rugTexture() {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 192
  const g = c.getContext('2d')!
  g.fillStyle = '#e6def7'
  g.beginPath()
  g.roundRect(8, 8, 240, 176, 60)
  g.fill()
  g.strokeStyle = 'rgba(122,92,214,.25)'
  g.lineWidth = 3
  g.beginPath()
  g.roundRect(22, 22, 212, 148, 48)
  g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/**
 * Paints an animated screensaver straight into the desk's own base-colour map.
 * The monitor's purple pixels (r>110, b>170, g<110, b-g>90) become a mask; every
 * ~83 ms (12 fps) we draw soft lilac/blue blobs through that mask over a copy of
 * the original texture. No extra plane floating in front of the monitor.
 */
export class ScreenPainter {
  private last = -1
  private out: CanvasRenderingContext2D
  private base: HTMLCanvasElement
  private fx: CanvasRenderingContext2D
  private mask: HTMLCanvasElement
  private rect: { x: number; y: number; w: number; h: number }
  readonly texture: THREE.CanvasTexture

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
    const g = this.fx
    g.globalCompositeOperation = 'source-over'
    g.clearRect(x, y, w, h)
    g.fillStyle = '#120c26'
    g.fillRect(x, y, w, h)
    const blobs: [number, string][] = [[0, '124,92,255'], [1, '200,120,255'], [2, '80,150,255']]
    for (const [k, c] of blobs) {
      const cx = x + w * (0.5 + Math.sin(t * 0.4 + k * 2.1) * 0.38)
      const cy = y + h * (0.5 + Math.cos(t * 0.33 + k * 1.7) * 0.38)
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.55)
      gr.addColorStop(0, `rgba(${c},.9)`)
      gr.addColorStop(1, `rgba(${c},0)`)
      g.fillStyle = gr
      g.fillRect(x, y, w, h)
    }
    g.globalCompositeOperation = 'destination-in'
    g.drawImage(this.mask, x, y, w, h, x, y, w, h)
    g.globalCompositeOperation = 'source-over'
    this.out.drawImage(this.base, x, y, w, h, x, y, w, h)
    this.out.drawImage(this.fx.canvas, x, y, w, h, x, y, w, h)
    this.texture.needsUpdate = true
  }
}
