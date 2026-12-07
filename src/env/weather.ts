import * as THREE from 'three'
import { scene, sky, camera, renderer, dirLight, ambientLight, hemiLight, fillLight, rimLight, ground } from '../scene'
import { captureAtmosphere, restoreAtmosphere, atmosphereLayer, type AtmosphereSnapshot } from '../environment'
import { mapHooks } from '../maps/hooks'
import { SKIES, type SkyConfig } from '../maps/palette'
import { frameHooks } from '../loop'
import { isUntouched, type EnvChoice, type ResolvedEnv } from './themes'

/**
 * Time of day and weather as a layer over whatever the map (or the playground's
 * environment) set up. It remembers that clean look (the base), computes the
 * chosen one from it and writes it into the existing lights, fog and sky dome;
 * nothing is added to the light count. Anything that changes the base (a map
 * loading or unloading, an environment switch) first takes the layer off
 * (environment.ts calls `atmosphereLayer.clear`), and the next frame puts it
 * back on over the new base.
 *
 * Extras, each only while needed:
 * - snow on surfaces facing up, wet darker ground, swaying leaves: a small patch
 *   in the map's own materials (and the playground's ground), driven by shared
 *   uniforms; it is installed the first time it is needed and is a no-op at 0;
 * - rain or snow: one Points draw call in a box round the camera, animated on
 *   the GPU (fewer drops on touch devices);
 * - stars at night: one Points on the sky dome;
 * - lightning in a storm: a moment's boost of the ambient and sky light;
 * - frozen water in winter: the map's water shader turns to still ice.
 */

type Time = Exclude<ResolvedEnv['time'], null>
type Look = {
  fog: THREE.Color
  density: number
  sky: Float32Array
  sun: THREE.Color
  sunI: number
  amb: THREE.Color
  ambI: number
  hemiSky: THREE.Color
  hemiGround: THREE.Color
  hemiI: number
  fillI: number
  rimI: number
}

interface Base {
  atmo: AtmosphereSnapshot
  fillI: number
  rimI: number
  skyTint: THREE.Color
}

const COARSE = matchMedia('(pointer: coarse)').matches
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)')
/** One day and night in Cycle mode (s) */
const CYCLE_S = 12 * 60

/** The time-of-day presets: the maps' own skies, so a map's 'night' and Night look alike */
const TIME_SKY: Record<Exclude<Time, 'cycle'>, SkyConfig> = { day: SKIES.noon, dusk: SKIES.dusk, night: SKIES.night }
/** The playground's two extra fill lights, scaled per time */
const TIME_FILL: Record<Exclude<Time, 'cycle'>, number> = { day: 1, dusk: 0.8, night: 0.35 }

/** What each weather does to the light it falls in */
const WEATHER = {
  clear: { desat: 0, dark: 1, density: 1, minDensity: 0, sun: 1, amb: 1, toward: null as number | null, towardK: 0, snow: 0, wet: 0, wind: 0 },
  rain: { desat: 0.7, dark: 0.72, density: 2.2, minDensity: 0.014, sun: 0.4, amb: 0.9, toward: null, towardK: 0, snow: 0, wet: 0.85, wind: 0.3 },
  storm: { desat: 0.85, dark: 0.45, density: 3, minDensity: 0.022, sun: 0.18, amb: 0.75, toward: null, towardK: 0, snow: 0, wet: 1, wind: 1 },
  winter: { desat: 0.25, dark: 1, density: 1.2, minDensity: 0, sun: 0.95, amb: 1.05, toward: 0xe6eef5, towardK: 0.2, snow: 1, wet: 0, wind: 0 },
  snow: { desat: 0.75, dark: 1, density: 2.4, minDensity: 0.016, sun: 0.5, amb: 1.05, toward: 0xdfe6ee, towardK: 0.5, snow: 1, wet: 0, wind: 0.15 },
} as const

// ---------------------------------------------------------------- state

let choice: EnvChoice = { time: 'auto', weather: 'auto' }
let resolved: ResolvedEnv = { time: null, weather: 'clear' }
let base: Base | null = null
let applied = false
let look: Look | null = null
let cycleT = 0.1 * CYCLE_S
let cycleTick = 0
let flash = 0
let nextFlash = 4
let flashAgain = -1

/** For QA and the HUD */
export const weatherState = {
  get choice() { return choice },
  get resolved() { return resolved },
  get applied() { return applied },
  particles: 0,
  flashes: 0,
  patched: 0,
}

// ---------------------------------------------------------------- colour helpers

const _c = new THREE.Color()
const _g = new THREE.Color()
const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b

/** The weather's change to one colour (fog, a sky vertex, a light) */
function weatherColor(c: THREE.Color, w: typeof WEATHER[keyof typeof WEATHER], bright: number) {
  const l = lum(c)
  c.lerp(_g.setRGB(l, l, l), w.desat).multiplyScalar(w.dark)
  if (w.toward !== null) c.lerp(_c.setHex(w.toward), w.towardK * bright)
  return c
}

/** The same sky gradient as environment.ts' applySky, into an array */
function skyGradient(top: readonly number[], bottom: readonly number[], out: Float32Array) {
  const pos = sky.geometry.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) / 400 + 1) * 0.5
    out[i * 3] = THREE.MathUtils.lerp(bottom[0], top[0], t * t)
    out[i * 3 + 1] = THREE.MathUtils.lerp(bottom[1], top[1], t)
    out[i * 3 + 2] = THREE.MathUtils.lerp(bottom[2], top[2], Math.sqrt(t))
  }
  return out
}

/** A time preset as a Look (sun position stays the base's: shadows keep their fit) */
function timeLook(t: Exclude<Time, 'cycle'>, b: Base): Look {
  const s = TIME_SKY[t]
  return {
    fog: new THREE.Color(s.fogColor),
    // the base's density where it is tuned for a large map; the preset's own otherwise
    density: Math.min(s.fogDensity, (b.atmo.fog as THREE.FogExp2 | null)?.density ?? s.fogDensity) * (t === 'night' ? 1.3 : 1),
    sky: skyGradient(s.skyTopColor, s.skyBottomColor, new Float32Array(b.atmo.sky.length)),
    sun: new THREE.Color(s.sunColor), sunI: s.sunIntensity,
    amb: new THREE.Color(s.ambientColor), ambI: s.ambientIntensity,
    hemiSky: new THREE.Color(s.hemiSky), hemiGround: new THREE.Color(s.hemiGround), hemiI: s.hemiIntensity,
    fillI: b.fillI * TIME_FILL[t], rimI: b.rimI * TIME_FILL[t],
  }
}

function baseLook(b: Base): Look {
  const f = b.atmo.fog as THREE.FogExp2 | null
  return {
    fog: f ? f.color.clone() : new THREE.Color(0x888888), density: f?.density ?? 0.01,
    sky: b.atmo.sky.slice(),
    sun: b.atmo.sun.color.clone(), sunI: b.atmo.sun.intensity,
    amb: b.atmo.ambient.color.clone(), ambI: b.atmo.ambient.intensity,
    hemiSky: b.atmo.hemi.sky.clone(), hemiGround: b.atmo.hemi.ground.clone(), hemiI: b.atmo.hemi.intensity,
    fillI: b.fillI, rimI: b.rimI,
  }
}

function mix(a: Look, b: Look, k: number): Look {
  const l = (x: number, y: number) => x + (y - x) * k
  const sky = new Float32Array(a.sky.length)
  for (let i = 0; i < sky.length; i++) sky[i] = l(a.sky[i], b.sky[i])
  return {
    fog: a.fog.clone().lerp(b.fog, k), density: l(a.density, b.density), sky,
    sun: a.sun.clone().lerp(b.sun, k), sunI: l(a.sunI, b.sunI),
    amb: a.amb.clone().lerp(b.amb, k), ambI: l(a.ambI, b.ambI),
    hemiSky: a.hemiSky.clone().lerp(b.hemiSky, k), hemiGround: a.hemiGround.clone().lerp(b.hemiGround, k), hemiI: l(a.hemiI, b.hemiI),
    fillI: l(a.fillI, b.fillI), rimI: l(a.rimI, b.rimI),
  }
}

/** Cycle: day → dusk → night → dawn over CYCLE_S; `p` 0…1 */
const CYCLE_KEYS: Array<[number, Exclude<Time, 'cycle'>]> = [[0, 'day'], [0.3, 'day'], [0.4, 'dusk'], [0.5, 'night'], [0.8, 'night'], [0.9, 'dusk'], [1, 'day']]
function cycleLook(p: number, b: Base): Look {
  for (let i = 1; i < CYCLE_KEYS.length; i++) {
    const [p1, t1] = CYCLE_KEYS[i]
    if (p > p1) continue
    const [p0, t0] = CYCLE_KEYS[i - 1]
    const a = timeLook(t0, b)
    return t0 === t1 ? a : mix(a, timeLook(t1, b), (p - p0) / (p1 - p0))
  }
  return timeLook('day', b)
}

/** How night-like the current time is (0 day … 1 night): stars, snow brightness */
function nightness(): number {
  const t = resolved.time
  if (t === 'night') return 1
  if (t === 'dusk') return 0.35
  if (t === 'cycle') {
    const p = cycleT / CYCLE_S
    return p < 0.4 || p > 0.9 ? 0 : p < 0.5 ? (p - 0.4) / 0.1 : p < 0.8 ? 1 : 1 - (p - 0.8) / 0.1
  }
  if (t === null && base) return lum((base.atmo.fog as THREE.FogExp2 | null)?.color ?? _c.setRGB(1, 1, 1)) < 0.12 ? 1 : 0
  return 0
}

function computeLook(b: Base): Look {
  const t = resolved.time
  const L = t === null ? baseLook(b) : t === 'cycle' ? cycleLook(cycleT / CYCLE_S, b) : timeLook(t, b)
  const w = WEATHER[resolved.weather]
  if (w === WEATHER.clear) return L
  const bright = 1 - nightness() * 0.8
  weatherColor(L.fog, w, bright)
  for (let i = 0; i < L.sky.length; i += 3) {
    _c.setRGB(L.sky[i], L.sky[i + 1], L.sky[i + 2])
    weatherColor(_c, w, bright)
    L.sky[i] = _c.r; L.sky[i + 1] = _c.g; L.sky[i + 2] = _c.b
  }
  L.density = Math.max(L.density * w.density, w.minDensity)
  const l = lum(L.sun)
  L.sun.lerp(_g.setRGB(l, l, l), w.desat * 0.6)
  L.sunI *= w.sun
  L.ambI *= w.amb
  L.hemiI *= w.amb
  L.hemiSky.lerp(_g.setRGB(lum(L.hemiSky), lum(L.hemiSky), lum(L.hemiSky)), w.desat)
  // snow on the ground lights things from below
  if (w.snow) L.hemiGround.lerp(_c.setHex(0xdde6ee), 0.45 * bright)
  L.fillI *= w.amb
  // the playground's low pink rim light would streak across wet, glossy ground
  L.rimI *= w.amb * (1 - 0.75 * w.wet)
  return L
}

function writeLook(L: Look) {
  if (scene.fog instanceof THREE.FogExp2) { scene.fog.color.copy(L.fog); scene.fog.density = L.density }
  else scene.fog = new THREE.FogExp2(L.fog.getHex(), L.density)
  if (scene.background instanceof THREE.Color) scene.background = L.fog.clone()
  const col = sky.geometry.attributes.color
  ;(col.array as Float32Array).set(L.sky)
  col.needsUpdate = true
  dirLight.color.copy(L.sun)
  dirLight.intensity = L.sunI
  ambientLight.color.copy(L.amb)
  ambientLight.intensity = L.ambI
  hemiLight.color.copy(L.hemiSky)
  hemiLight.groundColor.copy(L.hemiGround)
  hemiLight.intensity = L.hemiI
  fillLight.intensity = L.fillI
  rimLight.intensity = L.rimI
}

// ---------------------------------------------------------------- surface patch (snow, wet, wind)

const U = {
  uSnow: { value: 0 },
  uWet: { value: 0 },
  uWind: { value: 0 },
  uWTime: { value: 0 },
}

const SURFACE_FRAG = /* glsl */ `
#include <normal_fragment_maps>
{
  float wUp = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  float cover = uSnow * smoothstep(0.25, 0.65, wUp);
  vec3 snowCol = vec3(0.90, 0.93, 0.97) * (0.92 + 0.08 * dot(diffuseColor.rgb, vec3(0.333)));
  diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, max(cover, uSnow * 0.15));
  diffuseColor.rgb *= 1.0 - 0.32 * uWet * (1.0 - cover);
  #ifdef STANDARD
  roughnessFactor = mix(roughnessFactor, 0.8, cover);
  roughnessFactor *= 1.0 - 0.5 * uWet * smoothstep(0.3, 0.8, wUp);
  #endif
}`

function patchSurface(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.uniforms.uSnow = U.uSnow
  shader.uniforms.uWet = U.uWet
  shader.fragmentShader = 'uniform float uSnow;\nuniform float uWet;\n' + shader.fragmentShader.replace('#include <normal_fragment_maps>', SURFACE_FRAG)
}

/** Leaves: the surface patch, and they sway in the wind (the shadow keeps still) */
function patchLeaf(shader: THREE.WebGLProgramParametersWithUniforms) {
  patchSurface(shader)
  shader.uniforms.uWind = U.uWind
  shader.uniforms.uWTime = U.uWTime
  shader.vertexShader = 'uniform float uWind;\nuniform float uWTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
  float sway = sin(uWTime * 1.9 + position.x * 0.37 + position.z * 0.21) + 0.5 * sin(uWTime * 3.3 + position.z * 0.53);
  transformed.xz += vec2(sway, sway * 0.6) * uWind * 0.12;`)
}

const patched = new WeakSet<THREE.Material>()
const untouchedHook = THREE.Material.prototype.onBeforeCompile

function patch(mat: THREE.Material, leaf: boolean) {
  if (patched.has(mat)) return
  // materials with a patch of their own (the kit's glow and fire) and see-through ones are left alone
  if (mat.onBeforeCompile !== untouchedHook || mat.transparent) return
  if (!(mat as THREE.MeshStandardMaterial).isMeshStandardMaterial && !(mat as THREE.MeshLambertMaterial).isMeshLambertMaterial) return
  mat.onBeforeCompile = leaf ? patchLeaf : patchSurface
  mat.needsUpdate = true
  patched.add(mat)
  weatherState.patched++
}

/** The loaded map's materials and the playground's ground */
function patchWorld() {
  patch(ground.material as THREE.Material, false)
  const m = mapHooks.active
  if (!m) return
  m.group.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) patch(mat, /leaf/.test(mesh.name))
  })
}

// ---------------------------------------------------------------- water: ice in winter

const iceKept = new WeakMap<THREE.ShaderMaterial, { color: THREE.Color; deep: THREE.Color; t: number }>()
let iceMat: THREE.ShaderMaterial | null = null

function setIce(on: boolean) {
  const mat = mapHooks.active?.waterMat ?? null
  if (iceMat && (iceMat !== mat || !on)) {
    const k = iceKept.get(iceMat)
    if (k) { iceMat.uniforms.uColor.value.copy(k.color); iceMat.uniforms.uDeep.value.copy(k.deep) }
    iceMat = null
  }
  if (!on || !mat || iceMat === mat) return
  if (!iceKept.has(mat)) iceKept.set(mat, { color: mat.uniforms.uColor.value.clone(), deep: mat.uniforms.uDeep.value.clone(), t: mat.uniforms.uTime.value })
  mat.uniforms.uColor.value.set(0xd6e8f1)
  mat.uniforms.uDeep.value.set(0x9cbccc)
  iceKept.get(mat)!.t = mat.uniforms.uTime.value
  iceMat = mat
}

// ---------------------------------------------------------------- far mountains: into the fog when it closes in

/** A large map's mountains are drawn outside the fog; in rain, storm and snowfall the fog swallows them */
let hazed: THREE.MeshLambertMaterial[] = []
function setHaze(on: boolean) {
  for (const m of hazed) { m.fog = false; m.needsUpdate = true }
  hazed = []
  if (!on) return
  mapHooks.active?.group.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || mesh.name !== 'map-mountains') return
    const mat = mesh.material as THREE.MeshLambertMaterial
    if (mat.fog) return
    mat.fog = true
    mat.needsUpdate = true
    hazed.push(mat)
  })
}

// ---------------------------------------------------------------- particles: rain and snow round the camera

type FallKind = 'rain' | 'storm' | 'snow'
const FALL: Record<FallKind, { count: number; box: [number, number, number]; speed: number; size: number; color: number; opacity: number; drift: [number, number]; snow: number }> = {
  rain: { count: 6000, box: [36, 22, 36], speed: 15, size: 0.75, color: 0xb8c6d4, opacity: 0.5, drift: [0.6, 0.3], snow: 0 },
  storm: { count: 9000, box: [36, 22, 36], speed: 21, size: 0.95, color: 0xa8b6c4, opacity: 0.55, drift: [4.5, 1.5], snow: 0 },
  snow: { count: 4000, box: [30, 18, 30], speed: 1.3, size: 0.09, color: 0xffffff, opacity: 0.9, drift: [0.5, 0.2], snow: 1 },
}

const fallMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uBox: { value: new THREE.Vector3(36, 22, 36) },
    uSpeed: { value: 15 },
    uDrift: { value: new THREE.Vector2() },
    uSize: { value: 0.7 },
    uPx: { value: 600 },
    uColor: { value: new THREE.Color() },
    uOpacity: { value: 0.5 },
    uSnow: { value: 0 },
  },
  vertexShader: /* glsl */ `
    attribute float aRand;
    uniform float uTime, uSpeed, uSize, uPx, uSnow;
    uniform vec3 uCam, uBox;
    uniform vec2 uDrift;
    varying float vAlpha;
    varying float vSize;
    void main() {
      vec3 p = position;
      float t = uTime * (0.8 + 0.4 * aRand);
      p.y -= t * uSpeed;
      p.xz += uDrift * uTime + uSnow * vec2(sin(uTime * 0.9 + aRand * 40.0), cos(uTime * 0.7 + aRand * 25.0)) * 0.6;
      // world-fixed drops, wrapped into a box that follows the camera
      vec3 rel = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5;
      vec4 mv = viewMatrix * vec4(uCam + rel, 1.0);
      gl_Position = projectionMatrix * mv;
      float d = -mv.z;
      vSize = clamp(uSize * uPx / max(d, 0.1), 1.0, 64.0);
      gl_PointSize = vSize;
      // fade at the edge of the box and right in front of the lens
      vAlpha = (1.0 - smoothstep(uBox.x * 0.32, uBox.x * 0.5, length(rel.xz))) * smoothstep(0.6, 2.0, d);
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uColor;
    uniform float uOpacity, uSnow;
    varying float vAlpha;
    varying float vSize;
    void main() {
      vec2 c = gl_PointCoord - 0.5;
      float a;
      if (uSnow > 0.5) a = 1.0 - smoothstep(0.15, 0.5, length(c));
      else {
        // a streak about 1.5 px wide, whatever the point's size
        float w = 0.75 / vSize;
        a = (1.0 - smoothstep(w, w * 2.5, abs(c.x + c.y * 0.08))) * (1.0 - smoothstep(0.3, 0.5, abs(c.y)));
      }
      a *= vAlpha * uOpacity;
      if (a < 0.01) discard;
      gl_FragColor = vec4(uColor, a);
    }`,
})
let fall: THREE.Points | null = null
let fallKind: FallKind | null = null

function setFall(kind: FallKind | null) {
  if (kind === fallKind) return
  fallKind = kind
  if (fall) { fall.removeFromParent(); fall.geometry.dispose(); fall = null }
  weatherState.particles = 0
  if (!kind) return
  const f = FALL[kind]
  const n = Math.round(f.count * (COARSE ? 0.35 : 1))
  const pos = new Float32Array(n * 3)
  const rnd = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    pos[i * 3] = Math.random() * f.box[0]
    pos[i * 3 + 1] = Math.random() * f.box[1]
    pos[i * 3 + 2] = Math.random() * f.box[2]
    rnd[i] = Math.random()
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1))
  const u = fallMat.uniforms
  u.uBox.value.set(...f.box)
  u.uSpeed.value = f.speed
  u.uSize.value = f.size
  u.uColor.value.set(f.color)
  u.uOpacity.value = f.opacity
  u.uDrift.value.set(...f.drift)
  u.uSnow.value = f.snow
  fall = new THREE.Points(geo, fallMat)
  fall.name = 'weather-fall'
  // it always surrounds the camera: its own bounds would be wrong
  fall.frustumCulled = false
  fall.renderOrder = 3
  scene.add(fall)
  weatherState.particles = n
}

// ---------------------------------------------------------------- stars

let stars: THREE.Points | null = null
function setStars(alpha: number) {
  if (alpha <= 0.01) { if (stars) stars.visible = false; return }
  if (!stars) {
    const n = 700
    const pos = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      // the upper half of the dome, a little inside it
      const y = 0.08 + Math.random() * 0.92, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - y * y)
      pos.set([Math.cos(a) * r * 380, y * 380, Math.sin(a) * r * 380], i * 3)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    stars = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xdfe8ff, size: COARSE ? 1.5 : 1.8, sizeAttenuation: false, transparent: true, fog: false, depthWrite: false }))
    stars.name = 'weather-stars'
    stars.frustumCulled = false
    sky.add(stars)
  }
  stars.visible = true
  ;(stars.material as THREE.PointsMaterial).opacity = alpha
}

// ---------------------------------------------------------------- night vignette (CSS, costs nothing on the GPU)

let vignette: HTMLDivElement | null = null
function setVignette(k: number) {
  if (k <= 0.01) { if (vignette) vignette.style.opacity = '0'; return }
  if (!vignette) {
    vignette = document.createElement('div')
    vignette.id = 'weather-vignette'
    vignette.setAttribute('aria-hidden', 'true')
    vignette.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1;background:radial-gradient(ellipse at center, transparent 45%, rgba(2,4,12,0.85) 100%);transition:opacity .6s'
    document.body.appendChild(vignette)
  }
  vignette.style.opacity = String(k)
}

// ---------------------------------------------------------------- applying

/** True while this module itself captures or restores (environment.ts' hook must not echo it back) */
let quiet = false

function clear() {
  if (!applied || !base) return
  applied = false
  quiet = true
  restoreAtmosphere(base.atmo)
  quiet = false
  fillLight.intensity = base.fillI
  rimLight.intensity = base.rimI
  ;(sky.material as THREE.MeshBasicMaterial).color.copy(base.skyTint)
  look = null
  flash = 0
}

function apply() {
  clear()
  quiet = true
  const atmo = captureAtmosphere()
  quiet = false
  // the snapshot keeps the fog object itself: write into a copy so the base stays clean
  if (scene.fog) scene.fog = scene.fog.clone()
  base = { atmo, fillI: fillLight.intensity, rimI: rimLight.intensity, skyTint: (sky.material as THREE.MeshBasicMaterial).color.clone() }
  const w = WEATHER[resolved.weather]
  U.uSnow.value = w.snow
  U.uWet.value = w.wet
  U.uWind.value = w.wind
  if (w.snow || w.wet || w.wind) patchWorld()
  setIce(w.snow > 0)
  setHaze(w.minDensity > 0)
  setFall(resolved.weather === 'rain' || resolved.weather === 'storm' || resolved.weather === 'snow' ? resolved.weather : null)
  if (isUntouched(resolved)) { setStars(0); setVignette(0); return }
  look = computeLook(base)
  writeLook(look)
  applied = true
  decorate()
}

/** Stars and the vignette follow how dark it is */
function decorate() {
  const n = nightness()
  const overcast = resolved.weather === 'clear' || resolved.weather === 'winter' ? 1 : 0.15
  setStars(n * overcast)
  setVignette(n * 0.5 + (resolved.weather === 'storm' ? 0.3 : 0))
}

/** The choice and the map's env in, the look out (applied on the next frame) */
export function setEnv(c: EnvChoice, r: ResolvedEnv) {
  choice = c
  resolved = r
  clear()
  dirty = true
}

let dirty = true
const _cam = new THREE.Vector3()

function frame(dt: number) {
  // the base changed under us (map, environment) or the choice did: put the layer back on
  if (dirty || (!applied && !isUntouched(resolved))) {
    dirty = false
    apply()
  }
  if (fall) {
    const u = fallMat.uniforms
    u.uTime.value += dt
    camera.getWorldPosition(_cam)
    u.uCam.value.copy(_cam)
    u.uPx.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
  }
  if (U.uWind.value > 0) U.uWTime.value += dt
  if (iceMat) {
    if (iceMat !== mapHooks.active?.waterMat) setIce(true)
    // still ice: the waves stop where they were
    else iceMat.uniforms.uTime.value = iceKept.get(iceMat)!.t
  }
  if (!applied || !look || !base) return
  if (resolved.time === 'cycle') {
    cycleT = (cycleT + dt) % CYCLE_S
    if ((cycleTick += dt) > 0.5) {
      cycleTick = 0
      look = computeLook(base)
      writeLook(look)
      decorate()
    }
  }
  if (resolved.weather === 'storm') lightning(dt)
}

/** A flash now and then: ambient, hemisphere and sky light up for a moment (no new lights) */
function lightning(dt: number) {
  const L = look!
  nextFlash -= dt
  if (nextFlash <= 0) {
    nextFlash = 5 + Math.random() * 9
    flash = 1
    weatherState.flashes++
    // a second, weaker flicker right after (not with reduced motion)
    flashAgain = REDUCED_MOTION.matches ? -1 : 0.12
  }
  if (flashAgain > 0 && (flashAgain -= dt) <= 0) flash = Math.max(flash, 0.7)
  if (flash <= 0) return
  flash = Math.max(0, flash - dt * 6)
  const k = flash * (REDUCED_MOTION.matches ? 0.35 : 1)
  ambientLight.intensity = L.ambI + k * 2.2
  hemiLight.intensity = L.hemiI + k * 1.8
  ;(sky.material as THREE.MeshBasicMaterial).color.setScalar(1 + k * 2.5)
  if (flash === 0) (sky.material as THREE.MeshBasicMaterial).color.copy(base!.skyTint)
}

/** For QA: a flash on demand */
export function strike() {
  nextFlash = 0
}

let started = false
export function startWeather() {
  if (started) return
  started = true
  atmosphereLayer.clear = () => {
    if (quiet) return
    clear()
    dirty = true
  }
  frameHooks.push(frame)
}
