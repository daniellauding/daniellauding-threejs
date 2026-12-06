// Converts the downloaded CC0 source models into the small, texture-less GLBs the map kit
// loads (public/models/kit/*.glb). Not part of the game bundle; run by hand after a download.
//
//   1. Download the sources listed in public/models/kit/LICENSES.md into one folder (SRC),
//      named as in SOURCES below (Kenney's Car Kit GLBs keep their Textures/colormap.png beside them).
//   2. npm i --no-save @gltf-transform/core@4 @gltf-transform/functions@4 @gltf-transform/extensions@4 meshoptimizer pngjs
//   3. SRC=/path/to/sources node src/maps/assets/convert.mjs
//
// What it does per model: bakes the base colour (texture texel under each vertex × factor) into
// COLOR_0, drops textures, UVs, tangents and normals (the kit is flat-shaded), flattens the node tree, joins primitives per material
// (the material NAME stays: the runtime recolours by it), optionally simplifies, then dedup,
// quantize and meshopt compression. Draco is not used (the game already ships the meshopt decoder).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO, PropertyType } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions'
import { dedup, flatten, join, prune, quantize, simplify, weld } from '@gltf-transform/functions'
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import { PNG } from 'pngjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.resolve(here, '../../../public/models/kit')
const SRC = process.env.SRC
if (!SRC) throw new Error('set SRC to the folder with the downloaded sources')

/** id → source file (relative to SRC) and an optional simplify ratio */
const SOURCES = {
  // Kenney Car Kit (kenney.nl/assets/car-kit)
  'suv': { file: 'kenney-car-kit/suv.glb' },
  'delivery': { file: 'kenney-car-kit/delivery.glb' },
  // Quaternius Ultimate Nature Pack (via poly.pizza)
  'pine': { file: 'quaternius/pine-tree-autumn.glb', simplify: 0.6 },
  'pine-b': { file: 'quaternius/pine-tree-snow.glb', simplify: 0.7 },
  'tree-round': { file: 'quaternius/autumn-tree.glb', simplify: 0.55 },
  'tree-dead': { file: 'quaternius/birch-tree-dead.glb', simplify: 0.6 },
  'rock-moss': { file: 'quaternius/rock-moss.glb' },
  'rock-b': { file: 'quaternius/rock-snow.glb' },
  'bush': { file: 'quaternius/bush.glb' },
  'bush-berries': { file: 'quaternius/bush-berries.glb', simplify: 0.6 },
  'log': { file: 'quaternius/wood-log.glb' },
  // Quaternius Toon Shooter Game Kit (via poly.pizza)
  'barrel': { file: 'quaternius/exploding-barrel.glb' },
  'sandbags': { file: 'quaternius/sack-trench.glb', simplify: 0.25 },
  'sandbags-short': { file: 'quaternius/sack-trench-small.glb', simplify: 0.3 },
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))

function decodePng(buf) {
  const png = PNG.sync.read(Buffer.from(buf))
  return { w: png.width, h: png.height, data: png.data }
}

/** Colour of each vertex: texel under its UV (nearest; the kits use flat swatches) × base colour factor */
function bakeColors(doc, prim) {
  const mat = prim.getMaterial()
  const factor = mat ? mat.getBaseColorFactor() : [1, 1, 1, 1]
  const pos = prim.getAttribute('POSITION')
  const n = pos.getCount()
  const out = new Float32Array(n * 3)
  const tex = mat?.getBaseColorTexture()
  const uv = prim.getAttribute('TEXCOORD_0')
  let img = null
  let xf = null
  if (tex && uv) {
    img = decodePng(tex.getImage())
    const info = mat.getBaseColorTextureInfo()
    const t = info?.getExtension('KHR_texture_transform')
    if (t) xf = { o: t.getOffset(), s: t.getScale(), r: t.getRotation() }
  }
  const p = [0, 0]
  for (let i = 0; i < n; i++) {
    let r = 1, g = 1, b = 1
    if (img) {
      uv.getElement(i, p)
      let u = p[0], v = p[1]
      if (xf) {
        // offset/scale/rotation as KHR_texture_transform applies them
        const c = Math.cos(xf.r), s = Math.sin(xf.r)
        const su = u * xf.s[0], sv = v * xf.s[1]
        u = c * su + s * sv + xf.o[0]
        v = -s * su + c * sv + xf.o[1]
      }
      u -= Math.floor(u); v -= Math.floor(v)
      const x = Math.min(img.w - 1, Math.floor(u * img.w))
      const y = Math.min(img.h - 1, Math.floor(v * img.h))
      const k = (y * img.w + x) * 4
      r = srgbToLinear(img.data[k] / 255); g = srgbToLinear(img.data[k + 1] / 255); b = srgbToLinear(img.data[k + 2] / 255)
    }
    out[i * 3] = r * factor[0]
    out[i * 3 + 1] = g * factor[1]
    out[i * 3 + 2] = b * factor[2]
  }
  // multiply an existing COLOR_0 in, if the source had one
  const old = prim.getAttribute('COLOR_0')
  if (old) {
    const e = [0, 0, 0, 0]
    for (let i = 0; i < n; i++) { old.getElement(i, e); out[i * 3] *= e[0]; out[i * 3 + 1] *= e[1]; out[i * 3 + 2] *= e[2] }
  }
  const acc = doc.createAccessor().setType('VEC3').setArray(out).setBuffer(doc.getRoot().listBuffers()[0])
  prim.setAttribute('COLOR_0', acc)
}

await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
fs.mkdirSync(OUT, { recursive: true })
const only = process.argv.slice(2)
for (const [id, spec] of Object.entries(SOURCES)) {
  if (only.length && !only.includes(id)) continue
  const doc = await io.read(path.join(SRC, spec.file))
  const root = doc.getRoot()
  if (!root.listBuffers().length) doc.createBuffer()
  for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) {
    bakeColors(doc, prim)
    for (const a of ['TEXCOORD_0', 'TEXCOORD_1', 'TANGENT', 'NORMAL']) if (prim.getAttribute(a)) prim.setAttribute(a, null)
  }
  for (const m of root.listMaterials()) {
    m.setBaseColorTexture(null).setNormalTexture(null).setOcclusionTexture(null).setEmissiveTexture(null).setMetallicRoughnessTexture(null)
    m.setBaseColorFactor([1, 1, 1, 1])
  }
  for (const t of root.listTextures()) t.dispose()
  for (const name of [...root.listExtensionsUsed()].map((e) => e.extensionName)) {
    if (name === 'KHR_texture_transform' || name === 'KHR_materials_emissive_strength') root.listExtensionsUsed().find((e) => e.extensionName === name)?.dispose()
  }
  const steps = [flatten(), join({ keepNamed: false }), weld()]
  if (spec.simplify) steps.push(simplify({ simplifier: MeshoptSimplifier, ratio: spec.simplify, error: 0.02 }))
  steps.push(dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH] }), prune(), quantize({ quantizeColor: 8, quantizeNormal: 8, quantizePosition: 14 }))
  await doc.transform(...steps)
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
  const file = path.join(OUT, `${id}.glb`)
  await io.write(file, doc)
  let tris = 0
  for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) tris += (prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION').getCount()) / 3
  console.log(id.padEnd(16), String(fs.statSync(file).size).padStart(7), 'bytes', String(tris).padStart(6), 'tris', root.listMaterials().map((m) => m.getName()).join(' '))
}
