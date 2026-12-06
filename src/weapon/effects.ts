import * as THREE from 'three'

/**
 * Railgun shot effects: beam, muzzle flash, impact sparks and scorch decals.
 * Everything is pooled and built once – firing only moves, shows and fades
 * objects that already exist (no per-shot geometry, material or mesh).
 */

const BEAM_LIFE = 0.3
const FLASH_LIFE = 0.07
const SPARK_LIFE = 0.45
const DECAL_LIFE = 6
const DECAL_FADE = 2

const _up = new THREE.Vector3(0, 1, 0)
const _d = new THREE.Vector3()
const _p = new THREE.Vector3()

/** Soft round glow, drawn once on a canvas (flash, sparks) */
function glowTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  r.addColorStop(0, 'rgba(255,255,255,1)')
  r.addColorStop(0.25, 'rgba(200,240,255,0.9)')
  r.addColorStop(0.6, 'rgba(80,170,255,0.35)')
  r.addColorStop(1, 'rgba(40,120,255,0)')
  g.fillStyle = r
  g.fillRect(0, 0, 64, 64)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** Scorch mark: dark burnt centre with a faint blue rim (railgun slug) */
function scorchTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  r.addColorStop(0, 'rgba(10,10,14,0.95)')
  r.addColorStop(0.35, 'rgba(20,20,28,0.8)')
  r.addColorStop(0.6, 'rgba(90,170,255,0.55)')
  r.addColorStop(0.75, 'rgba(30,30,40,0.3)')
  r.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = r
  g.fillRect(0, 0, 64, 64)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

interface Beam { core: THREE.Mesh; glow: THREE.Mesh; t: number }
interface Decal { mesh: THREE.Mesh; t: number }

export class ShotEffects {
  private scene: THREE.Scene
  private beams: Beam[] = []
  private nextBeam = 0
  private flash: THREE.Sprite
  private flashT = 1
  private flashSize = 0.55
  private flashLight = 25
  private light: THREE.PointLight
  private sparks: THREE.Points
  private sparkPos: Float32Array
  private sparkVel: Float32Array
  private sparkLife: Float32Array
  private nextSpark = 0
  private liveSparks = 0
  private decals: Decal[] = []
  private nextDecal = 0
  private readonly SPARKS = 96

  constructor(scene: THREE.Scene) {
    this.scene = scene

    // Beam: unit cylinder along +Y from 0 to 1, scaled to the shot's length
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true)
    beamGeo.translate(0, 0.5, 0)
    for (let i = 0; i < 6; i++) {
      const core = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
        color: 0xeaffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }))
      const glow = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
        color: 0x2f8dff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }))
      for (const m of [core, glow]) { m.visible = false; m.frustumCulled = false; m.renderOrder = 10; scene.add(m) }
      this.beams.push({ core, glow, t: BEAM_LIFE })
    }

    const glowTex = glowTexture()
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xd8f4ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }))
    this.flash.visible = false
    this.flash.renderOrder = 11
    scene.add(this.flash)
    // One permanent light (adding/removing lights would recompile every material)
    this.light = new THREE.PointLight(0x9fd8ff, 0, 6, 2)
    scene.add(this.light)

    const n = this.SPARKS
    this.sparkPos = new Float32Array(n * 3).fill(-9999)
    this.sparkVel = new Float32Array(n * 3)
    this.sparkLife = new Float32Array(n)
    const sg = new THREE.BufferGeometry()
    sg.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3).setUsage(THREE.DynamicDrawUsage))
    this.sparks = new THREE.Points(sg, new THREE.PointsMaterial({
      map: glowTex, color: 0xbfe9ff, size: 0.09, sizeAttenuation: true, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }))
    this.sparks.frustumCulled = false
    this.sparks.visible = false
    scene.add(this.sparks)

    const decalGeo = new THREE.CircleGeometry(0.13, 20)
    const scorch = scorchTexture()
    for (let i = 0; i < 20; i++) {
      const mesh = new THREE.Mesh(decalGeo, new THREE.MeshBasicMaterial({
        map: scorch, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
      }))
      mesh.visible = false
      mesh.renderOrder = 5
      scene.add(mesh)
      this.decals.push({ mesh, t: DECAL_LIFE })
    }
  }

  /** Bright beam from the muzzle to the hit point, fading over ~0.3 s */
  beam(from: THREE.Vector3, to: THREE.Vector3) {
    const b = this.beams[this.nextBeam]
    this.nextBeam = (this.nextBeam + 1) % this.beams.length
    _d.subVectors(to, from)
    const len = Math.max(_d.length(), 0.01)
    _d.divideScalar(len)
    for (const m of [b.core, b.glow]) {
      m.position.copy(from)
      m.quaternion.setFromUnitVectors(_up, _d)
      m.scale.set(1, len, 1)
      m.visible = true
    }
    b.t = 0
    this.styleBeam(b)
  }

  /** Muzzle flash: a short bright glow and a blink of light */
  muzzle(at: THREE.Vector3, size = 0.55, light = 25) {
    this.flashSize = size
    this.flashLight = light
    this.flash.position.copy(at)
    this.flash.material.rotation = Math.random() * Math.PI
    this.flash.visible = true
    this.flashT = 0
    this.light.position.copy(at)
  }

  /** Sparks bursting off the surface, plus a scorch mark when `decal` */
  impact(point: THREE.Vector3, normal: THREE.Vector3, decalOn: THREE.Object3D | null) {
    for (let k = 0; k < 14; k++) {
      const i = this.nextSpark
      this.nextSpark = (this.nextSpark + 1) % this.SPARKS
      this.sparkPos[i * 3] = point.x
      this.sparkPos[i * 3 + 1] = point.y
      this.sparkPos[i * 3 + 2] = point.z
      // a cone around the surface normal
      _p.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(1.6).add(normal).normalize()
      const speed = 2 + Math.random() * 4
      this.sparkVel[i * 3] = _p.x * speed
      this.sparkVel[i * 3 + 1] = _p.y * speed + 1
      this.sparkVel[i * 3 + 2] = _p.z * speed
      this.sparkLife[i] = SPARK_LIFE * (0.6 + Math.random() * 0.4)
    }
    this.liveSparks = this.SPARKS
    this.sparks.visible = true
    this.sparks.geometry.attributes.position.needsUpdate = true

    if (!decalOn) return
    const d = this.decals[this.nextDecal]
    this.nextDecal = (this.nextDecal + 1) % this.decals.length
    const m = d.mesh
    // world placement first, then hang it on the surface's object (spinning shapes keep it)
    if (m.parent !== this.scene) this.scene.attach(m)
    m.position.copy(point).addScaledVector(normal, 0.004)
    m.lookAt(_p.copy(point).add(normal))
    m.rotateZ(Math.random() * Math.PI * 2)
    m.scale.setScalar(0.8 + Math.random() * 0.4)
    m.updateMatrixWorld()
    decalOn.attach(m)
    ;(m.material as THREE.MeshBasicMaterial).opacity = 1
    m.visible = true
    d.t = 0
  }

  private styleBeam(b: Beam) {
    const k = b.t / BEAM_LIFE // 0 → 1
    const fade = 1 - k
    ;(b.core.material as THREE.MeshBasicMaterial).opacity = fade * fade
    ;(b.glow.material as THREE.MeshBasicMaterial).opacity = 0.7 * fade
    // the core thins out, the glow widens as it dissipates
    const rc = 0.012 * (1 - 0.6 * k)
    const rg = 0.045 + 0.08 * k
    b.core.scale.x = b.core.scale.z = rc
    b.glow.scale.x = b.glow.scale.z = rg
  }

  update(dt: number) {
    for (const b of this.beams) {
      if (!b.core.visible) continue
      b.t += dt
      if (b.t >= BEAM_LIFE) { b.core.visible = b.glow.visible = false; continue }
      this.styleBeam(b)
    }

    if (this.flash.visible) {
      this.flashT += dt
      const k = this.flashT / FLASH_LIFE
      if (k >= 1) { this.flash.visible = false; this.light.intensity = 0 }
      else {
        const s = this.flashSize * (1 - 0.4 * k)
        this.flash.scale.set(s, s, s)
        this.flash.material.opacity = 1 - k
        this.light.intensity = this.flashLight * (1 - k)
      }
    }

    if (this.liveSparks > 0) {
      let alive = 0
      const pos = this.sparkPos, vel = this.sparkVel, life = this.sparkLife
      for (let i = 0; i < this.SPARKS; i++) {
        if (life[i] <= 0) continue
        life[i] -= dt
        if (life[i] <= 0) { pos[i * 3 + 1] = -9999; continue }
        alive++
        vel[i * 3 + 1] -= 9.8 * dt
        pos[i * 3] += vel[i * 3] * dt
        pos[i * 3 + 1] += vel[i * 3 + 1] * dt
        pos[i * 3 + 2] += vel[i * 3 + 2] * dt
        if (pos[i * 3 + 1] < 0.02) { pos[i * 3 + 1] = 0.02; vel[i * 3 + 1] *= -0.3 }
      }
      this.liveSparks = alive
      this.sparks.visible = alive > 0
      this.sparks.geometry.attributes.position.needsUpdate = true
    }

    for (const d of this.decals) {
      if (!d.mesh.visible) continue
      d.t += dt
      const left = DECAL_LIFE - d.t
      if (left <= 0) { d.mesh.visible = false; continue }
      if (left < DECAL_FADE) (d.mesh.material as THREE.MeshBasicMaterial).opacity = left / DECAL_FADE
    }
  }
}
