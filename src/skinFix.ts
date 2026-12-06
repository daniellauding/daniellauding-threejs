import * as THREE from 'three'

/**
 * Keep the trousers on the legs.
 *
 * The Meshy model was scanned and rigged in an A-pose with the hands resting on the
 * thighs, so the mesh is welded there: hand, hoodie hem and trouser share triangles,
 * and ~1600 vertices carry a mix of arm AND hip/leg weights. Whenever a hand leaves
 * the thigh (holding or aiming the rifle, arm swing in walk/run) a patch of trouser
 * is dragged after it as a dark sheet.
 *
 * Re-weighting the whole weld cannot fix that (a hard cut only turns the bridge into
 * longer, thinner triangles, and a blind cut by weight leaves jagged hoodie and hand
 * edges – the reason the Blender re-weights looked worse). This only touches the
 * trouser, recognised by its dark texel:
 *  1. a trouser vertex that also carries arm weights drops them (lower body only);
 *  2. the mesh is ripped where trouser meets a hand/forearm vertex: such a triangle
 *     stays with the trouser, and its arm-side corners are duplicated with the
 *     trouser corners' weights. The trouser stays a closed surface; the hand gets a
 *     small opening on the side that rested on the thigh.
 * Hoodie, hands and skin keep the model's own weights.
 *
 * Runs once on load, on the geometry in memory – the GLB on disk is untouched.
 */

const ARM = /(Shoulder|Arm|ForeArm|Hand)$/
const LOWER = /(Hips|UpLeg|Leg|Foot|ToeBase)$/
/** Texel luminance (0–255) below this is trouser (dark navy); hoodie, skin and shoes are far above */
const TROUSER_LUMINANCE = 60

export function keepTrousersOnLegs(mesh: THREE.SkinnedMesh): { trouser: number; ripped: number; added: number } {
  const none = { trouser: 0, ripped: 0, added: 0 }
  const geo = mesh.geometry
  const index = geo.index
  const si = geo.attributes.skinIndex
  const sw = geo.attributes.skinWeight
  const uv = geo.attributes.uv
  const map = (mesh.material as THREE.MeshStandardMaterial).map
  const img = map?.image as CanvasImageSource & { width: number; height: number } | undefined
  if (!index || !si || !sw || !uv || !img?.width) return none

  // texel colour under each vertex (glTF textures are not flipped: uv (0,0) is the top-left pixel)
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return none
  ctx.drawImage(img, 0, 0)
  const px = ctx.getImageData(0, 0, img.width, img.height).data
  const luminance = (i: number) => {
    const x = Math.min(img.width - 1, Math.max(0, Math.floor(uv.getX(i) * img.width)))
    const y = Math.min(img.height - 1, Math.max(0, Math.floor(uv.getY(i) * img.height)))
    const o = (y * img.width + x) * 4
    return 0.3 * px[o] + 0.59 * px[o + 1] + 0.11 * px[o + 2]
  }

  const names = mesh.skeleton.bones.map((b) => b.name)
  const isArm = (bone: number) => ARM.test(names[bone] ?? '')
  const isLower = (bone: number) => LOWER.test(names[bone] ?? '')

  // 1. trouser vertices lose their arm weights
  const trouser: boolean[] = new Array(si.count).fill(false)
  const armSide: boolean[] = new Array(si.count).fill(false)
  let nTrouser = 0
  for (let i = 0; i < si.count; i++) {
    let a = 0, l = 0
    for (let j = 0; j < 4; j++) {
      const b = si.getComponent(i, j), w = sw.getComponent(i, j)
      if (isArm(b)) a += w
      else if (isLower(b)) l += w
    }
    if (l > 0 && luminance(i) < TROUSER_LUMINANCE) {
      trouser[i] = true
      if (a > 0) {
        let sum = 0
        for (let j = 0; j < 4; j++) {
          if (isArm(si.getComponent(i, j))) sw.setComponent(i, j, 0)
          sum += sw.getComponent(i, j)
        }
        for (let j = 0; j < 4; j++) sw.setComponent(i, j, sw.getComponent(i, j) / sum)
        nTrouser++
      }
    } else armSide[i] = a > l
  }

  // 2. rip trouser away from hand/forearm: the shared triangle stays with the trouser
  const dupes = new Map<number, number>() // arm-side vertex -> its trouser-side copy
  const extra: { from: number; weights: [number, number][] }[] = []
  const idx = Array.from({ length: index.count }, (_, k) => index.getX(k))
  let ripped = 0
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [idx[t], idx[t + 1], idx[t + 2]]
    if (!tri.some((v) => trouser[v]) || !tri.some((v) => armSide[v])) continue
    const acc = new Map<number, number>()
    for (const v of tri) {
      if (!trouser[v]) continue
      for (let j = 0; j < 4; j++) {
        const w = sw.getComponent(v, j)
        if (w > 0) acc.set(si.getComponent(v, j), (acc.get(si.getComponent(v, j)) ?? 0) + w)
      }
    }
    const top = [...acc].sort((p, q) => q[1] - p[1]).slice(0, 4)
    const total = top.reduce((s, [, w]) => s + w, 0)
    tri.forEach((v, k) => {
      if (!armSide[v]) return
      let n = dupes.get(v)
      if (n === undefined) {
        n = si.count + extra.length
        extra.push({ from: v, weights: top.map(([b, w]) => [b, w / total]) })
        dupes.set(v, n)
      }
      idx[t + k] = n
    })
    ripped++
  }

  if (!extra.length) {
    sw.needsUpdate = true
    return { trouser: nTrouser, ripped, added: 0 }
  }
  // grow every attribute by the duplicated corners (values copied, skin replaced)
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const src = attr as THREE.BufferAttribute | THREE.InterleavedBufferAttribute
    const n = src.count, size = src.itemSize
    const Ctor = (src instanceof THREE.InterleavedBufferAttribute ? src.data.array : src.array).constructor as new (len: number) => THREE.TypedArray
    const out = new THREE.BufferAttribute(new Ctor((n + extra.length) * size), size, src.normalized)
    for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) out.setComponent(i, c, src.getComponent(i, c))
    extra.forEach((e, k) => {
      for (let c = 0; c < size; c++) out.setComponent(n + k, c, src.getComponent(e.from, c))
      if (name === 'skinIndex' || name === 'skinWeight') {
        for (let c = 0; c < 4; c++) {
          const [b, w] = e.weights[c] ?? [0, 0]
          out.setComponent(n + k, c, name === 'skinIndex' ? b : w)
        }
      }
    })
    geo.setAttribute(name, out)
  }
  const count = si.count + extra.length
  geo.setIndex(new THREE.BufferAttribute(count > 65535 ? Uint32Array.from(idx) : Uint16Array.from(idx), 1))
  return { trouser: nTrouser, ripped, added: extra.length }
}
