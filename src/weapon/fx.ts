import * as THREE from 'three'
import { mapHooks } from '../maps/hooks'

/**
 * Effects for the other weapons: machinegun tracers and a warm muzzle flash,
 * rocket smoke, explosions (fireball, light, smoke, big scorch) and the grenade's
 * throw arc. Pooled like src/weapon/effects.ts: firing never allocates.
 */

const TRACER_LIFE = 0.07
const FLASH_LIFE = 0.05
const PUFF_LIFE = 0.9
const BOOM_LIFE = 0.45
const SCORCH_LIFE = 9
const SCORCH_FADE = 3
const ARC_POINTS = 40

const _up = new THREE.Vector3(0, 1, 0)
const _d = new THREE.Vector3()

function radial(stops: Array<[number, string]>) {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  for (const [k, col] of stops) r.addColorStop(k, col)
  g.fillStyle = r
  g.fillRect(0, 0, 64, 64)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

interface Tracer { mesh: THREE.Mesh; t: number }
interface Puff { s: THREE.Sprite; v: THREE.Vector3; t: number; life: number; size: number }
interface Boom { ball: THREE.Mesh; core: THREE.Mesh; t: number; r: number }
interface Scorch { mesh: THREE.Mesh; t: number }

export class WeaponFx {
  private tracers: Tracer[] = []
  private nextTracer = 0
  private flash: THREE.Sprite
  private flashT = 1
  private flashSize = 0.4
  private puffs: Puff[] = []
  private nextPuff = 0
  private booms: Boom[] = []
  private nextBoom = 0
  private light: THREE.PointLight
  private lightT = 1
  private scorches: Scorch[] = []
  private nextScorch = 0
  readonly arc: THREE.Line
  private arcPos: Float32Array

  constructor(scene: THREE.Scene) {
    const tracerGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true)
    tracerGeo.translate(0, 0.5, 0)
    for (let i = 0; i < 16; i++) {
      const mesh = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({
        color: 0xffd27a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }))
      mesh.visible = false
      mesh.frustumCulled = false
      mesh.renderOrder = 10
      scene.add(mesh)
      this.tracers.push({ mesh, t: TRACER_LIFE })
    }

    const fire = radial([[0, 'rgba(255,255,230,1)'], [0.25, 'rgba(255,200,90,0.95)'], [0.6, 'rgba(255,110,40,0.4)'], [1, 'rgba(255,60,20,0)']])
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: fire, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
    this.flash.visible = false
    this.flash.renderOrder = 11
    scene.add(this.flash)

    const smoke = radial([[0, 'rgba(230,225,235,0.75)'], [0.5, 'rgba(160,150,170,0.35)'], [1, 'rgba(120,110,130,0)']])
    for (let i = 0; i < 90; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smoke, transparent: true, depthWrite: false }))
      s.visible = false
      s.renderOrder = 6
      scene.add(s)
      this.puffs.push({ s, v: new THREE.Vector3(), t: 1, life: PUFF_LIFE, size: 0.3 })
    }

    const ballGeo = new THREE.IcosahedronGeometry(1, 2)
    for (let i = 0; i < 6; i++) {
      const ball = new THREE.Mesh(ballGeo, new THREE.MeshBasicMaterial({ color: 0xff8a3a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
      const core = new THREE.Mesh(ballGeo, new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
      for (const m of [ball, core]) { m.visible = false; m.renderOrder = 9; scene.add(m) }
      this.booms.push({ ball, core, t: BOOM_LIFE, r: 2 })
    }
    // one permanent light for flashes and explosions (adding lights recompiles materials)
    this.light = new THREE.PointLight(0xffa860, 0, 14, 2)
    scene.add(this.light)

    const scorchTex = radial([[0, 'rgba(8,6,10,0.95)'], [0.45, 'rgba(25,18,22,0.8)'], [0.7, 'rgba(60,30,20,0.35)'], [1, 'rgba(0,0,0,0)']])
    const scorchGeo = new THREE.CircleGeometry(1, 24)
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(scorchGeo, new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }))
      mesh.rotation.x = -Math.PI / 2
      mesh.visible = false
      mesh.renderOrder = 4
      scene.add(mesh)
      this.scorches.push({ mesh, t: SCORCH_LIFE })
    }

    this.arcPos = new Float32Array(ARC_POINTS * 3)
    const ag = new THREE.BufferGeometry()
    ag.setAttribute('position', new THREE.BufferAttribute(this.arcPos, 3).setUsage(THREE.DynamicDrawUsage))
    this.arc = new THREE.Line(ag, new THREE.LineDashedMaterial({ color: 0xffd84a, transparent: true, opacity: 0.75, dashSize: 0.18, gapSize: 0.12, depthWrite: false }))
    this.arc.frustumCulled = false
    this.arc.visible = false
    this.arc.renderOrder = 12
    scene.add(this.arc)
  }

  /** Thin, short-lived tracer from the muzzle to the hit */
  tracer(from: THREE.Vector3, to: THREE.Vector3) {
    const tr = this.tracers[this.nextTracer]
    this.nextTracer = (this.nextTracer + 1) % this.tracers.length
    _d.subVectors(to, from)
    const len = Math.max(_d.length(), 0.01)
    _d.divideScalar(len)
    tr.mesh.position.copy(from)
    tr.mesh.quaternion.setFromUnitVectors(_up, _d)
    tr.mesh.scale.set(0.01, len, 0.01)
    tr.mesh.visible = true
    tr.t = 0
  }

  /** Warm muzzle flash (small in first person, where it is a hand's length from the eye) */
  muzzle(at: THREE.Vector3, size: number, light: number) {
    this.flash.position.copy(at)
    this.flash.material.rotation = Math.random() * Math.PI
    this.flash.visible = true
    this.flashSize = size
    this.flashT = 0
    if (light > this.light.intensity) {
      this.light.position.copy(at)
      this.light.intensity = light
      this.lightT = 0
    }
  }

  /** A smoke puff (rocket trail, explosion) */
  puff(at: THREE.Vector3, vel: THREE.Vector3, size: number, life = PUFF_LIFE) {
    const p = this.puffs[this.nextPuff]
    this.nextPuff = (this.nextPuff + 1) % this.puffs.length
    p.s.position.copy(at)
    p.v.copy(vel)
    p.t = 0
    p.life = life
    p.size = size
    p.s.scale.setScalar(size)
    p.s.material.opacity = 0.8
    p.s.material.rotation = Math.random() * Math.PI * 2
    p.s.visible = true
  }

  /** Fireball, flash of light, smoke and (on the floor) a scorch */
  explosion(at: THREE.Vector3, radius: number) {
    const b = this.booms[this.nextBoom]
    this.nextBoom = (this.nextBoom + 1) % this.booms.length
    b.ball.position.copy(at)
    b.core.position.copy(at)
    b.r = radius
    b.t = 0
    b.ball.visible = b.core.visible = true
    this.light.position.copy(at).y += 0.6
    this.light.intensity = 60
    this.lightT = 0
    for (let i = 0; i < 10; i++) {
      _d.set(Math.random() - 0.5, Math.random() * 0.8 + 0.2, Math.random() - 0.5).normalize()
      this.puff(_d.clone().multiplyScalar(radius * 0.25).add(at), _d.multiplyScalar(1.5 + Math.random() * 2), radius * 0.45, 1.3)
    }
    const floor = mapHooks.floorAt?.(at.x, at.y, at.z) ?? 0
    if (at.y - floor < 0.6) {
      const s = this.scorches[this.nextScorch]
      this.nextScorch = (this.nextScorch + 1) % this.scorches.length
      s.mesh.position.set(at.x, floor + 0.015, at.z)
      s.mesh.rotation.z = Math.random() * Math.PI * 2
      s.mesh.scale.setScalar(radius * 0.4)
      ;(s.mesh.material as THREE.MeshBasicMaterial).opacity = 1
      s.mesh.visible = true
      s.t = 0
    }
  }

  /** Dashed throw arc: start, velocity, gravity (hidden with show = false) */
  showArc(show: boolean, from?: THREE.Vector3, vel?: THREE.Vector3, gravity = 16) {
    this.arc.visible = show
    if (!show || !from || !vel) return
    const dt = 0.05
    const floor = mapHooks.floorAt?.(from.x, from.y, from.z) ?? 0
    let x = from.x, y = from.y - floor, z = from.z, vy = vel.y
    let n = 0
    for (; n < ARC_POINTS; n++) {
      this.arcPos[n * 3] = x
      this.arcPos[n * 3 + 1] = y + floor
      this.arcPos[n * 3 + 2] = z
      if (y <= 0.05 && n > 0) { n++; break }
      x += vel.x * dt
      z += vel.z * dt
      y += vy * dt
      vy -= gravity * dt
      if (y < 0.05) y = 0.05
    }
    const g = this.arc.geometry
    g.setDrawRange(0, n)
    g.attributes.position.needsUpdate = true
    this.arc.computeLineDistances()
  }

  update(dt: number) {
    for (const tr of this.tracers) {
      if (!tr.mesh.visible) continue
      tr.t += dt
      if (tr.t >= TRACER_LIFE) { tr.mesh.visible = false; continue }
      ;(tr.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - tr.t / TRACER_LIFE
    }
    if (this.flash.visible) {
      this.flashT += dt
      const k = this.flashT / FLASH_LIFE
      if (k >= 1) this.flash.visible = false
      else {
        const s = this.flashSize * (1 - 0.3 * k)
        this.flash.scale.set(s, s, s)
        this.flash.material.opacity = 1 - k
      }
    }
    if (this.light.intensity > 0) {
      this.lightT += dt
      this.light.intensity = Math.max(0, this.light.intensity * Math.exp(-dt * 14))
      if (this.light.intensity < 0.2) this.light.intensity = 0
    }
    for (const p of this.puffs) {
      if (!p.s.visible) continue
      p.t += dt
      if (p.t >= p.life) { p.s.visible = false; continue }
      const k = p.t / p.life
      p.v.multiplyScalar(Math.exp(-dt * 2.5))
      p.v.y += 0.6 * dt
      p.s.position.addScaledVector(p.v, dt)
      p.s.scale.setScalar(p.size * (1 + k * 1.8))
      p.s.material.opacity = 0.8 * (1 - k)
    }
    for (const b of this.booms) {
      if (!b.ball.visible) continue
      b.t += dt
      const k = b.t / BOOM_LIFE
      if (k >= 1) { b.ball.visible = b.core.visible = false; continue }
      const e = 1 - Math.pow(1 - k, 3)
      b.ball.scale.setScalar(Math.max(0.01, b.r * (0.25 + 0.55 * e)))
      b.core.scale.setScalar(Math.max(0.01, b.r * (0.15 + 0.3 * e)))
      ;(b.ball.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k)
      ;(b.core.material as THREE.MeshBasicMaterial).opacity = (1 - k) * (1 - k)
    }
    for (const s of this.scorches) {
      if (!s.mesh.visible) continue
      s.t += dt
      const left = SCORCH_LIFE - s.t
      if (left <= 0) { s.mesh.visible = false; continue }
      if (left < SCORCH_FADE) (s.mesh.material as THREE.MeshBasicMaterial).opacity = left / SCORCH_FADE
    }
  }
}
