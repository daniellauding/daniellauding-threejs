import * as THREE from 'three'
import { scene, ground, sky, dirLight, ambientLight, hemiLight } from './scene'

export type EnvironmentType = 'default' | 'beach' | 'forest' | 'city'

interface EnvironmentConfig {
  groundColor: number
  groundTexture?: string // folder name in /textures/ (has color.jpg, normal.jpg, roughness.jpg)
  fogColor: number
  fogDensity: number
  skyTopColor: [number, number, number]
  skyBottomColor: [number, number, number]
  sunColor: number
  sunIntensity: number
  sunPosition: THREE.Vector3
  ambientColor: number
  ambientIntensity: number
}

const ENVIRONMENTS: Record<EnvironmentType, EnvironmentConfig> = {
  default: {
    groundColor: 0x2a2a3e,
    fogColor: 0x1a1a3e,
    fogDensity: 0.012,
    skyTopColor: [0.35, 0.15, 0.25],
    skyBottomColor: [0.06, 0.05, 0.16],
    sunColor: 0xffcc88,
    sunIntensity: 2.5,
    sunPosition: new THREE.Vector3(15, 25, 10),
    ambientColor: 0x6b5b8a,
    ambientIntensity: 1.0,
  },
  beach: {
    groundColor: 0xd4b896,
    groundTexture: 'sand',
    fogColor: 0x87ceeb,
    fogDensity: 0.005,
    skyTopColor: [0.3, 0.6, 0.9],
    skyBottomColor: [0.9, 0.7, 0.5],
    sunColor: 0xfffde8,
    sunIntensity: 3.0,
    sunPosition: new THREE.Vector3(20, 30, -5),
    ambientColor: 0xffeedd,
    ambientIntensity: 1.2,
  },
  forest: {
    groundColor: 0x2d4a1e,
    groundTexture: 'grass',
    fogColor: 0x3a5a2e,
    fogDensity: 0.02,
    skyTopColor: [0.15, 0.3, 0.15],
    skyBottomColor: [0.1, 0.15, 0.08],
    sunColor: 0xddeebb,
    sunIntensity: 1.5,
    sunPosition: new THREE.Vector3(5, 15, 8),
    ambientColor: 0x4a6a3a,
    ambientIntensity: 0.8,
  },
  city: {
    groundColor: 0x444444,
    groundTexture: 'asphalt',
    fogColor: 0x555566,
    fogDensity: 0.008,
    skyTopColor: [0.2, 0.2, 0.3],
    skyBottomColor: [0.15, 0.12, 0.18],
    sunColor: 0xeeddcc,
    sunIntensity: 2.0,
    sunPosition: new THREE.Vector3(10, 20, 15),
    ambientColor: 0x888899,
    ambientIntensity: 1.0,
  },
}

/**
 * Simple water plane with animated shader
 */
export function createWater(size = 200): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(size, size, 50, 50)
  const mat = new THREE.MeshStandardMaterial({
    color: 0x006994,
    transparent: true,
    opacity: 0.7,
    roughness: 0.1,
    metalness: 0.3,
  })
  const water = new THREE.Mesh(geo, mat)
  water.rotation.x = -Math.PI / 2
  water.position.y = -0.3
  water.receiveShadow = true
  return water
}

/**
 * Animate water vertices for wave effect
 */
export function animateWater(water: THREE.Mesh, time: number) {
  const pos = water.geometry.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getY(i)
    pos.setZ(i, Math.sin(x * 0.3 + time) * 0.15 + Math.cos(z * 0.2 + time * 0.7) * 0.1)
  }
  pos.needsUpdate = true
}

/**
 * Create simple procedural trees (no GLB needed)
 */
export function createTree(height = 3, trunkColor = 0x8B4513, leafColor = 0x228B22): THREE.Group {
  const tree = new THREE.Group()

  // Trunk
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.15, height * 0.4, 8),
    new THREE.MeshStandardMaterial({ color: trunkColor, roughness: 0.9 })
  )
  trunk.position.y = height * 0.2
  trunk.castShadow = true
  tree.add(trunk)

  // Leaves (3 cones stacked)
  for (let i = 0; i < 3; i++) {
    const radius = (0.8 - i * 0.2) * (height / 3)
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(radius, height * 0.3, 8),
      new THREE.MeshStandardMaterial({ color: leafColor, roughness: 0.8 })
    )
    cone.position.y = height * 0.35 + i * height * 0.2
    cone.castShadow = true
    tree.add(cone)
  }

  return tree
}

/**
 * Create a palm tree
 */
export function createPalmTree(height = 5): THREE.Group {
  const tree = new THREE.Group()

  // Curved trunk
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.15, height, 8),
    new THREE.MeshStandardMaterial({ color: 0x8B7355, roughness: 0.9 })
  )
  trunk.position.y = height / 2
  trunk.rotation.z = 0.1
  trunk.castShadow = true
  tree.add(trunk)

  // Palm leaves (flat ellipsoids)
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2
    const leaf = new THREE.Mesh(
      new THREE.SphereGeometry(1.2, 8, 4),
      new THREE.MeshStandardMaterial({ color: 0x2d5a1e, roughness: 0.7 })
    )
    leaf.scale.set(0.3, 0.05, 1)
    leaf.position.set(Math.cos(angle) * 0.8, height - 0.2, Math.sin(angle) * 0.8)
    leaf.rotation.set(-0.5, angle, 0)
    leaf.castShadow = true
    tree.add(leaf)
  }

  return tree
}

/**
 * Scatter objects randomly in a radius
 */
export function scatter(
  createFn: () => THREE.Object3D,
  count: number,
  radius: number,
  scene: THREE.Scene,
  avoidCenter = 5
): THREE.Object3D[] {
  const objects: THREE.Object3D[] = []
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2
    const dist = avoidCenter + Math.random() * (radius - avoidCenter)
    const obj = createFn()
    obj.position.set(Math.cos(angle) * dist, 0, Math.sin(angle) * dist)
    obj.rotation.y = Math.random() * Math.PI * 2
    const scale = 0.7 + Math.random() * 0.6
    obj.scale.setScalar(scale)
    scene.add(obj)
    objects.push(obj)
  }
  return objects
}

/**
 * Load PBR ground textures (color + normal + roughness)
 */
export function loadGroundTexture(folderName: string, ground: THREE.Mesh) {
  const loader = new THREE.TextureLoader()
  const mat = ground.material as THREE.MeshStandardMaterial

  // Remove vertex colors when using textures
  mat.vertexColors = false

  const repeat = 40
  const loadTex = (file: string) => {
    const tex = loader.load(`/textures/${folderName}/${file}`)
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
    tex.repeat.set(repeat, repeat)
    return tex
  }

  // Dispose previous textures before replacing
  mat.map?.dispose()
  mat.normalMap?.dispose()
  mat.roughnessMap?.dispose()

  mat.map = loadTex('color.jpg')
  mat.map.colorSpace = THREE.SRGBColorSpace
  mat.normalMap = loadTex('normal.jpg')
  mat.roughnessMap = loadTex('roughness.jpg')
  mat.roughness = 1
  mat.metalness = 0
  mat.color.set(0xffffff) // let texture define color
  mat.needsUpdate = true
}

/**
 * Reset ground to vertex colors (for default env)
 */
export function resetGroundToVertexColors(ground: THREE.Mesh, baseColor: number) {
  const mat = ground.material as THREE.MeshStandardMaterial
  mat.map?.dispose()
  mat.normalMap?.dispose()
  mat.roughnessMap?.dispose()
  mat.map = null
  mat.normalMap = null
  mat.roughnessMap = null
  mat.vertexColors = true
  mat.roughness = 0.85
  mat.metalness = 0.05
  mat.color.set(0xffffff)

  // Recolor vertices
  const colors = ground.geometry.attributes.color
  const pos = ground.geometry.attributes.position
  const base = new THREE.Color(baseColor)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getY(i)
    const dist = Math.sqrt(x * x + z * z) / 100
    const t = Math.min(dist, 1)
    colors.setXYZ(i,
      THREE.MathUtils.lerp(base.r, base.r * 0.5, t),
      THREE.MathUtils.lerp(base.g, base.g * 0.5, t),
      THREE.MathUtils.lerp(base.b, base.b * 0.5, t)
    )
  }
  colors.needsUpdate = true
  mat.needsUpdate = true
}

export { ENVIRONMENTS, type EnvironmentConfig }

// --- Environment switching ---
export const envState = {
  currentEnv: 'default' as EnvironmentType,
  waterMesh: null as THREE.Mesh | null,
  /** Which map is loaded (src/maps): 'playground' is this file's world with its environments */
  currentMap: 'playground',
}
let envObjects: THREE.Object3D[] = []

export function switchEnvironment(envType: EnvironmentType) {
  const config = ENVIRONMENTS[envType]
  envState.currentEnv = envType

  // Remove old env objects
  for (const obj of envObjects) {
    scene.remove(obj)
    obj.traverse((child: THREE.Object3D) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh
        if (m.geometry) m.geometry.dispose()
        if (m.material) {
          const mats = Array.isArray(m.material) ? m.material : [m.material]
          mats.forEach(mat => mat.dispose())
        }
      }
    })
  }
  envObjects = []

  // Remove old water
  if (envState.waterMesh) {
    scene.remove(envState.waterMesh)
    envState.waterMesh.geometry.dispose()
    const waterMats = Array.isArray(envState.waterMesh.material) ? envState.waterMesh.material : [envState.waterMesh.material]
    waterMats.forEach(mat => mat.dispose())
    envState.waterMesh = null
  }

  // Update ground: texture or vertex colors
  if (config.groundTexture) {
    loadGroundTexture(config.groundTexture, ground)
  } else {
    resetGroundToVertexColors(ground, config.groundColor)
  }

  applySky(config)

  // Add environment-specific objects
  if (envType === 'beach') {
    envState.waterMesh = createWater(200)
    scene.add(envState.waterMesh)
    envObjects.push(...scatter(() => createPalmTree(4 + Math.random() * 3), 15, 80, scene, 8))
  } else if (envType === 'forest') {
    envObjects.push(...scatter(() => createTree(2 + Math.random() * 3), 40, 80, scene, 6))
  }
}

/**
 * A layer drawn over the atmosphere (src/env: time of day, weather). Whatever
 * captures, replaces or restores the atmosphere takes it off first, so it works
 * on the clean look; the layer puts itself back on afterwards. Null: none loaded.
 */
export const atmosphereLayer = {
  clear: null as null | (() => void),
}

/** The sky part of a preset: fog, sky dome colours, the sun (shared by environments and maps) */
export function applySky(config: Pick<EnvironmentConfig, 'fogColor' | 'fogDensity' | 'skyTopColor' | 'skyBottomColor' | 'sunColor' | 'sunIntensity' | 'sunPosition'>) {
  atmosphereLayer.clear?.()
  // Update fog
  scene.fog = new THREE.FogExp2(config.fogColor, config.fogDensity)

  // Update sky
  const skyColors = sky.geometry.attributes.color
  for (let i = 0; i < sky.geometry.attributes.position.count; i++) {
    const y = sky.geometry.attributes.position.getY(i)
    const t = (y / 400 + 1) * 0.5
    skyColors.setXYZ(i,
      THREE.MathUtils.lerp(config.skyBottomColor[0], config.skyTopColor[0], t * t),
      THREE.MathUtils.lerp(config.skyBottomColor[1], config.skyTopColor[1], t),
      THREE.MathUtils.lerp(config.skyBottomColor[2], config.skyTopColor[2], Math.sqrt(t))
    )
  }
  skyColors.needsUpdate = true

  // Update lighting
  dirLight.color.set(config.sunColor)
  dirLight.intensity = config.sunIntensity
  dirLight.position.copy(config.sunPosition)
}

/** Everything a map changes in the look of the world, to put back exactly on the way out */
export interface AtmosphereSnapshot {
  fog: THREE.Scene['fog']
  background: THREE.Scene['background']
  sky: Float32Array
  sun: { color: THREE.Color; intensity: number; position: THREE.Vector3; target: THREE.Vector3; cam: [number, number, number, number]; normalBias: number }
  ambient: { color: THREE.Color; intensity: number }
  hemi: { sky: THREE.Color; ground: THREE.Color; intensity: number }
}

export function captureAtmosphere(): AtmosphereSnapshot {
  atmosphereLayer.clear?.()
  const c = dirLight.shadow.camera
  return {
    fog: scene.fog,
    background: scene.background,
    sky: (sky.geometry.attributes.color.array as Float32Array).slice(),
    sun: { color: dirLight.color.clone(), intensity: dirLight.intensity, position: dirLight.position.clone(), target: dirLight.target.position.clone(), cam: [c.left, c.right, c.top, c.bottom], normalBias: dirLight.shadow.normalBias },
    ambient: { color: ambientLight.color.clone(), intensity: ambientLight.intensity },
    hemi: { sky: hemiLight.color.clone(), ground: hemiLight.groundColor.clone(), intensity: hemiLight.intensity },
  }
}

export function restoreAtmosphere(a: AtmosphereSnapshot) {
  atmosphereLayer.clear?.()
  scene.fog = a.fog
  scene.background = a.background
  const col = sky.geometry.attributes.color
  ;(col.array as Float32Array).set(a.sky)
  col.needsUpdate = true
  dirLight.color.copy(a.sun.color)
  dirLight.intensity = a.sun.intensity
  dirLight.position.copy(a.sun.position)
  dirLight.target.position.copy(a.sun.target)
  dirLight.target.updateMatrixWorld()
  const c = dirLight.shadow.camera
  ;[c.left, c.right, c.top, c.bottom] = a.sun.cam
  c.updateProjectionMatrix()
  dirLight.shadow.normalBias = a.sun.normalBias
  ambientLight.color.copy(a.ambient.color)
  ambientLight.intensity = a.ambient.intensity
  hemiLight.color.copy(a.hemi.sky)
  hemiLight.groundColor.copy(a.hemi.ground)
  hemiLight.intensity = a.hemi.intensity
}
