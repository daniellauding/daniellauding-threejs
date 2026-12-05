import * as THREE from 'three'
import type { GLTFLoaderPlugin, GLTFParser } from 'three/addons/loaders/GLTFLoader.js'

type Parser = GLTFParser & {
  sourceCache: Record<number, Promise<THREE.Texture>>
  loadImageSource(sourceIndex: number, loader: THREE.Loader): Promise<THREE.Texture>
}

/**
 * GLTFLoader plugin: decode images stored inside the GLB straight from their
 * bytes with createImageBitmap(Blob). Stock GLTFLoader turns them into blob:
 * URLs and fetch()es those, which a page without connect-src (single-file
 * embeds, claude.ai artifacts) refuses – the model then renders untextured.
 */
export function bytesOnlyImages(p: GLTFParser): GLTFLoaderPlugin {
  const parser = p as Parser
  const name = 'ME_bytes_only_images'
  if (typeof createImageBitmap === 'undefined') return { name }
  const stock = parser.loadImageSource.bind(parser)
  parser.loadImageSource = (sourceIndex, loader) => {
    const def = parser.json.images?.[sourceIndex]
    if (!def || def.bufferView === undefined) return stock(sourceIndex, loader)
    const cached = parser.sourceCache[sourceIndex]
    if (cached) return cached.then((t) => t.clone())
    const promise = parser
      .getDependency('bufferView', def.bufferView)
      .then((view: ArrayBuffer) =>
        createImageBitmap(new Blob([view], { type: def.mimeType }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }),
      )
      .then((bmp) => {
        const tex = new THREE.Texture(bmp)
        tex.needsUpdate = true
        tex.userData.mimeType = def.mimeType
        return tex
      })
    parser.sourceCache[sourceIndex] = promise
    return promise
  }
  return { name }
}
