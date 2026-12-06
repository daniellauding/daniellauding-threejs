import * as THREE from 'three'
import type { PaletteKey, SkyPreset, Surface, MapDef } from './format'

/**
 * The look of the kit: one small palette, a handful of shared materials (vertex
 * colours + flat shading + a faint canvas-made detail texture), sky presets.
 * Everything a map builds goes into one merged mesh per material, so a whole
 * map costs a few draw calls.
 */

export const PALETTE: Record<PaletteKey, string> = {
  grass: '#6f9a4c',
  concrete: '#a9a59c',
  concreteDark: '#77746e',
  sand: '#d9c08e',
  grate: '#6f777d',
  dirt: '#8f7a5a',
  wood: '#a87244',
  woodDark: '#6e4529',
  tiles: '#c9c4b8',
  asphalt: '#4b4d52',
  rock: '#8d8a84',
  snow: '#eef2f4',
  metal: '#8a949b',
  rust: '#9a5a36',
  roof: '#b0533f',
  trunk: '#6b4a32',
  leaf: '#5d9443',
  leafDark: '#3f7236',
  teamA: '#e0773d',
  teamB: '#3d8fe0',
  accent: '#f2c14e',
  water: '#2f87a6',
  glow: '#58e1ff',
  fire: '#ff8a2a',
  vehicle: '#6b7a4a',
  glass: '#26333d',
  sandbag: '#b59f72',
}

/** Which material and palette colour a floor surface uses */
export const SURFACES: Record<Surface, { mat: MatKey; color: PaletteKey }> = {
  grass: { mat: 'solid', color: 'grass' },
  concrete: { mat: 'panels', color: 'concrete' },
  sand: { mat: 'solid', color: 'sand' },
  grate: { mat: 'grate', color: 'grate' },
  dirt: { mat: 'solid', color: 'dirt' },
  wood: { mat: 'planks', color: 'wood' },
  tiles: { mat: 'panels', color: 'tiles' },
  asphalt: { mat: 'solid', color: 'asphalt' },
  rock: { mat: 'solid', color: 'rock' },
  snow: { mat: 'solid', color: 'snow' },
}

/** Shared materials. `leaf`, `glow`, `fire` and `water` are not hit by shots */
export type MatKey = 'solid' | 'panels' | 'planks' | 'grate' | 'leaf' | 'glow' | 'fire'
export const MAT_KEYS: MatKey[] = ['solid', 'panels', 'planks', 'grate', 'leaf', 'glow', 'fire']
/** Metres per texture repeat, per material (the UVs are world-projected) */
export const UV_SCALE: Record<MatKey, number> = { solid: 4, panels: 2, planks: 2, grate: 1, leaf: 4, glow: 1, fire: 1 }

export function resolveColor(c: string | undefined, pal: Record<PaletteKey, string>, fallback: PaletteKey): THREE.Color {
  if (!c) return new THREE.Color(pal[fallback])
  if (c.startsWith('#')) return new THREE.Color(c)
  return new THREE.Color(pal[c as PaletteKey] ?? pal[fallback])
}

export function mapPalette(m: MapDef): Record<PaletteKey, string> {
  return { ...PALETTE, ...(m.palette ?? {}) }
}

// ---- canvas textures (grey, multiplied over the vertex colour) ----

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number, rnd: () => number) => void) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  draw(g, size, rnd)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

const grey = (v: number) => `rgb(${v | 0},${v | 0},${v | 0})`

function noiseTex() {
  return canvasTexture(128, (g, s, rnd) => {
    g.fillStyle = grey(236)
    g.fillRect(0, 0, s, s)
    for (let i = 0; i < 900; i++) {
      const v = 206 + rnd() * 49
      g.fillStyle = grey(v)
      const r = 1 + rnd() * 3
      g.fillRect(rnd() * s, rnd() * s, r, r)
    }
  })
}

function panelsTex() {
  return canvasTexture(128, (g, s, rnd) => {
    g.fillStyle = grey(238)
    g.fillRect(0, 0, s, s)
    for (let i = 0; i < 500; i++) {
      g.fillStyle = grey(214 + rnd() * 40)
      g.fillRect(rnd() * s, rnd() * s, 2, 2)
    }
    // seams round each 2 m panel, and a lighter bevel inside them
    g.fillStyle = grey(170)
    g.fillRect(0, 0, s, 3)
    g.fillRect(0, 0, 3, s)
    g.fillStyle = grey(250)
    g.fillRect(3, 3, s - 3, 2)
    g.fillRect(3, 3, 2, s - 3)
  })
}

function planksTex() {
  return canvasTexture(128, (g, s, rnd) => {
    const n = 8
    const h = s / n
    for (let i = 0; i < n; i++) {
      g.fillStyle = grey(212 + rnd() * 40)
      g.fillRect(0, i * h, s, h)
      g.fillStyle = grey(160)
      g.fillRect(0, i * h, s, 2)
      // a butt joint somewhere along each board
      const x = rnd() * s
      g.fillRect(x, i * h, 2, h)
      for (let k = 0; k < 6; k++) {
        g.fillStyle = grey(190 + rnd() * 30)
        g.fillRect(rnd() * s, i * h + 3 + rnd() * (h - 6), 8 + rnd() * 20, 1)
      }
    }
  })
}

function grateTex() {
  return canvasTexture(64, (g, s) => {
    g.fillStyle = grey(120)
    g.fillRect(0, 0, s, s)
    g.fillStyle = grey(240)
    const n = 4
    const cell = s / n
    for (let i = 0; i < n; i++) {
      g.fillRect(i * cell, 0, 3, s)
      g.fillRect(0, i * cell, s, 3)
    }
    g.fillStyle = grey(200)
    for (let i = 0; i < n; i++) g.fillRect(i * cell + 3, 0, 1, s)
  })
}

let shared: Record<MatKey, THREE.Material> | null = null

/** One set for every map (textures are made once) */
export function materials(): Record<MatKey, THREE.Material> {
  if (shared) return shared
  const base = { vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0 }
  shared = {
    solid: new THREE.MeshStandardMaterial({ ...base, map: noiseTex() }),
    panels: new THREE.MeshStandardMaterial({ ...base, map: panelsTex(), roughness: 0.88 }),
    planks: new THREE.MeshStandardMaterial({ ...base, map: planksTex() }),
    grate: new THREE.MeshStandardMaterial({ ...base, map: grateTex(), roughness: 0.6, metalness: 0.35 }),
    leaf: new THREE.MeshStandardMaterial({ ...base, roughness: 0.85 }),
    glow: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.4 }),
    fire: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, emissive: 0xffffff, emissiveIntensity: 1.4, transparent: true, opacity: 0.85, depthWrite: false }),
  }
  // the emissive colour follows the vertex colour
  for (const k of ['glow', 'fire'] as const) {
    ;(shared[k] as THREE.MeshStandardMaterial).onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= vColor.rgb;')
    }
  }
  return shared
}

// ---- water: a small animated shader (waves in the vertices, moving bands, fog) ----

export function waterMaterial(color: string) {
  return new THREE.ShaderMaterial({
    transparent: true,
    fog: true,
    depthWrite: false,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uDeep: { value: new THREE.Color(color).multiplyScalar(0.45) } },
    ]),
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec3 p = position;
        vec4 w = modelMatrix * vec4(p, 1.0);
        w.y += sin(w.x * 0.9 + uTime * 1.6) * 0.035 + cos(w.z * 1.1 + uTime * 1.2) * 0.03;
        vWorld = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uDeep;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      void main() {
        float band = sin(vWorld.x * 1.3 + vWorld.z * 0.7 + uTime * 1.4) * sin(vWorld.z * 1.7 - uTime * 0.9);
        float glint = smoothstep(0.82, 1.0, band);
        vec3 c = mix(uDeep, uColor, 0.55 + 0.25 * band) + glint * 0.35;
        gl_FragColor = vec4(c, 0.78);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
}

// ---- skies (same shape as src/environment.ts' presets, plus ambient light) ----

export interface SkyConfig {
  fogColor: number
  fogDensity: number
  skyTopColor: [number, number, number]
  skyBottomColor: [number, number, number]
  sunColor: number
  sunIntensity: number
  sunPosition: THREE.Vector3
  ambientColor: number
  ambientIntensity: number
  hemiSky: number
  hemiGround: number
  hemiIntensity: number
}

export const SKIES: Record<Exclude<SkyPreset, 'playground'>, SkyConfig> = {
  noon: {
    fogColor: 0xb9d4e6, fogDensity: 0.006,
    skyTopColor: [0.24, 0.5, 0.86], skyBottomColor: [0.78, 0.87, 0.94],
    sunColor: 0xfff3dc, sunIntensity: 2.6, sunPosition: new THREE.Vector3(18, 30, 12),
    ambientColor: 0xc8d6e8, ambientIntensity: 0.7, hemiSky: 0xcfe6ff, hemiGround: 0x6d6450, hemiIntensity: 0.8,
  },
  dusk: {
    fogColor: 0xd99a78, fogDensity: 0.008,
    skyTopColor: [0.3, 0.25, 0.5], skyBottomColor: [0.98, 0.62, 0.4],
    sunColor: 0xffb27a, sunIntensity: 2.4, sunPosition: new THREE.Vector3(-25, 12, 10),
    ambientColor: 0x8a7aa0, ambientIntensity: 0.8, hemiSky: 0xffc59a, hemiGround: 0x4a3d5e, hemiIntensity: 0.7,
  },
  overcast: {
    fogColor: 0xa9b0b5, fogDensity: 0.012,
    skyTopColor: [0.55, 0.58, 0.62], skyBottomColor: [0.72, 0.74, 0.76],
    sunColor: 0xe8eef2, sunIntensity: 1.3, sunPosition: new THREE.Vector3(8, 30, 6),
    ambientColor: 0xc0c6cc, ambientIntensity: 1.1, hemiSky: 0xdde4ea, hemiGround: 0x5e5a52, hemiIntensity: 0.9,
  },
  night: {
    fogColor: 0x101828, fogDensity: 0.014,
    skyTopColor: [0.02, 0.03, 0.08], skyBottomColor: [0.08, 0.1, 0.18],
    sunColor: 0x9fb6ff, sunIntensity: 0.9, sunPosition: new THREE.Vector3(-10, 25, -14),
    ambientColor: 0x34406a, ambientIntensity: 0.9, hemiSky: 0x5a6aa8, hemiGround: 0x1a1a2a, hemiIntensity: 0.6,
  },
}
