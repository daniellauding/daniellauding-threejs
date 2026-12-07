import type { FallbackPiece, Piece, PaletteKey, XZ, Dir } from '../format'

/**
 * The bought-in models (all CC0, see public/models/kit/LICENSES.md) and how each sits in
 * the kit: its scale (fixed, or fitted to the procedural piece it stands in for), which
 * way it faces, which parts are foliage (shots pass, like the kit's leaves) and how its
 * colours map onto the map palette, so bought and procedural pieces read as one set.
 *
 * Model files are made by src/maps/assets/convert.mjs: texture-less, colours baked into
 * the vertices, material names kept (the recolour rules below match on them).
 */

/** Colour rule: which vertices (by material name, or by hue/saturation/lightness) become what */
export interface Recolor {
  /** material name in the GLB */
  mat?: string
  /** hue range in degrees, saturation and lightness ranges (0–1), on the baked sRGB colour */
  hue?: [number, number]
  sat?: [number, number]
  light?: [number, number]
  /** palette key or '#rrggbb'; 'main' = the piece's `color` (or the model's main colour) */
  to: PaletteKey | `#${string}` | 'main'
  /** brightness multiplier on the target */
  mul?: number
  /** keep the source's light/dark variation (Kenney's gradient swatches); default true */
  shade?: boolean
}

export interface ModelSpec {
  url: string
  /** degrees (clockwise from above) that turn the model's front to the kit's front (-z, north) */
  yaw?: number
  /** fixed scale (uniform) when `fit` is not given */
  scale?: number
  /** scale fitted to the procedural piece it replaces (size = the model's own bounds, metres) */
  fit?: (fb: FallbackPiece | undefined, size: { x: number; y: number; z: number }) => [number, number, number]
  /** sink into the ground by this fraction of the height (rocks) */
  sink?: number
  /** turn the model (not its collision) by an angle seeded from its position: trees and bushes don't all face one way */
  spin?: boolean
  /** material names that are foliage: not hit by shots, no collision */
  foliage?: string[]
  recolor?: Recolor[]
  /** default for 'main' when the piece has no colour (may depend on the fallback) */
  main?: (fb: FallbackPiece | undefined) => PaletteKey | `#${string}` | null
}

// the map data (and so this file) is also read by the arena server and node scripts, where
// there is no Vite `import.meta.env`: fall back to '/' there (they never load the files)
const BASE = `${(import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/'}models/kit/`
const u = (n: number): [number, number, number] => [n, n, n]
const param = <T>(fb: FallbackPiece | undefined, k: string, d: T): T => ((fb as Record<string, unknown> | undefined)?.[k] as T | undefined) ?? d

const LEAVES: Recolor[] = [
  { mat: 'Orange', to: 'leafDark' },
  { mat: 'LightOrange', to: 'leaf' },
  { mat: 'Green', to: 'leafDark' },
  { mat: 'Snow', to: 'leaf' },
  { mat: 'Wood', to: 'trunk' },
]

/** Kenney's cars are bluish grey underneath: neutral greys sit better in the warm skies */
const CAR_GREYS: Recolor[] = [{ hue: [200, 280], sat: [0, 0.3], light: [0, 0.6], to: '#57565a' }]

export const MODELS: Record<string, ModelSpec> = {
  // ---- Kenney Car Kit ----
  suv: {
    url: `${BASE}suv.glb`, yaw: 180, scale: 1.4,
    recolor: [{ hue: [120, 180], sat: [0.25, 1], to: 'main' }, ...CAR_GREYS],
    main: () => 'vehicle',
  },
  delivery: {
    url: `${BASE}delivery.glb`, yaw: 180, scale: 1.8,
    recolor: [
      // green box → canvas, the pale cab → the vehicle colour, greys neutral
      { hue: [120, 180], sat: [0.25, 1], to: 'sandbag', mul: 0.78 },
      { hue: [210, 250], sat: [0.08, 0.7], light: [0.6, 0.97], to: 'main' },
      ...CAR_GREYS,
    ],
    main: () => 'vehicle',
  },
  // ---- Quaternius Ultimate Nature Pack ----
  pine: {
    url: `${BASE}pine.glb`, spin: true, foliage: ['Orange', 'LightOrange'], recolor: LEAVES,
    fit: (fb, s) => u(param(fb, 'height', 6) / s.y),
  },
  'pine-b': {
    url: `${BASE}pine-b.glb`, spin: true, foliage: ['Green', 'Snow'], recolor: LEAVES,
    fit: (fb, s) => u(param(fb, 'height', 6) / s.y),
  },
  'tree-round': {
    url: `${BASE}tree-round.glb`, spin: true, foliage: ['Orange', 'LightOrange'], recolor: LEAVES,
    fit: (fb, s) => u(param(fb, 'height', 5) / s.y),
  },
  'tree-dead': {
    url: `${BASE}tree-dead.glb`, spin: true, recolor: [{ mat: 'White', to: 'trunk', mul: 1.25 }, { mat: 'Black', to: 'trunk', mul: 0.6 }],
    fit: (fb, s) => u(param(fb, 'height', 5) / s.y),
  },
  'rock-moss': {
    url: `${BASE}rock-moss.glb`, sink: 0.12, recolor: [{ mat: 'Rock', to: 'rock' }, { mat: 'Green', to: 'leafDark', mul: 0.95 }],
    fit: (fb, s) => u((param(fb, 'size', 1.6) * 1.05) / Math.max(s.x, s.z)),
  },
  'rock-b': {
    url: `${BASE}rock-b.glb`, sink: 0.18, recolor: [{ mat: 'Rock.001', to: 'rock' }, { mat: 'Snow.001', to: 'rock', mul: 1.22 }],
    fit: (fb, s) => u((param(fb, 'size', 1.6) * 1.05) / Math.max(s.x, s.z)),
  },
  bush: {
    url: `${BASE}bush.glb`, spin: true, foliage: ['Green'], recolor: [{ mat: 'Green', to: 'leafDark' }],
    fit: (fb, s) => u((param(fb, 'size', 1.2) * 1.1) / Math.max(s.x, s.z)),
  },
  'bush-berries': {
    url: `${BASE}bush-berries.glb`, spin: true, foliage: ['Green', 'Berry'], recolor: [{ mat: 'Green', to: 'leafDark' }],
    fit: (fb, s) => u((param(fb, 'size', 1.2) * 1.1) / Math.max(s.x, s.z)),
  },
  log: {
    url: `${BASE}log.glb`, recolor: [{ mat: 'Wood', to: 'trunk' }, { mat: 'LightWood', to: 'wood' }],
    // a block lying along x; a block longer in z is turned by the piece (see logPiece)
    fit: (fb, s) => {
      const [w, h, d] = param<[number, number, number]>(fb, 'size', [1.6, 0.35, 0.4])
      return [w / s.x, (h * 1.15) / s.y, (d * 1.15) / s.z]
    },
  },
  // ---- Quaternius Toon Shooter Game Kit ----
  barrel: {
    url: `${BASE}barrel.glb`, scale: 0.98,
    recolor: [{ mat: 'Red', to: 'main', shade: false }, { mat: 'White', to: 'main', mul: 1.2, shade: false }, { mat: 'Grey', to: 'metal', mul: 0.8 }],
    // the red one with the label is the explosive look; a plain barrel is rust
    main: (fb) => (param(fb, 'explosive', false) ? null : 'rust'),
  },
  sandbags: {
    url: `${BASE}sandbags.glb`, recolor: [{ mat: 'Sack', to: 'sandbag' }],
    fit: (fb, s) => [param(fb, 'len', 3) / s.x, 0.92 / s.y, 0.66 / s.z],
  },
  'sandbags-short': {
    url: `${BASE}sandbags-short.glb`, recolor: [{ mat: 'Sack', to: 'sandbag' }],
    fit: (fb, s) => [param(fb, 'len', 2) / s.x, 0.92 / s.y, 0.66 / s.z],
  },
}

/**
 * Map-data helper: the kit piece `p` drawn with model `model` (its collision stays the
 * piece's, and the piece is what shows if the model does not load).
 */
export function withModel(model: string, p: Piece): Piece {
  const { at, y, rot, id, color } = p
  const dir = 'dir' in p ? (p.dir as Dir | undefined) : undefined
  const fallback = { ...p } as Record<string, unknown>
  for (const k of ['at', 'y', 'rot', 'id', 'dir']) delete fallback[k]
  const out: Piece = { type: 'model', model, at: at as XZ, fallback: fallback as FallbackPiece }
  if (y !== undefined) out.y = y
  if (rot !== undefined) out.rot = rot
  if (dir !== undefined) out.dir = dir
  if (id !== undefined) out.id = id
  if (color !== undefined) out.color = color
  return out
}

/** Logs: a block lying along z is a log turned 90° (the model lies along x) */
export function logPiece(p: Piece & { type: 'block' }): Piece {
  const [w, h, d] = p.size
  if (d <= w) return withModel('log', p)
  return withModel('log', { ...p, size: [d, h, w], rot: (p.rot ?? 0) + 90 })
}
