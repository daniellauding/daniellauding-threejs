import * as THREE from 'three'

/**
 * The sniper round you can see: a bright tracer slug that flies from the muzzle to
 * the hit at SPEED (the hit itself is instant, hitscan; the slug is the picture of it)
 * and a thin vapour trail along the whole line that lingers and fades. Pooled: firing
 * never allocates. Made on the first sniper shot.
 */

const SPEED = 520
const SLUG_LEN = 7
const TRAIL_LIFE = 0.9

const _up = new THREE.Vector3(0, 1, 0)
const _d = new THREE.Vector3()

interface Slug { mesh: THREE.Mesh; from: THREE.Vector3; dir: THREE.Vector3; len: number; s: number }
interface Trail { mesh: THREE.Mesh; t: number }

export class SniperFx {
  private slugs: Slug[] = []
  private trails: Trail[] = []
  private next = 0

  constructor(scene: THREE.Scene) {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true)
    geo.translate(0, 0.5, 0)
    for (let i = 0; i < 4; i++) {
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: 0xfff1c4, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }))
      mesh.visible = false
      mesh.frustumCulled = false
      mesh.renderOrder = 10
      scene.add(mesh)
      this.slugs.push({ mesh, from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0, s: 1e9 })
      const tm = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: 0xdfe9f5, transparent: true, opacity: 0, depthWrite: false,
      }))
      tm.visible = false
      tm.frustumCulled = false
      tm.renderOrder = 7
      scene.add(tm)
      this.trails.push({ mesh: tm, t: TRAIL_LIFE })
    }
  }

  /** A round from `from` to `to` */
  shot(from: THREE.Vector3, to: THREE.Vector3) {
    const i = this.next
    this.next = (this.next + 1) % this.slugs.length
    _d.subVectors(to, from)
    const len = Math.max(_d.length(), 0.01)
    _d.divideScalar(len)
    const sl = this.slugs[i]
    sl.from.copy(from)
    sl.dir.copy(_d)
    sl.len = len
    sl.s = 0
    sl.mesh.quaternion.setFromUnitVectors(_up, _d)
    sl.mesh.visible = true
    this.place(sl)
    const tr = this.trails[i]
    tr.mesh.position.copy(from)
    tr.mesh.quaternion.copy(sl.mesh.quaternion)
    tr.mesh.scale.set(0.012, len, 0.012)
    tr.mesh.visible = true
    tr.t = 0
  }

  private place(sl: Slug) {
    const head = Math.min(sl.s, sl.len)
    const tail = Math.max(0, head - SLUG_LEN)
    sl.mesh.position.copy(sl.from).addScaledVector(sl.dir, tail)
    // thicker the further it is, so it still reads at 200 m through the scope
    const r = 0.018 + head * 0.00025
    sl.mesh.scale.set(r, Math.max(0.01, head - tail), r)
  }

  update(dt: number) {
    for (const sl of this.slugs) {
      if (!sl.mesh.visible) continue
      sl.s += SPEED * dt
      if (sl.s - SLUG_LEN >= sl.len) { sl.mesh.visible = false; continue }
      this.place(sl)
    }
    for (const tr of this.trails) {
      if (!tr.mesh.visible) continue
      tr.t += dt
      if (tr.t >= TRAIL_LIFE) { tr.mesh.visible = false; continue }
      const k = tr.t / TRAIL_LIFE
      ;(tr.mesh.material as THREE.MeshBasicMaterial).opacity = 0.32 * (1 - k) * (1 - k)
      const r = 0.012 + k * 0.03
      tr.mesh.scale.x = tr.mesh.scale.z = r
    }
  }
}
