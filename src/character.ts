import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { type AnimationDef } from './emotes'
import { CHARACTER_HEIGHT, ROTATION_LERP_FACTOR } from './constants'
import { keepTrousersOnLegs } from './skinFix'
/** How far the prone (sleeping) clip's body sits above the floor, metres at 1.7 m height */
const PRONE_DROP = 0.96

import { normalizeClip, lowerBodyClip, upperBodyClip } from './clips'

export type AnimationState = 'idle' | 'walk' | 'run' | 'jump' | 'crouchIdle' | 'crouchWalk' | 'prone'

/** States whose legs carry an upper-body layer (the rifle); prone and emotes take the whole body */
const LAYERED_STATES = new Set(['idle', 'walk', 'run', 'jump', 'crouchIdle', 'crouchWalk'])

interface BaseEntry {
  key: string
  /** The full clip, or its legs only while an upper layer is on */
  action: THREE.AnimationAction
  w: number
  target: number
}

/** Locomotion read from the player each frame (see ANIM.md) */
export interface LocomotionInput {
  speed: number
  grounded: boolean
  crouch: boolean
  sprint: boolean
  prone: boolean
  /** Slide: the crouch pose, held still */
  slide?: boolean
  /** Mantle: the jump clip from its start */
  mantle?: boolean
  /** Walking backwards (strafe while aiming): walk/run play in reverse */
  backwards?: boolean
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
/** Speeds (m/s) at which the walk and run clips play at their own pace */
const WALK_REF = 8
const RUN_REF = 17.6
const CROUCH_REF = 4
const LOCO_STATES = ['idle', 'walk', 'run', 'crouchIdle', 'crouchWalk'] as const
/** The sit clip (loaded by src/tps at start-up) is the slide's base pose */
export const SLIDE_CLIP = 'emote:/sit'

export class Character {
  model: THREE.Object3D | null = null
  mixer: THREE.AnimationMixer | null = null
  actions: Map<string, THREE.AnimationAction> = new Map()
  currentState: string = 'idle'
  playingEmote = false
  lockedEmote = false // true = don't cancel emote on movement (sit/ride)
  private fadeDuration = 0.25
  modelOffset = new THREE.Vector3()
  private proneDrop = 0
  private loader = new GLTFLoader()
  /**
   * Base layer: every full-body state is an entry with a weight that moves linearly
   * towards its target (one fade length for a full swap). Several can be on at once:
   * idle/walk/run (and crouchIdle/crouchWalk) are blended by speed instead of swapped.
   */
  private base = new Map<string, BaseEntry>()
  /** Same entries as a flat list (iterated every frame without allocating) */
  private baseList: BaseEntry[] = []
  /** Locomotion target weights, reused every frame */
  private locoW: Record<(typeof LOCO_STATES)[number], number> = { idle: 0, walk: 0, run: 0, crouchIdle: 0, crouchWalk: 0 }
  /** Loop direction of the walk/run clips: -1 plays them backwards (backpedal while strafing) */
  private locoDir = 1
  /** Upper-body layer (rifle hold/aim): spine, arms and head from this clip, legs from locomotion */
  private upper: { key: string; action: THREE.AnimationAction } | null = null
  private layerActions = new Map<string, THREE.AnimationAction>()
  private upperOn = false
  private upperCalls = 0
  private restHips = new THREE.Quaternion()

  async load(
    scene: THREE.Scene,
    animationPaths: Record<AnimationState, string>
  ): Promise<void> {
    this.loader.setMeshoptDecoder(MeshoptDecoder)
    const idleGltf = await this.loadGLTF(this.loader, animationPaths.idle)
    this.model = idleGltf.scene

    const box = new THREE.Box3().setFromObject(this.model)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const scale = CHARACTER_HEIGHT / size.y
    this.model.scale.setScalar(scale)

    this.modelOffset.set(
      -center.x * scale,
      -box.min.y * scale,
      -center.z * scale
    )
    this.model.position.copy(this.modelOffset)

    // ?skin=orig keeps the model's own weights (to compare against the fix)
    const keepSkin = new URLSearchParams(location.search).get('skin') === 'orig'
    this.model.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true
        child.receiveShadow = true
      }
      if ((child as THREE.SkinnedMesh).isSkinnedMesh && !keepSkin) {
        const r = keepTrousersOnLegs(child as THREE.SkinnedMesh)
        console.log(`Skin: ${r.trouser} trouser vertices freed from the arms, ${r.ripped} hand–trouser triangles ripped (+${r.added} vertices)`)
      }
    })

    scene.add(this.model)
    this.restHips.copy(this.model.getObjectByName('Hips')?.quaternion ?? this.restHips)
    this.mixer = new THREE.AnimationMixer(this.model)

    // Listen for emote finish
    this.mixer.addEventListener('finished', () => {
      if (this.playingEmote) {
        this.playingEmote = false
        this.setState('idle')
      }
    })

    if (idleGltf.animations.length > 0) {
      const idleAction = this.mixer.clipAction(normalizeClip(idleGltf.animations[0]))
      this.actions.set('idle', idleAction)
      idleAction.play()
      const e: BaseEntry = { key: 'idle', action: idleAction, w: 1, target: 1 }
      this.base.set('idle', e)
      this.baseList.push(e)
    }

    const otherStates = Object.entries(animationPaths).filter(([state]) => state !== 'idle')
    const loadPromises = otherStates.map(async ([state, path]) => {
      try {
        const gltf = await this.loadGLTF(this.loader, path)
        if (gltf.animations.length > 0) {
          const action = this.mixer!.clipAction(normalizeClip(gltf.animations[0]))
          this.actions.set(state, action)
          console.log(`Animation "${state}" loaded`)
        }
      } catch (err) {
        console.warn(`Failed to load animation "${state}":`, err)
      }
    })

    await Promise.all(loadPromises)
    console.log(`Character ready with ${this.actions.size} animations`)
  }

  /**
   * Preload an emote animation from its GLB file
   */
  async loadEmote(emote: AnimationDef): Promise<void> {
    const key = `emote:${emote.command}`
    if (this.actions.has(key)) return // already loaded

    try {
      const gltf = await this.loadGLTF(this.loader, `/models/animations/${emote.file}`)
      if (gltf.animations.length > 0 && this.mixer) {
        const action = this.mixer.clipAction(normalizeClip(gltf.animations[0]))
        this.actions.set(key, action)
      }
    } catch (err) {
      console.warn(`Failed to load emote "${emote.command}":`, err)
    }
  }

  /**
   * Play an emote animation (whole body: an upper-body layer rests meanwhile)
   */
  playEmote(emote: AnimationDef) {
    const key = `emote:${emote.command}`
    const action = this.actions.get(key)
    if (!action) return

    if (emote.loop) {
      action.setLoop(THREE.LoopRepeat, Infinity)
    } else {
      action.setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
    }
    this.only(key, true)

    this.currentState = key
    this.playingEmote = true
    this.syncUpper()
  }

  /**
   * Stop current emote and return to idle
   */
  stopEmote() {
    if (!this.playingEmote) return
    this.playingEmote = false
    this.lockedEmote = false
    this.setState('idle')
  }

  setState(newState: string) {
    if (newState === this.currentState) return

    if (!this.actionFor(newState)) return
    this.only(newState)

    this.currentState = newState
    this.playingEmote = false
    this.syncUpper()
  }

  /**
   * Layer an upper-body pose (rifle hold/aim) over whatever the legs are doing, or
   * remove it (null). Only spine, arms and head come from this clip: he walks, runs,
   * crouches and jumps with his own legs instead of the clip's (rifle-hold is a
   * charge-in-place loop – played whole, it ran in place while he stood still).
   */
  async setUpperBody(def: AnimationDef | null) {
    if (!this.mixer) return
    const call = ++this.upperCalls // a later call (e.g. a quick drop) wins over this one's load
    if (!def) {
      if (!this.upper) return
      if (this.upperOn) this.upper.action.fadeOut(this.fadeDuration)
      this.upper = null
      this.upperOn = false
      this.refreshLegs()
      return
    }
    const key = `upper:${def.command}`
    if (this.upper?.key === key) return
    await this.loadEmote(def)
    const full = this.actions.get(`emote:${def.command}`)
    if (!full || !this.mixer || call !== this.upperCalls) return
    let action = this.layerActions.get(key)
    if (!action) {
      const firstSpine = this.model?.getObjectByName('Hips')?.children.find((c) => /spine/i.test(c.name))?.name ?? 'Spine02'
      action = this.mixer.clipAction(upperBodyClip(full.getClip(), this.restHips, firstSpine))
      action.setLoop(THREE.LoopRepeat, Infinity)
      this.layerActions.set(key, action)
    }
    if (this.upper) this.upper.action.fadeOut(this.fadeDuration)
    this.upper = { key, action }
    if (this.playingEmote && !this.lockedEmote) this.stopEmote() // picking up mid-dance ends the dance
    this.refreshLegs()
    this.syncUpper(true)
  }

  /** The action for a state: its full clip, or only its legs when an upper layer is on */
  private actionFor(state: string): THREE.AnimationAction | undefined {
    const full = this.actions.get(state)
    if (!full || !this.upper || !LAYERED_STATES.has(state) || !this.mixer) return full
    const key = `lower:${state}`
    let lower = this.layerActions.get(key)
    if (!lower) {
      lower = this.mixer.clipAction(lowerBodyClip(full.getClip()))
      this.layerActions.set(key, lower)
    }
    return lower
  }

  /** Swap every layered base entry between its full clip and its legs-only clip, keeping its time */
  private refreshLegs() {
    for (const e of this.baseList) {
      const next = this.actionFor(e.key)
      const prev = e.action
      if (!next || next === prev) continue
      next.reset()
      next.setLoop(prev.loop, prev.repetitions)
      next.clampWhenFinished = prev.clampWhenFinished
      next.timeScale = prev.timeScale
      next.time = prev.time
      next.play()
      next.setEffectiveWeight(e.w)
      // the old one fades out under the new (the mixer normalises the overlap)
      if (e.w > 0) prev.fadeOut(this.fadeDuration)
      else prev.stop()
      e.action = next
    }
  }

  /** The upper layer plays under layered states and rests under emotes and prone */
  private syncUpper(restart = false) {
    if (!this.upper) return
    const a = this.upper.action
    const on = LAYERED_STATES.has(this.currentState)
    if (on && (restart || !this.upperOn)) a.reset().fadeIn(this.fadeDuration).play()
    else if (!on && this.upperOn) a.fadeOut(this.fadeDuration)
    this.upperOn = on
  }

  /** The base entry for a state (created on first use), or undefined if its clip is missing */
  private entry(state: string): BaseEntry | undefined {
    let e = this.base.get(state)
    if (e) return e
    const action = this.actionFor(state)
    if (!action) return undefined
    e = { key: state, action, w: 0, target: 0 }
    if (state === 'jump') {
      action.setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
    } else if (!state.startsWith('emote:')) action.setLoop(THREE.LoopRepeat, Infinity)
    this.base.set(state, e)
    this.baseList.push(e)
    return e
  }

  /** Aim one base entry at weight t; a clip that was off starts from its beginning */
  private setTarget(state: string, t: number, restart = false) {
    const e = t > 0 ? this.entry(state) : this.base.get(state)
    if (!e) return
    if (t > 0) {
      if (restart || (e.target === 0 && e.w === 0)) e.action.reset().play()
      else if (!e.action.isScheduled()) e.action.play()
    }
    e.target = t
  }

  /** Fade to exactly one base state (emotes, jump, prone, sit) */
  private only(state: string, restart = false) {
    for (const e of this.baseList) if (e.key !== state) e.target = 0
    // jump starts over each time it comes on
    this.setTarget(state, 1, restart || (state === 'jump' && (this.base.get('jump')?.target ?? 0) === 0))
  }

  /** Move base weights towards their targets (one fade length for 0 → 1) */
  private stepBase(delta: number) {
    const step = delta / this.fadeDuration
    for (const e of this.baseList) {
      if (e.w < e.target) e.w = Math.min(e.target, e.w + step)
      else if (e.w > e.target) e.w = Math.max(e.target, e.w - step)
      if (e.w <= 0 && e.target <= 0) {
        if (e.action.isScheduled()) e.action.stop()
        continue
      }
      e.action.setEffectiveWeight(e.w)
    }
  }

  /**
   * Blended locomotion (see ANIM.md): idle → walk → run by speed, standing ↔
   * crouched, jump/mantle in the air, a held crouch pose for the slide.
   */
  updateLocomotion(p: LocomotionInput) {
    if (this.lockedEmote) return
    if (this.playingEmote && p.speed > 0.5) this.stopEmote()
    if (this.playingEmote) return

    if (p.mantle || !p.grounded) {
      if (this.currentState !== 'jump') { this.only('jump', true); this.currentState = 'jump'; this.syncUpper() }
      return
    }
    if (p.prone) { this.setState('prone'); return }
    // slide: the seated clip (legs out in front), leaned back on the ground in src/tps
    if (p.slide && this.actions.has(SLIDE_CLIP)) {
      if (this.currentState !== 'slide') {
        this.only(SLIDE_CLIP, true)
        this.currentState = 'slide'
        this.syncUpper()
      }
      return
    }

    const m = smoothstep(0.4, 2.5, p.speed)
    const r = p.sprint ? smoothstep(9, 14, p.speed) : 0
    const c = p.crouch || p.slide ? 1 : 0
    const w = this.locoW
    w.idle = (1 - c) * (1 - m)
    w.walk = (1 - c) * m * (1 - r)
    w.run = (1 - c) * m * r
    w.crouchIdle = p.slide ? 1 : c * (1 - m)
    w.crouchWalk = p.slide ? 0 : c * m
    for (const e of this.baseList) if (!(e.key in w)) e.target = 0
    let best = 'idle', bestW = -1
    for (const k of LOCO_STATES) {
      this.setTarget(k, w[k])
      if (w[k] > bestW) { bestW = w[k]; best = k }
    }
    // clip pace follows the speed so the feet slide less; backwards while strafing back
    this.locoDir = p.backwards ? -1 : 1
    const scale = this.scaleClip
    scale('walk', THREE.MathUtils.clamp(p.speed / WALK_REF, 0.6, 1.5) * this.locoDir)
    scale('run', THREE.MathUtils.clamp(p.speed / RUN_REF, 0.75, 1.4) * this.locoDir)
    scale('crouchWalk', THREE.MathUtils.clamp(p.speed / CROUCH_REF, 0.6, 1.6) * this.locoDir)
    scale('crouchIdle', p.slide ? 0.05 : 1)
    if (best !== this.currentState) {
      this.currentState = best
      this.syncUpper()
    }
  }

  private scaleClip = (k: string, s: number) => {
    const e = this.base.get(k)
    if (e) e.action.timeScale = s
  }

  /** Weight of each base state right now (for QA and the snapshot) */
  baseWeights(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const e of this.baseList) if (e.w > 0.001) out[e.key] = +e.w.toFixed(3)
    return out
  }

  updateFromMovement(speed: number, isGrounded: boolean, isCrouching: boolean, isSprinting: boolean, isProne: boolean) {
    // Locked emote (sit/ride) = never cancel from movement
    if (this.lockedEmote) return
    // Regular emote = cancel if moving
    if (this.playingEmote && speed > 0.5) {
      this.stopEmote()
    }
    if (this.playingEmote) return

    if (!isGrounded) {
      this.setState('jump')
      return
    }

    if (isProne) {
      this.setState('prone')
      return
    }

    const isMoving = speed > 0.5

    if (isCrouching) {
      this.setState(isMoving ? 'crouchWalk' : 'crouchIdle')
    } else if (isMoving && isSprinting) {
      this.setState('run')
    } else if (isMoving) {
      this.setState('walk')
    } else {
      this.setState('idle')
    }
  }

  /** Returns the uniform scale applied to the model (e.g. 1.7 / originalHeight) */
  getModelScale(): number {
    return this.model ? this.model.scale.x : 1
  }

  setPosition(x: number, y: number, z: number) {
    if (!this.model) return
    // The sleeping clip lies on a bed about a metre up: lower him onto the floor while prone
    this.proneDrop += ((this.currentState === 'prone' ? PRONE_DROP : 0) - this.proneDrop) * 0.15
    this.model.position.set(
      x + this.modelOffset.x,
      y + this.modelOffset.y - this.proneDrop,
      z + this.modelOffset.z
    )
  }

  setRotation(targetAngle: number, delta: number) {
    if (!this.model) return
    let diff = targetAngle - this.model.rotation.y
    while (diff > Math.PI) diff -= Math.PI * 2
    while (diff < -Math.PI) diff += Math.PI * 2
    this.model.rotation.y += diff * ROTATION_LERP_FACTOR * delta
  }

  update(delta: number) {
    this.stepBase(delta)
    this.mixer?.update(delta)
  }

  private loadGLTF(loader: GLTFLoader, path: string): Promise<import('three/addons/loaders/GLTFLoader.js').GLTF> {
    return new Promise((resolve, reject) => {
      loader.load(path, resolve, undefined, reject)
    })
  }
}
