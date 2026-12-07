import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Piece } from '../maps/format'
import { Kit, buildPiece, reseed } from '../maps/kit'
import { PALETTE, materials, type MatKey } from '../maps/palette'
import type { Entry } from './catalogue'

/**
 * Catalogue thumbnails rendered from the real kit (same materials as the game),
 * one small offscreen renderer, a few per frame so the editor opens at once.
 */

const SIZE = 96

export async function renderThumbs(entries: Entry[], onThumb: (key: string, url: string) => void) {
  const pieces = entries.filter((e) => e.piece)
  if (!pieces.length) return
  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  } catch {
    return // no WebGL: the list keeps its letter icons
  }
  renderer.setSize(SIZE, SIZE)
  renderer.setPixelRatio(1)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.2
  const scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x6d6450, 1.1))
  const sun = new THREE.DirectionalLight(0xfff3dc, 2.4)
  sun.position.set(4, 8, 5)
  scene.add(sun)
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 200)
  const mats = materials()

  for (const e of pieces) {
    reseed(7)
    const kit = new Kit(new THREE.Matrix4(), PALETTE)
    const p = { ...e.piece, at: [0, 0] } as Piece
    if (p.type === 'jump-pad') (p as Piece & { to: number[] }).to = [0, 2, -4]
    buildPiece(kit, p, (x, y, z) => new THREE.Vector3(x, y, z))
    const group = new THREE.Group()
    for (const [key, list] of kit.geos) {
      if (!list.length) continue
      const geo = mergeGeometries(list, false)
      for (const l of list) l.dispose()
      if (!geo) continue
      group.add(new THREE.Mesh(geo, mats[key.split(':')[0] as MatKey]))
    }
    for (const t of kit.traps) {
      if (!t.flames.length) continue
      const geo = mergeGeometries(t.flames, false)
      if (geo) group.add(new THREE.Mesh(geo, mats.fire))
    }
    scene.add(group)
    const box = new THREE.Box3().setFromObject(group)
    const c = box.getCenter(new THREE.Vector3())
    const r = Math.max(0.6, box.getSize(new THREE.Vector3()).length() / 2)
    const dist = r / Math.sin((cam.fov * Math.PI) / 360)
    cam.position.copy(c).add(new THREE.Vector3(0.75, 0.62, 0.9).normalize().multiplyScalar(dist * 0.92))
    cam.lookAt(c)
    renderer.render(scene, cam)
    onThumb(e.key, renderer.domElement.toDataURL('image/png'))
    scene.remove(group)
    group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose() })
    await new Promise((r) => setTimeout(r, 0))
  }
  renderer.dispose()
  renderer.forceContextLoss()
}
