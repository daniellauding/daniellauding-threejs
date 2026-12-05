import * as THREE from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { prepareClips, type ClipKey } from './clips'

export const AVATAR_HEIGHT = 1.8
const PIVOT_Y = 0.9

export interface PlayOpts {
  loop?: boolean
  fade?: number
  timeScale?: number
  /** Start at this clip time (seconds) */
  at?: number
  /** Freeze on the start frame (timeScale 0) */
  freeze?: boolean
}

export type BoneName =
  | 'Hips' | 'Spine' | 'Spine01' | 'Spine02' | 'neck' | 'Head'
  | 'LeftShoulder' | 'LeftArm' | 'LeftForeArm' | 'LeftHand'
  | 'RightShoulder' | 'RightArm' | 'RightForeArm' | 'RightHand'
  | 'LeftUpLeg' | 'LeftLeg' | 'LeftFoot' | 'LeftToeBase'
  | 'RightUpLeg' | 'RightLeg' | 'RightFoot' | 'RightToeBase'

const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _q2 = new THREE.Quaternion()
const _pq = new THREE.Quaternion()
const _up = new THREE.Vector3(0, 1, 0)
const _zero = new THREE.Vector3()

/**
 * The rigged character: model, mixer and one action per logical clip.
 *
 * `root`  – moved/turned by the controller (never by animation).
 * `pivot` – child of root used for tumbling/squash while thrown; the model sits inside.
 *
 * play() fades out EVERY other action that still has weight, not only the
 * "current" one – otherwise a LoopOnce/clamped clip can linger at weight 1
 * and bend everything that follows (e.g. a crooked back after standing up).
 */
export class Avatar {
  readonly root = new THREE.Group()
  readonly pivot = new THREE.Group()
  readonly model: THREE.Object3D
  readonly mixer: THREE.AnimationMixer
  readonly actions = new Map<ClipKey, THREE.AnimationAction>()
  readonly bones: Partial<Record<BoneName, THREE.Bone>> = {}
  current: ClipKey | null = null
  /** Local bone rotations of the bind pose (straight wrists etc.) */
  readonly bindQ = new Map<THREE.Object3D, THREE.Quaternion>()

  constructor(gltf: GLTF) {
    this.model = gltf.scene
    const box = new THREE.Box3().setFromObject(this.model)
    const size = box.getSize(new THREE.Vector3())
    const k = AVATAR_HEIGHT / size.y
    const c = box.getCenter(new THREE.Vector3())
    this.model.scale.setScalar(k)
    this.model.position.set(-c.x * k, -box.min.y * k, -c.z * k)
    this.model.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh) {
        m.castShadow = true
        m.frustumCulled = false // skinned bounds don't follow the pose (thrown/lying down)
        const mat = m.material as THREE.MeshStandardMaterial
        if (mat && 'roughness' in mat) {
          mat.roughness = 0.85
          mat.metalness = 0
        }
      }
      if ((o as THREE.Bone).isBone) this.bones[o.name as BoneName] = o as THREE.Bone
    })
    // bind pose → local rotations, then back to whatever the file had
    this.model.traverse((o) => {
      const sk = (o as THREE.SkinnedMesh).isSkinnedMesh ? (o as THREE.SkinnedMesh).skeleton : null
      if (!sk || this.bindQ.size) return
      const saved = sk.bones.map((b) => b.quaternion.clone())
      sk.pose()
      for (const b of sk.bones) this.bindQ.set(b, b.quaternion.clone())
      sk.bones.forEach((b, i) => b.quaternion.copy(saved[i]))
    })
    // Pivot at belly height so a tumble rotates around the body, not the feet
    this.pivot.position.y = PIVOT_Y
    this.model.position.y -= PIVOT_Y
    this.pivot.add(this.model)
    this.root.add(this.pivot)

    this.mixer = new THREE.AnimationMixer(this.model)
    const clips = prepareClips(gltf.animations)
    for (const [key, clip] of Object.entries(clips) as [ClipKey, THREE.AnimationClip][]) {
      this.actions.set(key, this.mixer.clipAction(clip))
    }
  }

  /** Hips position (root-local, yaw 0) at the start/end of every clip */
  readonly hips = new Map<string, THREE.Vector3>()
  /** Upper spine world rotation when standing upright (idle, frame 0, root at identity) */
  readonly uprightSpine = new THREE.Quaternion()
  /** Clavicle local rotations in the idle pose (shoulders down) */
  readonly restShoulder = { Left: new THREE.Quaternion(), Right: new THREE.Quaternion() }

  /** Sample each clip's first/last frame once, before anything plays */
  sampleHips() {
    const hips = this.bones.Hips
    if (!hips) return
    this.root.position.set(0, 0, 0)
    this.root.rotation.set(0, 0, 0)
    for (const [key, a] of this.actions) {
      a.reset().setEffectiveWeight(1).play()
      const dur = a.getClip().duration
      for (const [when, time] of [['start', 0], ['end', dur - 1e-3]] as const) {
        a.time = time
        this.mixer.update(0)
        this.root.updateMatrixWorld(true)
        this.hips.set(`${key}:${when}`, hips.getWorldPosition(new THREE.Vector3()))
      }
      if (key === 'idle') {
        a.time = 0
        this.mixer.update(0)
        this.root.updateMatrixWorld(true)
        this.bones.Spine?.getWorldQuaternion(this.uprightSpine)
        if (this.bones.LeftShoulder) this.restShoulder.Left.copy(this.bones.LeftShoulder.quaternion)
        if (this.bones.RightShoulder) this.restShoulder.Right.copy(this.bones.RightShoulder.quaternion)
      }
      a.stop()
    }
  }

  /** Torso "up" in world space: how far the upper spine has turned from standing upright */
  torsoUp(out: THREE.Vector3) {
    const sp = this.bones.Spine
    if (!sp) return out.set(0, 1, 0)
    sp.getWorldQuaternion(_q)
    // delta = current * inverse(upright rotated by the root's current yaw)
    _q2.setFromAxisAngle(_up, this.root.rotation.y).multiply(this.uprightSpine).invert()
    _q.multiply(_q2)
    return out.set(0, 1, 0).applyQuaternion(_q)
  }

  hipsOf(key: ClipKey, when: 'start' | 'end' = 'start') {
    return this.hips.get(`${key}:${when}`) ?? _zero
  }

  has(key: ClipKey) {
    return this.actions.has(key)
  }

  duration(key: ClipKey) {
    return this.actions.get(key)?.getClip().duration ?? 1
  }

  /** Normalised progress 0..1 of a one-shot clip */
  progress(key: ClipKey) {
    const a = this.actions.get(key)
    if (!a) return 1
    return THREE.MathUtils.clamp(a.time / a.getClip().duration, 0, 1)
  }

  play(key: ClipKey, opts: PlayOpts = {}) {
    const next = this.actions.get(key)
    if (!next) return
    const fade = opts.fade ?? 0.3
    for (const [k, a] of this.actions) {
      if (k === key) continue
      // Fade out everything still contributing, including clamped one-shots
      if (a.enabled && a.isScheduled()) a.fadeOut(fade)
    }
    next.reset()
    next.setEffectiveTimeScale(opts.freeze ? 0 : opts.timeScale ?? 1)
    next.setEffectiveWeight(1)
    if (opts.loop === false) {
      next.setLoop(THREE.LoopOnce, 1)
      next.clampWhenFinished = true
    } else {
      next.setLoop(THREE.LoopRepeat, Infinity)
      next.clampWhenFinished = false
    }
    if (opts.at) next.time = opts.at
    next.fadeIn(fade).play()
    this.current = key
  }

  /** Sum of effective weights of all actions (≈1 once a cross-fade has settled) */
  totalWeight() {
    let w = 0
    for (const a of this.actions.values()) if (a.enabled && a.isScheduled()) w += a.getEffectiveWeight()
    return w
  }

  update(dt: number) {
    this.mixer.update(dt)
    // three disables an action when its fade-out completes; stop it as well so a
    // clamped one-shot can never creep back in
    for (const [k, a] of this.actions) {
      if (k !== this.current && !a.enabled && a.isScheduled()) a.stop()
    }
  }

  bone(name: BoneName) {
    return this.bones[name]
  }

  /** World position of a bone (call after updateMatrixWorld) */
  boneWorld(name: BoneName, out: THREE.Vector3) {
    const b = this.bones[name]
    if (!b) return out.set(0, 0, 0)
    return b.getWorldPosition(out)
  }

  /**
   * Rotate a bone by a world-space rotation `q` (applied on top of its current pose).
   * Used for procedural layers after mixer.update().
   */
  rotateBoneWorld(name: BoneName, q: THREE.Quaternion) {
    const b = this.bones[name]
    if (!b || !b.parent) return
    b.parent.getWorldQuaternion(_pq)
    b.getWorldQuaternion(_q2)
    _q.copy(q).multiply(_q2) // new world rotation
    b.quaternion.copy(_pq.invert().multiply(_q))
    b.updateMatrixWorld(true)
  }

  /**
   * Aim a bone so the direction bone→child points along `dir` (world space), with weight w.
   */
  aimBone(name: BoneName, child: BoneName, dir: THREE.Vector3, w = 1) {
    const b = this.bones[name]
    const c = this.bones[child]
    if (!b || !c) return
    b.getWorldPosition(_a)
    c.getWorldPosition(_b)
    _b.sub(_a).normalize()
    _q.setFromUnitVectors(_b, dir)
    if (w < 1) _q.slerp(_q2.identity(), 1 - w)
    this.rotateBoneWorld(name, _q)
  }

  /** Point both arms straight up (hanging pose layer) */
  armsUp(w = 1) {
    this.root.updateMatrixWorld(true)
    for (const s of ['Left', 'Right'] as const) {
      this.aimBone(`${s}Arm`, `${s}ForeArm`, _up, w)
      this.aimBone(`${s}ForeArm`, `${s}Hand`, _up, w)
    }
  }
}
