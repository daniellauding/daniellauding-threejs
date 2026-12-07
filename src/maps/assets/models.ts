import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { MapDef, Piece, PaletteKey, FallbackPiece } from '../format'
import { resolveColor } from '../palette'
import { MODELS, type ModelSpec, type Recolor } from './catalog'

/**
 * Bought-in models for the map kit: loaded once per URL (GLTFLoader + meshopt), kept as
 * plain per-material geometry in the model's own space (centred on x/z, standing on y = 0).
 * A map turns every placement into an instance: one InstancedMesh per model and colour set
 * (solid parts, plus foliage on its own so shots pass through leaves), shadows on.
 */

interface Part { mat: string; geo: THREE.BufferGeometry }
export interface ModelData { parts: Part[]; size: THREE.Vector3 }

const cache = new Map<string, Promise<ModelData | null>>()
const ready = new Map<string, ModelData>()
let loader: GLTFLoader | null = null

/** How long a map waits for its models before it shows the procedural pieces instead */
const LOAD_TIMEOUT_MS = 8000

/** `?models=0` draws the procedural pieces only (QA: the fallback, and before/after comparisons) */
const disabled = typeof location !== 'undefined' && new URLSearchParams(location.search).get('models') === '0'

function load(id: string): Promise<ModelData | null> {
  const spec = MODELS[id]
  if (!spec || disabled) return Promise.resolve(null)
  let p = cache.get(spec.url)
  if (!p) {
    loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    p = loader.loadAsync(spec.url).then((gltf) => {
      gltf.scene.updateMatrixWorld(true)
      const byMat = new Map<string, THREE.BufferGeometry[]>()
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh
        if (!m.isMesh) return
        const mats = Array.isArray(m.material) ? m.material : [m.material]
        let g = m.geometry.clone()
        // quantized attributes → plain floats so geometries merge and recolour
        for (const name of Object.keys(g.attributes)) {
          const a = g.getAttribute(name) as THREE.BufferAttribute
          if (a.normalized || !(a.array instanceof Float32Array)) {
            const f = new Float32Array(a.count * a.itemSize)
            for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c)
            g.setAttribute(name, new THREE.BufferAttribute(f, a.itemSize))
          }
        }
        g.applyMatrix4(m.matrixWorld)
        if (g.index) g = g.toNonIndexed()
        for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'color') g.deleteAttribute(name)
        if (!g.getAttribute('color')) {
          const c = (mats[0] as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1)
          const col = new Float32Array(g.getAttribute('position').count * 3)
          for (let i = 0; i < col.length; i += 3) { col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b }
          g.setAttribute('color', new THREE.BufferAttribute(col, 3))
        }
        const name = mats[0]?.name ?? ''
        let list = byMat.get(name)
        if (!list) byMat.set(name, (list = []))
        list.push(g)
      })
      const parts: Part[] = []
      for (const [mat, list] of byMat) {
        const g = list.length === 1 ? list[0] : mergeGeometries(list, false)
        if (g) parts.push({ mat, geo: g })
      }
      // centre on x/z, stand on y = 0
      const box = new THREE.Box3()
      for (const p of parts) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox!) }
      const c = box.getCenter(new THREE.Vector3())
      for (const p of parts) p.geo.translate(-c.x, -box.min.y, -c.z)
      const data: ModelData = { parts, size: box.getSize(new THREE.Vector3()) }
      ready.set(id, data)
      return data
    }).catch((err) => {
      console.warn(`Map model ${id} did not load (the procedural piece stands in):`, err?.message ?? err)
      return null
    })
    cache.set(spec.url, p)
  } else {
    void p.then((d) => { if (d) ready.set(id, d) })
  }
  return p
}

/** The model ids a map uses */
export function modelsIn(def: MapDef) {
  return [...new Set(def.pieces.filter((p): p is Piece & { type: 'model' } => p.type === 'model').map((p) => p.model))]
}

/** Load what a map needs (waits at most a few seconds; what is missing falls back) */
export async function preloadModels(def: MapDef) {
  const ids = modelsIn(def)
  if (!ids.length) return
  const timeout = new Promise<void>((r) => setTimeout(r, LOAD_TIMEOUT_MS))
  await Promise.race([Promise.all(ids.map(load)), timeout])
}

/** A loaded model, or undefined (not loaded yet, unknown, or failed) */
export function getModel(id: string) {
  return ready.get(id)
}

/** For QA / tests: forget everything (the next map load downloads again) */
export function clearModelCache() {
  cache.clear()
  ready.clear()
}

// ---- placing ----

export interface ModelPlacement {
  model: string
  /** model space → world */
  matrix: THREE.Matrix4
  /** resolved 'main' colour (or null: keep the model's own) */
  main: string | null
}

/** Scale of a placement: fitted to the fallback piece, or the spec's fixed scale */
export function placementScale(spec: ModelSpec, data: ModelData, fb: FallbackPiece | undefined, extra = 1) {
  const s = spec.fit ? spec.fit(fb, data.size) : [spec.scale ?? 1, spec.scale ?? 1, spec.scale ?? 1]
  return new THREE.Vector3(s[0] * extra, s[1] * extra, s[2] * extra)
}

const _c = new THREE.Color()
const _hsl = { h: 0, s: 0, l: 0 }

function matches(r: Recolor, mat: string, hsl: { h: number; s: number; l: number }) {
  if (r.mat !== undefined && r.mat !== mat) return false
  const h = hsl.h * 360
  if (r.hue && (h < r.hue[0] || h > r.hue[1])) return false
  if (r.sat && (hsl.s < r.sat[0] || hsl.s > r.sat[1])) return false
  if (r.light && (hsl.l < r.light[0] || hsl.l > r.light[1])) return false
  return true
}

const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** One model's geometry with the map palette applied (solid and foliage apart) */
function coloured(id: string, data: ModelData, pal: Record<PaletteKey, string>, main: string | null) {
  const spec = MODELS[id]
  const rules = spec.recolor ?? []
  const solid: THREE.BufferGeometry[] = []
  const leaves: THREE.BufferGeometry[] = []
  for (const part of data.parts) {
    const g = part.geo.clone()
    const col = g.getAttribute('color') as THREE.BufferAttribute
    const n = col.count
    // which rule each vertex takes, and each rule's mean brightness (to keep the shading)
    const which = new Int16Array(n).fill(-1)
    const sum = new Float64Array(rules.length)
    const cnt = new Uint32Array(rules.length)
    for (let i = 0; i < n; i++) {
      _c.setRGB(col.getX(i), col.getY(i), col.getZ(i), THREE.LinearSRGBColorSpace)
      _c.getHSL(_hsl, THREE.SRGBColorSpace)
      const k = rules.findIndex((r) => (r.to !== 'main' || main !== null) && matches(r, part.mat, _hsl))
      if (k < 0) continue
      which[i] = k
      sum[k] += lum(col.getX(i), col.getY(i), col.getZ(i))
      cnt[k]++
    }
    const targets = rules.map((r) => {
      const t = r.to === 'main' ? resolveColor(main ?? undefined, pal, 'vehicle') : resolveColor(r.to, pal, 'concrete')
      return t.multiplyScalar(r.mul ?? 1)
    })
    for (let i = 0; i < n; i++) {
      const k = which[i]
      if (k < 0) continue
      const t = targets[k]
      let f = 1
      if (rules[k].shade !== false && cnt[k]) {
        const mean = sum[k] / cnt[k]
        f = mean > 1e-4 ? THREE.MathUtils.clamp(lum(col.getX(i), col.getY(i), col.getZ(i)) / mean, 0.55, 1.5) : 1
      }
      col.setXYZ(i, t.r * f, t.g * f, t.b * f)
    }
    ;(spec.foliage?.includes(part.mat) ? leaves : solid).push(g)
  }
  const merge = (l: THREE.BufferGeometry[]) => {
    if (!l.length) return null
    const g = l.length === 1 ? l[0] : mergeGeometries(l, false)
    if (l.length > 1) for (const x of l) x.dispose()
    g?.computeVertexNormals()
    return g
  }
  return { solid: merge(solid), leaves: merge(leaves) }
}

let material: THREE.MeshStandardMaterial | null = null
/** Flat-shaded vertex colours, like the kit (no detail texture: the models carry their own shapes) */
export function modelMaterial() {
  material ??= new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 })
  return material
}

/**
 * Placements → InstancedMeshes (one per model, colour set and solid/foliage), added to
 * `group`. Solid ones go to `hitMeshes` (shots stop on them; foliage lets them through).
 */
export function buildModelMeshes(list: ModelPlacement[], pal: Record<PaletteKey, string>, group: THREE.Group, hitMeshes: THREE.Object3D[]) {
  const groups = new Map<string, ModelPlacement[]>()
  for (const p of list) {
    const key = `${p.model}|${p.main ?? ''}`
    let l = groups.get(key)
    if (!l) groups.set(key, (l = []))
    l.push(p)
  }
  let triangles = 0
  for (const [key, places] of groups) {
    const id = places[0].model
    const data = ready.get(id)
    if (!data) continue
    const { solid, leaves } = coloured(id, data, pal, places[0].main)
    for (const [geo, isLeaf] of [[solid, false], [leaves, true]] as const) {
      if (!geo) continue
      const mesh = new THREE.InstancedMesh(geo, modelMaterial(), places.length)
      places.forEach((p, i) => mesh.setMatrixAt(i, p.matrix))
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingBox()
      mesh.computeBoundingSphere()
      mesh.name = `map-model-${key}${isLeaf ? '-leaves' : ''}`
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.matrixAutoUpdate = false
      group.add(mesh)
      if (!isLeaf) hitMeshes.push(mesh)
      triangles += (geo.getAttribute('position').count / 3) * places.length
    }
  }
  return triangles
}
