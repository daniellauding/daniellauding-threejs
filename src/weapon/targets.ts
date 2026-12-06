import * as THREE from 'three'
import { registerCollidable } from '../scene'

/**
 * A small shooting range: crates, bottles on a bench and target boards. A hit
 * breaks the target into fragments (velocity + gravity, bounce, fade) and it
 * pops back after a few seconds. Geometries and materials are shared; the
 * fragments come from a fixed pool.
 */

type Kind = 'crate' | 'bottle' | 'board'

const RESPAWN = 4
const POP = 0.25
const FRAG_LIFE = 1.9
const FRAG_FADE = 0.6

export interface Target {
  kind: Kind
  /** What the shot hits (hidden while broken) */
  root: THREE.Object3D
  broken: boolean
  t: number
  /** Read by the collision loop through userData.skipWhenActive: broken = walk through */
  readonly isActive: boolean
}

interface Frag {
  mesh: THREE.Mesh
  vel: THREE.Vector3
  spin: THREE.Vector3
  half: number
  t: number
}

function crateTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  g.fillStyle = '#a8743f'
  g.fillRect(0, 0, 128, 128)
  // planks
  g.strokeStyle = 'rgba(60,35,15,0.45)'
  g.lineWidth = 2
  for (let y = 0; y <= 128; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(128, y); g.stroke() }
  // frame and brace
  g.strokeStyle = '#6b4423'
  g.lineWidth = 14
  g.strokeRect(7, 7, 114, 114)
  g.lineWidth = 12
  g.beginPath(); g.moveTo(12, 116); g.lineTo(116, 12); g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function boardTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const rings = ['#f4efe6', '#d63a3a', '#f4efe6', '#d63a3a', '#f4efe6', '#d63a3a']
  rings.forEach((col, i) => {
    g.fillStyle = col
    g.beginPath(); g.arc(64, 64, 64 - i * 10.5, 0, Math.PI * 2); g.fill()
  })
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

const _v = new THREE.Vector3()
const _c = new THREE.Vector3()

export class Targets {
  readonly list: Target[] = []
  private scene: THREE.Scene
  private frags: Frag[] = []
  private nextFrag = 0
  private fragBox = new THREE.BoxGeometry(1, 1, 1)
  private fragShard = new THREE.TetrahedronGeometry(1)
  private colors: Record<Kind, number[]> = {
    crate: [0xa8743f, 0x6b4423, 0x8a5a2e],
    bottle: [0x3fa36b, 0x2f8f4f, 0x8fe0b0],
    board: [0xd63a3a, 0xf4efe6, 0xd63a3a],
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene

    const crateMat = new THREE.MeshStandardMaterial({ map: crateTexture(), roughness: 0.85 })
    const crateGeo = new THREE.BoxGeometry(0.7, 0.7, 0.7)
    const bottleMat = new THREE.MeshStandardMaterial({
      color: 0x2f8f4f, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.82,
    })
    const bottleGeo = new THREE.LatheGeometry([
      [0, 0], [0.055, 0], [0.06, 0.01], [0.06, 0.17], [0.05, 0.21], [0.022, 0.25], [0.02, 0.31], [0.024, 0.315], [0, 0.315],
    ].map(([x, y]) => new THREE.Vector2(x, y)), 14)
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.9 })
    const boardMat = new THREE.MeshStandardMaterial({ map: boardTexture(), roughness: 0.7 })
    const boardRim = new THREE.MeshStandardMaterial({ color: 0xe8e1d4, roughness: 0.8 })
    const boardGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.05, 32)
    const postGeo = new THREE.BoxGeometry(0.07, 1.1, 0.07)

    // Crates: east of the skateboard path, in front of the torus knot
    for (const [x, z, ry] of [[-8.3, -12.6, 0.2], [-7.4, -13.1, -0.35], [-9.1, -13.4, 0.6]] as const) {
      const m = new THREE.Mesh(crateGeo, crateMat)
      m.position.set(x, 0.35, z)
      m.rotation.y = ry
      this.add('crate', m, true)
    }

    // A bench with three bottles
    const bench = new THREE.Group()
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.06, 0.4), woodMat)
    top.position.y = 0.78
    bench.add(top)
    for (const lx of [-0.65, 0.65]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.75, 0.34), woodMat)
      leg.position.set(lx, 0.375, 0)
      bench.add(leg)
    }
    bench.position.set(-4.6, 0, -14)
    bench.traverse((o) => { o.castShadow = o.receiveShadow = true })
    scene.add(bench)
    registerCollidable(bench)
    for (const bx of [-0.45, 0, 0.45]) {
      const b = new THREE.Mesh(bottleGeo, bottleMat)
      b.position.set(-4.6 + bx, 0.81, -14)
      this.add('bottle', b, false)
    }

    // Target boards on posts, facing the rifle's spawn
    for (const [x, z] of [[-1.6, -15.5], [1.4, -16.5]] as const) {
      const post = new THREE.Mesh(postGeo, woodMat)
      post.position.set(x, 0.55, z - 0.06)
      post.castShadow = true
      scene.add(post)
      registerCollidable(post)
      const board = new THREE.Group()
      // the cylinder's caps carry the rings; turned so a cap faces +z
      const face = new THREE.Mesh(boardGeo, [boardRim, boardMat, boardMat])
      face.rotation.x = Math.PI / 2
      board.add(face)
      board.position.set(x, 1.25, z)
      this.add('board', board, false)
    }

    // Fragment pool (own materials only so each can fade on its own)
    for (let i = 0; i < 72; i++) {
      const mesh = new THREE.Mesh(this.fragBox, new THREE.MeshStandardMaterial({ roughness: 0.7, transparent: true }))
      mesh.visible = false
      mesh.castShadow = true
      scene.add(mesh)
      this.frags.push({ mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), half: 0.05, t: FRAG_LIFE })
    }
  }

  private add(kind: Kind, root: THREE.Object3D, collide: boolean) {
    root.traverse((o) => { o.castShadow = true; o.receiveShadow = true })
    this.scene.add(root)
    const target: Target = {
      kind, root, broken: false, t: 0,
      get isActive() { return this.broken },
    }
    root.userData.target = target
    if (collide) {
      registerCollidable(root)
      root.userData.skipWhenActive = target
    }
    this.list.push(target)
  }

  /** The target an intersected object belongs to (or null) */
  targetOf(obj: THREE.Object3D | null): Target | null {
    for (let o = obj; o; o = o.parent) if (o.userData.target) return o.userData.target as Target
    return null
  }

  /** Objects a shot can hit right now (broken targets are hidden but would still raycast) */
  collectAlive(out: THREE.Object3D[]) {
    for (const t of this.list) if (!t.broken) out.push(t.root)
  }

  /** Smash it: fragments fly away from the hit along the shot */
  shatter(t: Target, point: THREE.Vector3, shotDir: THREE.Vector3) {
    if (t.broken) return
    t.broken = true
    t.t = 0
    t.root.visible = false
    t.root.getWorldPosition(_c)
    const count = t.kind === 'crate' ? 12 : t.kind === 'bottle' ? 8 : 10
    const cols = this.colors[t.kind]
    const spread = t.kind === 'crate' ? 0.3 : t.kind === 'bottle' ? 0.06 : 0.3
    for (let k = 0; k < count; k++) {
      const f = this.frags[this.nextFrag]
      this.nextFrag = (this.nextFrag + 1) % this.frags.length
      const m = f.mesh
      const mat = m.material as THREE.MeshStandardMaterial
      mat.color.setHex(cols[k % cols.length])
      mat.opacity = t.kind === 'bottle' ? 0.85 : 1
      m.geometry = t.kind === 'bottle' ? this.fragShard : this.fragBox
      // size: planks, glass shards, board chips
      if (t.kind === 'crate') m.scale.set(0.08 + Math.random() * 0.22, 0.04 + Math.random() * 0.05, 0.08 + Math.random() * 0.14)
      else if (t.kind === 'bottle') m.scale.setScalar(0.025 + Math.random() * 0.03)
      else m.scale.set(0.1 + Math.random() * 0.14, 0.1 + Math.random() * 0.14, 0.04)
      f.half = Math.min(m.scale.x, m.scale.y, m.scale.z) * 0.5
      // start inside the target's volume, biased towards the hit point
      m.position.set(
        _c.x + (Math.random() - 0.5) * spread * 2,
        Math.max(_c.y + (Math.random() - 0.5) * spread * 2, f.half),
        _c.z + (Math.random() - 0.5) * spread * 2,
      ).lerp(point, 0.25)
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6)
      // outwards from the centre + along the shot + a bit of lift
      _v.subVectors(m.position, _c).normalize()
      f.vel.copy(_v).multiplyScalar(1.5 + Math.random() * 2.5)
        .addScaledVector(shotDir, 2.5 + Math.random() * 3)
      f.vel.y += 1.5 + Math.random() * 2.5
      f.spin.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18)
      f.t = 0
      m.visible = true
    }
  }

  update(dt: number) {
    for (const t of this.list) {
      if (t.broken) {
        t.t += dt
        if (t.t >= RESPAWN) {
          t.broken = false
          t.t = 0
          t.root.visible = true
          t.root.scale.setScalar(0.001)
        }
      } else if (t.t < POP) {
        // pop back in with a small overshoot
        t.t += dt
        const k = Math.min(t.t / POP, 1)
        const s = k < 1 ? 1 + Math.sin(k * Math.PI) * 0.12 - (1 - k) * (1 - k) : 1
        t.root.scale.setScalar(Math.max(s, 0.001))
      }
    }

    for (const f of this.frags) {
      if (!f.mesh.visible) continue
      f.t += dt
      if (f.t >= FRAG_LIFE) { f.mesh.visible = false; continue }
      const m = f.mesh
      f.vel.y -= 9.8 * dt
      m.position.addScaledVector(f.vel, dt)
      if (m.position.y < f.half) {
        m.position.y = f.half
        f.vel.y *= -0.3
        f.vel.x *= 0.6
        f.vel.z *= 0.6
        f.spin.multiplyScalar(0.6)
      }
      m.rotation.x += f.spin.x * dt
      m.rotation.y += f.spin.y * dt
      m.rotation.z += f.spin.z * dt
      const left = FRAG_LIFE - f.t
      if (left < FRAG_FADE) {
        const mat = m.material as THREE.MeshStandardMaterial
        mat.opacity = (m.geometry === this.fragShard ? 0.85 : 1) * (left / FRAG_FADE)
      }
    }
  }
}
