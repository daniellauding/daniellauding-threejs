import * as THREE from 'three'

// --- Scene setup ---
export const canvas = document.getElementById('canvas') as HTMLCanvasElement
export const scene = new THREE.Scene()

// --- Sky gradient (warm sunset vibes) ---
scene.background = new THREE.Color(0x0f0c29)
scene.fog = new THREE.FogExp2(0x1a1a3e, 0.012)

export const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000)
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
renderer.setSize(window.innerWidth, window.innerHeight)
const isCoarsePointer = window.matchMedia('(pointer: coarse)').matches
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isCoarsePointer ? 1.5 : 2))
renderer.shadowMap.enabled = true
renderer.shadowMap.type = isCoarsePointer ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.2

// --- Lighting (warm sunset + cool fill) ---
export const ambientLight = new THREE.AmbientLight(0x6b5b8a, 1.0)
scene.add(ambientLight)
export const hemiLight = new THREE.HemisphereLight(0xffa86b, 0x2a2a5e, 0.6) // warm sky, cool ground
scene.add(hemiLight)

export const dirLight = new THREE.DirectionalLight(0xffcc88, 2.5)
dirLight.position.set(15, 25, 10)
dirLight.castShadow = true
const shadowMapSize = isCoarsePointer ? 1024 : 2048
dirLight.shadow.mapSize.set(shadowMapSize, shadowMapSize)
dirLight.shadow.camera.near = 0.5
dirLight.shadow.camera.far = 100
dirLight.shadow.camera.left = -30
dirLight.shadow.camera.right = 30
dirLight.shadow.camera.top = 30
dirLight.shadow.camera.bottom = -30
scene.add(dirLight)

export const fillLight = new THREE.DirectionalLight(0x6b8aff, 0.6)
fillLight.position.set(-10, 8, -5)
scene.add(fillLight)

export const rimLight = new THREE.DirectionalLight(0xff6b9d, 0.4)
rimLight.position.set(0, 3, -15)
scene.add(rimLight)

// --- Ground (gradient-ish via vertex colors) ---
const groundGeo = new THREE.PlaneGeometry(200, 200, 32, 32)
const groundColors = new Float32Array(groundGeo.attributes.position.count * 3)
const groundPos = groundGeo.attributes.position
for (let i = 0; i < groundPos.count; i++) {
  const x = groundPos.getX(i)
  const z = groundPos.getY(i) // Y in plane space = Z in world
  const dist = Math.sqrt(x * x + z * z) / 100
  // Center: warm teal, edges: deep purple
  const r = THREE.MathUtils.lerp(0.15, 0.08, Math.min(dist, 1))
  const g = THREE.MathUtils.lerp(0.22, 0.10, Math.min(dist, 1))
  const b = THREE.MathUtils.lerp(0.28, 0.18, Math.min(dist, 1))
  groundColors[i * 3] = r
  groundColors[i * 3 + 1] = g
  groundColors[i * 3 + 2] = b
}
groundGeo.setAttribute('color', new THREE.BufferAttribute(groundColors, 3))

export const ground = new THREE.Mesh(
  groundGeo,
  new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 })
)
ground.rotation.x = -Math.PI / 2
ground.receiveShadow = true
scene.add(ground)

export const grid = new THREE.GridHelper(200, 80, 0x4a3a6e, 0x2a2a4e)
grid.position.y = 0.01
grid.material.opacity = 0.3
grid.material.transparent = true
scene.add(grid)

// --- Skybox gradient (big sphere) ---
const skyGeo = new THREE.SphereGeometry(400, 32, 32)
const skyColors = new Float32Array(skyGeo.attributes.position.count * 3)
for (let i = 0; i < skyGeo.attributes.position.count; i++) {
  const y = skyGeo.attributes.position.getY(i)
  const t = (y / 400 + 1) * 0.5 // 0 = bottom, 1 = top
  // Bottom: deep indigo → mid: purple → top: warm orange
  const r = THREE.MathUtils.lerp(0.06, 0.35, t * t)
  const g = THREE.MathUtils.lerp(0.05, 0.15, t)
  const b = THREE.MathUtils.lerp(0.16, 0.25, Math.sqrt(t))
  skyColors[i * 3] = r
  skyColors[i * 3 + 1] = g
  skyColors[i * 3 + 2] = b
}
skyGeo.setAttribute('color', new THREE.BufferAttribute(skyColors, 3))
export const sky = new THREE.Mesh(
  skyGeo,
  new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })
)
scene.add(sky)

// --- Decorative objects ---
export const sceneObjects: THREE.Mesh[] = []

// --- Collision registry (cached AABBs, refreshed only when objects move) ---
export interface Collidable {
  obj: THREE.Object3D
  box: THREE.Box3
  center: THREE.Vector3
  radius: number
  /**
   * A fixed map box (src/maps): walls, floors, steps. The loop's round push-out
   * skips these; src/maps/runtime.ts resolves them as boxes (slide along walls,
   * stand on tops, step up stairs). Camera, aim, mantle and grenades use them as is.
   */
  aabb?: boolean
}
export const collidables: Collidable[] = []

/**
 * Footprint radius around the object's centre on the floor. For a single mesh it
 * is the farthest vertex in x/z (so a spinning cube keeps its corners out of the
 * player); otherwise half the larger side of the bounding box.
 */
function footprintRadius(obj: THREE.Object3D, box: THREE.Box3) {
  const mesh = obj as THREE.Mesh
  const pos = mesh.isMesh ? (mesh.geometry?.getAttribute('position') as THREE.BufferAttribute | undefined) : undefined
  if (pos && Math.abs(mesh.rotation.x) < 1e-3 && Math.abs(mesh.rotation.z) < 1e-3) {
    let r = 0
    for (let i = 0; i < pos.count; i++) r = Math.max(r, Math.hypot(pos.getX(i), pos.getZ(i)))
    return r * Math.max(mesh.scale.x, mesh.scale.z)
  }
  return Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.5
}

function refreshCollidable(c: Collidable) {
  c.box.setFromObject(c.obj)
  c.box.getCenter(c.center)
  c.radius = footprintRadius(c.obj, c.box)
}

export function registerCollidable(obj: THREE.Object3D) {
  const c: Collidable = { obj, box: new THREE.Box3(), center: new THREE.Vector3(), radius: 0 }
  refreshCollidable(c)
  collidables.push(c)
}

/** A fixed box (map pieces): it never moves, so it is not refreshed */
export function registerBox(box: THREE.Box3, obj: THREE.Object3D) {
  const center = box.getCenter(new THREE.Vector3())
  const c: Collidable = { obj, box, center, radius: Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.5, aabb: true }
  collidables.push(c)
  return c
}

/** Remove every collision entry for these objects (in place: the array is shared) */
export function unregisterCollidables(objs: Set<THREE.Object3D>) {
  let j = 0
  for (let i = 0; i < collidables.length; i++) if (!objs.has(collidables[i].obj)) collidables[j++] = collidables[i]
  collidables.length = j
}

export function refreshCollidableFor(obj: THREE.Object3D) {
  const c = collidables.find(c => c.obj === obj)
  if (c) refreshCollidable(c)
}
// Sized against the 1.7 m character: things to stand next to, climb (the cube)
// or walk round. The ball, cone and ring are pick-up props (src/data/interactables.ts).
const shapes = [
  { geo: new THREE.BoxGeometry(0.9, 0.9, 0.9), pos: [8, 0.45, -5], color: 0xff6b6b },
  { geo: new THREE.CylinderGeometry(0.35, 0.35, 1.6, 16), pos: [12, 0.8, -15], color: 0xd66bff },
  { geo: new THREE.OctahedronGeometry(0.6), pos: [-4, 0.6, -18], color: 0xff6bdb },
  { geo: new THREE.IcosahedronGeometry(0.5), pos: [15, 0.5, 5], color: 0x6bffd6 },
  { geo: new THREE.TorusKnotGeometry(0.42, 0.13, 64, 16), pos: [-12, 0.75, -12], color: 0xffff6b },
] as const

shapes.forEach(({ geo, pos, color }) => {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.6 })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.position.set(pos[0], pos[1], pos[2])
  mesh.castShadow = true
  mesh.receiveShadow = true
  scene.add(mesh)
  sceneObjects.push(mesh)
  registerCollidable(mesh)
})
