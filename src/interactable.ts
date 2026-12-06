import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

export type InteractionType = 'hold' | 'sit' | 'ride' | 'decoration' | 'mount'

/**
 * Scale an object so its bounding-box height equals `meters`.
 * Returns the applied uniform scale.
 */
export function scaleToHeight(obj: THREE.Object3D, meters: number): number {
  obj.scale.setScalar(1)
  const box = new THREE.Box3().setFromObject(obj)
  const height = Math.max(box.getSize(new THREE.Vector3()).y, 0.01)
  const scale = meters / height
  obj.scale.setScalar(scale)
  return scale
}

export interface InteractableConfig {
  name: string
  /** GLB to load — or use buildModel instead for a procedural mesh */
  modelPath?: string
  /** Procedural model factory, built at real-world scale (skips auto-scaling) */
  buildModel?: () => THREE.Object3D
  type: InteractionType
  /** For 'hold': which bone to attach to (e.g. 'RightHand') */
  attachBone?: string
  /** Offset from attach point or ground */
  offset?: THREE.Vector3
  /** Rotation offset */
  rotationOffset?: THREE.Euler
  /** Scale override */
  scale?: number
  /** For 'ride': speed multiplier when riding */
  speedMultiplier?: number
  /** Prompt text shown when near */
  promptText?: string
  /** Interaction radius */
  radius?: number
  /** For 'sit': player Y offset while sitting so hips align with the seat */
  sitOffsetY?: number
  /** For 'ride': player Y offset above ground while riding */
  rideHeight?: number
  /** For 'hold': a small prop carried in the hand (no rifle pose, can be thrown, kicked when loose) */
  carry?: boolean
  /** Carry props: rolls like a ball when kicked (otherwise slides) */
  rolls?: boolean
  /** Scale GLB models by their longest side instead of their height (a rifle lies flat) */
  scaleBy?: 'height' | 'length'
}

/** Scale an object so its longest bounding-box side equals `meters` */
export function scaleToLength(obj: THREE.Object3D, meters: number): number {
  obj.scale.setScalar(1)
  const s = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3())
  const scale = meters / Math.max(s.x, s.y, s.z, 0.01)
  obj.scale.setScalar(scale)
  return scale
}

export class Interactable {
  config: InteractableConfig
  model: THREE.Object3D | null = null
  isActive = false // currently being held/sat on/ridden

  constructor(config: InteractableConfig) {
    this.config = {
      radius: 2,
      scale: 1,
      promptText: `Press G to ${config.type === 'hold' ? 'pick up' : config.type === 'sit' ? 'sit on' : config.type === 'ride' ? 'ride' : 'use'} ${config.name}`,
      ...config,
    }
  }

  async load(scene: THREE.Scene, position: THREE.Vector3): Promise<void> {
    let model: THREE.Object3D
    if (this.config.buildModel) {
      model = this.config.buildModel()
    } else {
      const loader = new GLTFLoader()
      loader.setMeshoptDecoder(MeshoptDecoder)
      const gltf = await new Promise<any>((resolve, reject) => {
        loader.load(this.config.modelPath!, resolve, undefined, reject)
      })
      model = gltf.scene

      // Auto-scale to target height using config.scale as target height in meters
      // (e.g. scale=0.5 means the object should be 0.5m tall)
      const target = this.config.scale || 1 // meters
      if (this.config.scaleBy === 'length') scaleToLength(model, target)
      else scaleToHeight(model, target)
    }
    this.model = model

    // Position on ground (feet at y=0)
    const box = new THREE.Box3().setFromObject(model)
    model.position.copy(position)
    model.position.y = -box.min.y

    // Shadows
    model.traverse((child: THREE.Object3D) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true
        child.receiveShadow = true
      }
    })

    scene.add(model)
  }

  /**
   * Check if player is close enough to interact
   */
  isPlayerNear(playerPos: THREE.Vector3): boolean {
    if (!this.model || this.isActive) return false
    const dist = playerPos.distanceTo(this.model.position)
    return dist < (this.config.radius || 2)
  }

  /**
   * Attach to character bone (for 'hold' items like weapons)
   */
  attachToBone(characterModel: THREE.Object3D, boneName: string) {
    const model = this.model
    if (!model) return

    let foundBone: THREE.Object3D | undefined
    characterModel.traverse((child: THREE.Object3D) => {
      if ((child as THREE.Bone).isBone && child.name === boneName) {
        foundBone = child
      }
    })

    if (foundBone) {
      // Save original world scale before reparenting
      const worldScale = model.scale.x // auto-calculated in load()

      model.removeFromParent()
      foundBone.add(model)
      // The rig's armature is scaled (bones are in centimetres: world scale ≈ 0.01),
      // so size and offset are corrected by the bone's real world scale – otherwise
      // anything held shrinks to about 1 % and disappears in the hand.
      const boneScale = foundBone.getWorldScale(new THREE.Vector3()).x || 1
      model.position.set(0, 0, 0)
      if (this.config.offset) model.position.copy(this.config.offset).divideScalar(boneScale)
      if (this.config.rotationOffset) model.rotation.copy(this.config.rotationOffset)
      model.scale.setScalar(worldScale / boneScale)

      this.isActive = true
    } else {
      console.warn(`Bone "${boneName}" not found. Available bones:`)
      characterModel.traverse((child: THREE.Object3D) => {
        if ((child as THREE.Bone).isBone) console.log(`  - ${child.name}`)
      })
    }
  }

  /**
   * Detach from bone, place back in world
   */
  detach(scene: THREE.Scene, dropPosition: THREE.Vector3) {
    if (!this.model) return
    this.model.removeFromParent()
    scene.add(this.model)
    this.model.position.copy(dropPosition)
    this.model.position.y = 0
    this.model.rotation.set(0, 0, 0)
    // Restore the world scale (bone parenting altered it)
    if (this.config.buildModel) this.model.scale.setScalar(1)
    else if (this.config.scaleBy === 'length') scaleToLength(this.model, this.config.scale || 1)
    else scaleToHeight(this.model, this.config.scale || 1)
    this.isActive = false
  }

  /**
   * For 'sit'/'ride': lock player to this position
   */
  getSitPosition(): THREE.Vector3 | null {
    if (!this.model) return null
    const pos = this.model.position.clone()
    if (this.config.offset) pos.add(this.config.offset)
    return pos
  }
}

/**
 * Manages all interactable objects in the scene
 */
const COARSE = matchMedia('(pointer: coarse)')

export class InteractionManager {
  items: Interactable[] = []
  nearestItem: Interactable | null = null
  activeItem: Interactable | null = null
  /** On a horse (or summoning one): no "ride" prompt for the horses standing about */
  blockMount = false
  private promptEl: HTMLDivElement
  private lastPromptText = ''
  private lastPromptClass = 'hidden'

  constructor() {
    this.promptEl = document.createElement('div')
    this.promptEl.id = 'interact-prompt'
    this.promptEl.className = 'hidden'
    this.promptEl.setAttribute('role', 'button')
    document.body.appendChild(this.promptEl)
  }

  add(item: Interactable) {
    this.items.push(item)
  }

  /**
   * Call every frame to check proximity and show prompts
   */
  update(playerPos: THREE.Vector3) {
    // Find nearest interactable
    this.nearestItem = null
    let nearestDist = Infinity

    for (const item of this.items) {
      if (item.isActive) continue
      if (!item.model) continue
      if (item.config.type === 'mount' && this.blockMount) continue
      const dist = playerPos.distanceTo(item.model.position)
      if (dist < (item.config.radius || 2) && dist < nearestDist) {
        nearestDist = dist
        this.nearestItem = item
      }
    }

    // Show/hide prompt (only write to DOM on change)
    // Touch: the prompt itself is the button (there is no G key), also for letting go again
    const touch = COARSE.matches
    // a horse to ride wins over what is in his hands (riding holsters the rifle)
    const horse = this.nearestItem?.config.type === 'mount'
    const holding = touch && this.activeItem && this.activeItem.config.name !== 'Rifle' && !horse
    if ((this.nearestItem && (!this.activeItem || horse)) || holding) {
      const raw = holding
        ? (this.activeItem!.config.type === 'sit' ? 'Tap to stand up' : this.activeItem!.config.type === 'ride' ? 'Tap to get off' : 'Tap to drop')
        : (this.nearestItem!.config.promptText || 'Press G')
      const text = touch ? raw.replace(/^Press G to/, 'Tap to') : raw
      if (text !== this.lastPromptText) {
        this.promptEl.textContent = text
        this.lastPromptText = text
      }
      if (this.lastPromptClass !== '') {
        this.promptEl.className = ''
        this.lastPromptClass = ''
      }
    } else if (this.lastPromptClass !== 'hidden') {
      this.promptEl.className = 'hidden'
      this.lastPromptClass = 'hidden'
    }
  }
}
