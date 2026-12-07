import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { MapDef, PickupSpot } from '../maps/format'
import { buildMap, type BuiltMap } from '../maps/build'
import { modelsIn, getModel, preloadModels } from '../maps/assets/models'
import { SKIES, PALETTE } from '../maps/palette'
import { shapeOf, type Ref } from './model'

/**
 * 3D preview with the game's own map builder (same kit, materials, sky presets
 * and tone mapping as the game), an orbit camera, simple markers for spawns,
 * pickups and horses, and boxes round the selection.
 */

export class Preview3D {
  readonly canvas: HTMLCanvasElement
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 600)
  readonly controls: OrbitControls
  private sun = new THREE.DirectionalLight(0xffffff, 2.6)
  private ambient = new THREE.AmbientLight(0xffffff, 0.7)
  private hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.8)
  private built: BuiltMap | null = null
  private markers = new THREE.Group()
  private selection = new THREE.Group()
  private lastKey = ''
  private sizeKey = ''
  visible = true
  /** Collision boxes of the last build (map space): validation reads them */
  colliders: THREE.Box3[] = []
  stats = { triangles: 0, meshes: 0, colliders: 0 }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.2
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.normalBias = 0.03
    this.scene.add(this.sun, this.sun.target, this.ambient, this.hemi, this.markers, this.selection)
    this.camera.position.set(28, 30, 34)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.maxPolarAngle = Math.PI * 0.495
    new ResizeObserver(() => this.resize()).observe(canvas)
    const clock = new THREE.Clock()
    const loop = () => {
      requestAnimationFrame(loop)
      if (!this.visible || !this.canvas.clientWidth) return
      this.controls.update()
      if (this.built?.waterMat) this.built.waterMat.uniforms.uTime.value = clock.getElapsedTime()
      this.renderer.render(this.scene, this.camera)
    }
    requestAnimationFrame(loop)
  }

  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  /** Rebuild when the map changed (cheap to call: skips identical maps) */
  update(def: MapDef) {
    const key = JSON.stringify(def)
    if (key === this.lastKey) return
    this.lastKey = key
    // CC0 model pieces: built with their kit fallback until the model is in, then rebuilt once
    const missing = modelsIn(def).filter((id) => !getModel(id))
    if (missing.length) {
      void preloadModels(def).then(() => {
        if (this.lastKey === key && missing.some((id) => getModel(id))) { this.lastKey = ''; this.update(def) }
      })
    }
    if (this.built) {
      this.scene.remove(this.built.group)
      this.built.dispose()
      this.built = null
    }
    try {
      this.built = buildMap(def, new THREE.Vector3())
    } catch (err) {
      console.warn('Editor preview: could not build the map', err)
      this.colliders = []
      return
    }
    this.scene.add(this.built.group)
    this.colliders = this.built.colliders
    this.stats = this.built.stats
    this.atmosphere(def)
    this.makeMarkers(def)
    const sk = `${def.size}`
    if (sk !== this.sizeKey) { this.sizeKey = sk; this.frame(def) }
  }

  /** Camera over the whole map */
  frame(def: MapDef) {
    const r = Math.max(def.size[0], def.size[1])
    this.controls.target.set(0, 0, 0)
    this.camera.position.set(r * 0.55, r * 0.75, r * 0.95)
    this.controls.update()
  }

  private atmosphere(def: MapDef) {
    const sk = SKIES[def.atmosphere.sky === 'playground' ? 'noon' : def.atmosphere.sky] ?? SKIES.noon
    this.scene.fog = new THREE.FogExp2(sk.fogColor, def.atmosphere.fog ?? sk.fogDensity)
    const c = document.createElement('canvas')
    c.width = 2; c.height = 256
    const g = c.getContext('2d')!
    const grad = g.createLinearGradient(0, 0, 0, 256)
    const rgb = (v: number[]) => `rgb(${v.map((x) => Math.round(x * 255)).join(',')})`
    grad.addColorStop(0, rgb(sk.skyTopColor))
    grad.addColorStop(1, rgb(sk.skyBottomColor))
    g.fillStyle = grad
    g.fillRect(0, 0, 2, 256)
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    ;(this.scene.background as THREE.Texture | null)?.dispose?.()
    this.scene.background = tex
    const sun = def.atmosphere.sun ? new THREE.Vector3(...def.atmosphere.sun).normalize().multiplyScalar(40) : sk.sunPosition.clone()
    this.sun.position.copy(sun)
    this.sun.color.set(sk.sunColor)
    this.sun.intensity = sk.sunIntensity
    this.ambient.color.set(sk.ambientColor)
    this.ambient.intensity = sk.ambientIntensity
    this.hemi.color.set(sk.hemiSky)
    this.hemi.groundColor.set(sk.hemiGround)
    this.hemi.intensity = sk.hemiIntensity
    const half = Math.max(def.size[0], def.size[1]) / 2 + 6
    const sc = this.sun.shadow.camera
    sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half
    sc.far = 200
    sc.updateProjectionMatrix()
  }

  private makeMarkers(def: MapDef) {
    for (const c of [...this.markers.children]) {
      this.markers.remove(c)
      const m = c as THREE.Mesh
      m.geometry?.dispose()
      ;(m.material as THREE.Material)?.dispose?.()
    }
    const team = { a: PALETTE.teamA, b: PALETTE.teamB, ffa: '#eeeeee' }
    for (const s of def.spawns ?? []) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.6, 4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: team[s.team] ?? '#fff', emissive: team[s.team] ?? '#fff', emissiveIntensity: 0.35 }))
      m.position.set(s.at[0], (s.y ?? 0) + 0.9, s.at[1])
      m.rotation.y = -(s.yaw * Math.PI) / 180
      this.markers.add(m)
    }
    const pk = (p: PickupSpot) => (p.kind === 'health' ? '#4fd17a' : p.kind === 'weapon' ? PALETTE.accent : '#b9c2c8')
    for (const p of def.pickups ?? []) {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.3), new THREE.MeshStandardMaterial({ color: pk(p), emissive: pk(p), emissiveIntensity: 0.5 }))
      m.position.set(p.at[0], (p.y ?? 0) + 0.6, p.at[1])
      this.markers.add(m)
    }
    for (const h of def.horses ?? []) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.4, 2), new THREE.MeshStandardMaterial({ color: '#8b5a33' }))
      m.position.set(h.at[0], 0.7, h.at[1])
      m.rotation.y = -((h.yaw ?? 0) * Math.PI) / 180
      this.markers.add(m)
    }
  }

  /** Boxes round the selected things */
  select(def: MapDef, refs: Ref[]) {
    for (const c of [...this.selection.children]) {
      this.selection.remove(c)
      c.traverse((o) => { (o as THREE.Box3Helper).geometry?.dispose(); ((o as THREE.Box3Helper).material as THREE.Material | undefined)?.dispose() })
    }
    for (const r of refs.slice(0, 200)) {
      const s = shapeOf(def, r)
      if (!s) continue
      const box = new THREE.Box3(new THREE.Vector3(-s.w / 2 + s.ox, s.y0, -s.d / 2 + s.oz), new THREE.Vector3(s.w / 2 + s.ox, Math.max(s.y1, s.y0 + 0.1), s.d / 2 + s.oz))
      const helper = new THREE.Box3Helper(box, 0x58e1ff)
      const g = new THREE.Group()
      g.add(helper)
      g.position.set(s.cx, 0, s.cz)
      g.rotation.y = -(s.ang * Math.PI) / 180
      this.selection.add(g)
    }
  }

  /** PNG of the current view (QA and screenshots) */
  snapshot() {
    this.renderer.render(this.scene, this.camera)
    return this.renderer.domElement.toDataURL('image/png')
  }
}
