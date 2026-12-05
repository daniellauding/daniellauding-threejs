import * as THREE from 'three'

/** Window in the wall behind the desk, group-local metres (centred over the monitor) */
export const WINDOW = { x0: -0.47, x1: 0.57, y0: 1.47, y1: 2.07 }

/**
 * Full-height wall with a window: four wall blocks around the hole, a sill, a
 * frame, two casements that swing into the room, and a sunset over the sea a bit
 * behind the wall. The view is drawn only where the hole is visible (stencil),
 * so it never shows beside the wall or over anything in front of the window.
 * Needs a renderer with `stencil: true`.
 */
export class WindowWall {
  readonly group = new THREE.Group()
  readonly view = new THREE.Group()
  private panes: { hinge: THREE.Group; dir: number }[] = []
  private open = 0
  private openT = 0

  constructor(width: number, height: number, thickness: number, wallZ: number, wallMat: THREE.Material) {
    const { x0, x1, y0, y1 } = WINDOW
    const hw = width / 2
    const z = wallZ - thickness / 2
    for (const [a, b, c, d] of [
      [-hw, x0, 0, height],
      [x1, hw, 0, height],
      [x0, x1, 0, y0],
      [x0, x1, y1, height],
    ]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(b - a, d - c, thickness), wallMat)
      m.position.set((a + b) / 2, (c + d) / 2, z)
      m.receiveShadow = true
      m.castShadow = true
      this.group.add(m)
    }
    const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 })
    const cx = (x0 + x1) / 2
    const cy = (y0 + y1) / 2
    const w = x1 - x0
    const h = y1 - y0
    const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, 0.03, 0.16), white)
    sill.position.set(cx, y0 - 0.015, wallZ + 0.05)
    sill.castShadow = true
    sill.receiveShadow = true
    this.group.add(sill)
    for (const [fw, fh, fx, fy] of [
      [w + 0.06, 0.04, cx, y1 + 0.02],
      [w + 0.06, 0.04, cx, y0 + 0.005],
      [0.04, h + 0.04, x0 - 0.02, cy],
      [0.04, h + 0.04, x1 + 0.02, cy],
    ]) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, thickness + 0.04), white)
      f.position.set(fx, fy, z)
      this.group.add(f)
    }

    // the view: stencil writer in the hole, landscape far behind it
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
    hole.position.set(cx, cy, z)
    hole.renderOrder = 1
    const land = new THREE.Mesh(
      new THREE.PlaneGeometry(4.2, 2.46),
      new THREE.MeshBasicMaterial({
        map: sunsetTexture(),
        toneMapped: false,
        depthTest: false,
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: THREE.EqualStencilFunc,
      }),
    )
    // horizon (63 % down the picture) just below the window's middle
    land.position.set(cx, cy + 0.28, wallZ - 1.6)
    land.renderOrder = 2
    this.view.add(hole, land)
    this.group.add(this.view)

    // casements, hinged at the sides, opening into the room
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.14, roughness: 0.05, metalness: 0 })
    const pw = w / 2
    for (const [hx, dir] of [[x0, 1], [x1, -1]] as const) {
      const hinge = new THREE.Group()
      hinge.position.set(hx, cy, wallZ + 0.005)
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(pw - 0.02, h - 0.03), glass)
      pane.position.x = (dir * pw) / 2
      hinge.add(pane)
      for (const [bw, bh, bx, by] of [
        [pw, 0.025, (dir * pw) / 2, h / 2 - 0.0125],
        [pw, 0.025, (dir * pw) / 2, -h / 2 + 0.0125],
        [0.025, h, dir * 0.0125, 0],
        [0.025, h, dir * (pw - 0.0125), 0],
      ]) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.025), white)
        b.position.set(bx, by, 0)
        b.castShadow = true
        hinge.add(b)
      }
      this.group.add(hinge)
      this.panes.push({ hinge, dir })
    }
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

  /** Show the sunset through the window (false: the page shows through the hole) */
  setView(on: boolean) {
    this.view.visible = on
  }

  tick(dt: number) {
    this.open += (this.openT - this.open) * (1 - Math.exp(-dt * 4))
    for (const p of this.panes) p.hinge.rotation.y = -p.dir * this.open * 1.75
  }
}

/** Calm sunset over the sea and a beach (painted once) */
function sunsetTexture() {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 600
  const g = c.getContext('2d')!
  const sky = g.createLinearGradient(0, 0, 0, 380)
  sky.addColorStop(0, '#6f8fd0')
  sky.addColorStop(0.5, '#b9a9e3')
  sky.addColorStop(1, '#f7caa4')
  g.fillStyle = sky
  g.fillRect(0, 0, 1024, 380)
  const sun = g.createRadialGradient(700, 370, 0, 700, 370, 160)
  sun.addColorStop(0, 'rgba(255,230,190,.95)')
  sun.addColorStop(1, 'rgba(255,230,190,0)')
  g.fillStyle = sun
  g.fillRect(0, 200, 1024, 180)
  g.fillStyle = 'rgba(120,110,170,.35)'
  g.beginPath()
  g.moveTo(0, 380)
  for (let i = 0; i <= 1024; i += 32) g.lineTo(i, 360 - Math.sin(i * 0.01) * 18 - Math.sin(i * 0.031) * 8)
  g.lineTo(1024, 380)
  g.fill()
  const sea = g.createLinearGradient(0, 380, 0, 470)
  sea.addColorStop(0, '#7d93c8')
  sea.addColorStop(1, '#9fb4d8')
  g.fillStyle = sea
  g.fillRect(0, 380, 1024, 90)
  // deterministic glints and grass (no Math.random: same picture every time)
  let s = 7
  const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
  g.fillStyle = 'rgba(255,240,220,.5)'
  for (let i = 0; i < 40; i++) g.fillRect(560 + r() * 280, 384 + r() * 80, 20 + r() * 60, 2)
  const sand = g.createLinearGradient(0, 470, 0, 600)
  sand.addColorStop(0, '#eadcc5')
  sand.addColorStop(1, '#d6c1a1')
  g.fillStyle = sand
  g.fillRect(0, 470, 1024, 130)
  g.fillStyle = 'rgba(90,120,80,.55)'
  for (let i = 0; i < 26; i++) {
    const x0 = r() * 1024
    const y0 = 520 + r() * 70
    g.beginPath()
    g.moveTo(x0, y0)
    g.lineTo(x0 - 6, y0 - 26 - r() * 20)
    g.lineTo(x0 + 3, y0)
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
