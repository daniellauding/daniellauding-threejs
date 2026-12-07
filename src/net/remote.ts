import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import type { Character } from '../character'
import { normalizeClip, lowerBodyClip, upperBodyClip } from '../clips'
import { EMOTES } from '../emotes'
import { CHARACTER_HEIGHT } from '../constants'
import { camera } from '../scene'
import { twoBoneIK } from '../me/ik'
import { buildSkateboard } from '../models/skateboard'
import { buildHorse, animateHorse, type Horse } from '../tps/horse'
import { RIDER_Y } from '../tps/mount'
import { buildVehicle } from '../tps/vehicle'
import { vehicleWorld, tickVehicle, leaveWreck, groundAt } from '../tps/vehicleSim'
import type { ShotEffects } from '../weapon/effects'
import { characterDef, tintedMaterial } from './characters'
import { INTERP_DELAY_MS, type PlayerInfo, type Snapshot } from './protocol'

/**
 * Other players: one skinned clone of the base character each (shared geometry,
 * own skeleton and AnimationMixer), drawn INTERP_DELAY_MS in the past and
 * interpolated between server snapshots. Name tag, held rifle (posed with arm
 * IK like the local one), mount, invisible hit capsule for the railgun.
 */

/** States whose legs carry the rifle's upper-body layer (as in src/character.ts) */
const LAYERED = new Set(['idle', 'walk', 'run', 'jump', 'crouchIdle', 'crouchWalk'])
const FADE = 0.2
const BODY_RADIUS = 0.42
/** Beyond this many metres between two snapshots it is a teleport, not a move */
const TELEPORT = 6

// Rifle geometry, as in src/weapon/index.ts (metres on a 1 m rifle; X towards the butt)
const P_GRIP = new THREE.Vector3(0.24, -0.08, 0)
const P_FORE = new THREE.Vector3(-0.1, -0.02, 0)
const P_BUTT = new THREE.Vector3(0.5, -0.01, 0)
const W_RIGHT = new THREE.Vector3(0.06, 0.03, -0.05)
const W_LEFT = new THREE.Vector3(0.0, -0.05, 0.06)
export const P_MUZZLE = new THREE.Vector3(-0.5, 0.02, 0)
const UP = new THREE.Vector3(0, 1, 0)

const _x = new THREE.Vector3()
const _y = new THREE.Vector3()
const _z = new THREE.Vector3()
const _m = new THREE.Matrix4()
const _f = new THREE.Vector3()
const _fwd = new THREE.Vector3()
const _left = new THREE.Vector3()
const _sh = new THREE.Vector3()
const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _t = new THREE.Vector3()
const _pole = new THREE.Vector3()
const _qLow = new THREE.Quaternion()
const _qHigh = new THREE.Quaternion()
const _head = new THREE.Vector3()

function rifleQuat(f: THREE.Vector3, out: THREE.Quaternion) {
  _x.copy(f).negate()
  _y.copy(UP).addScaledVector(f, -f.dot(UP)).normalize()
  _z.crossVectors(_x, _y)
  _m.makeBasis(_x, _y, _z)
  return out.setFromRotationMatrix(_m)
}

const wrapAngle = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}

/** Builds avatars from the local character once it has loaded */
export class AvatarFactory {
  private template: THREE.Object3D
  private offset: THREE.Vector3
  private restHips: THREE.Quaternion
  private firstSpine: string
  private local: Character
  private clips = new Map<string, Promise<THREE.AnimationClip | null>>()
  private materials = new Map<string, THREE.Material>()
  private loader = new GLTFLoader()
  readonly rifle: THREE.Object3D | null
  readonly rifleScale: number

  constructor(local: Character, attached: THREE.Object3D[], rifle: THREE.Object3D | null) {
    this.local = local
    this.loader.setMeshoptDecoder(MeshoptDecoder)
    const model = local.model!
    // Held items hang on the hand bones and point back at their Interactable
    // (circular userData that clone() cannot copy): take them off while cloning
    const parents = attached.map((o) => o.parent)
    attached.forEach((o) => o.removeFromParent())
    this.template = cloneSkinned(model)
    attached.forEach((o, i) => parents[i]?.add(o))
    this.template.position.set(0, 0, 0)
    this.template.rotation.set(0, 0, 0)
    this.offset = local.modelOffset.clone()
    // the rest pose of the hips, read before any clip moved them (src/character.ts keeps it)
    this.restHips = (local as unknown as { restHips?: THREE.Quaternion }).restHips?.clone() ?? new THREE.Quaternion()
    this.firstSpine = model.getObjectByName('Hips')?.children.find((c) => /spine/i.test(c.name))?.name ?? 'Spine02'
    if (rifle) {
      const ud = rifle.userData
      rifle.userData = {}
      this.rifle = rifle.clone(true)
      rifle.userData = ud
      // weapons 2: the other weapons' models hang on the local rifle; others see the rifle itself
      this.rifle.getObjectByName('w2-holder')?.removeFromParent()
      this.rifle.traverse((o) => { o.visible = true })
      this.rifleScale = rifle.getWorldScale(new THREE.Vector3()).x
    } else {
      this.rifle = null
      this.rifleScale = 1
    }
  }

  create(characterId: string) {
    const root = new THREE.Group()
    root.name = 'remote-player'
    const model = cloneSkinned(this.template)
    model.position.copy(this.offset)
    const mat = this.materialFor(characterId)
    model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh
      if (!mesh.isMesh) return
      mesh.material = mat ?? mesh.material
      mesh.castShadow = true
      mesh.receiveShadow = true
      // remote skeletons move far from where they were cloned
      mesh.frustumCulled = false
    })
    root.add(model)
    return { root, model }
  }

  /**
   * Each variant gets its own material: never the local player's own, whose
   * colour/depth writes are switched off in first person.
   */
  materialFor(characterId: string): THREE.Material | null {
    const def = characterDef(characterId)
    const have = this.materials.get(def.id)
    if (have) return have
    let base: THREE.Material | null = null
    this.template.traverse((o) => {
      const m = (o as THREE.Mesh).material
      if (!base && m && !Array.isArray(m)) base = m
    })
    if (!base) return null
    const mat: THREE.Material = def.tint ? tintedMaterial(base, def.tint) : (base as THREE.Material).clone()
    mat.colorWrite = true
    mat.depthWrite = true
    this.materials.set(def.id, mat)
    return mat
  }

  /** A clip by animation state: the local character's (already loaded), else loaded once from its GLB */
  clip(key: string): Promise<THREE.AnimationClip | null> {
    const have = this.clips.get(key)
    if (have) return have
    const p = (async () => {
      const localAction = this.local.actions.get(key)
      if (localAction) return localAction.getClip()
      let file: string | undefined
      if (key === 'rifle') file = 'rifle-hold.glb'
      else if (key.startsWith('emote:')) file = EMOTES.find((e) => `emote:${e.command}` === key)?.file
      if (!file) return null
      try {
        const gltf = await this.loader.loadAsync(`/models/animations/${file}`)
        return gltf.animations[0] ? normalizeClip(gltf.animations[0]) : null
      } catch {
        return null
      }
    })()
    this.clips.set(key, p)
    return p
  }

  derived = new Map<string, THREE.AnimationClip>()
  lower(clip: THREE.AnimationClip) {
    const k = `lower:${clip.uuid}`
    let c = this.derived.get(k)
    if (!c) this.derived.set(k, (c = lowerBodyClip(clip)))
    return c
  }
  upper(clip: THREE.AnimationClip) {
    const k = `upper:${clip.uuid}`
    let c = this.derived.get(k)
    if (!c) this.derived.set(k, (c = upperBodyClip(clip, this.restHips, this.firstSpine)))
    return c
  }
}

interface Sample { t: number; s: Snapshot }

export class RemotePlayer {
  info: PlayerInfo
  readonly root: THREE.Group
  readonly hitbox: THREE.Mesh
  private model: THREE.Object3D
  private mixer: THREE.AnimationMixer
  private actions = new Map<string, THREE.AnimationAction>()
  private wantKey = ''
  private base: THREE.AnimationAction | null = null
  private upperAction: THREE.AnimationAction | null = null
  private upperOn = false
  private buffer: Sample[] = []
  private bones: Record<string, THREE.Object3D> = {}
  readonly rifle: THREE.Object3D | null = null
  private mount: THREE.Object3D | null = null
  private mountName = ''
  /** on a horse (summoned or placed): the horse under them, gait from their speed */
  private horse: Horse | null = null
  /** a jeep or quad he drives (src/tps/vehicle.ts), from the snapshot's mount tag */
  private vehicle: Horse | null = null
  private gait = 0
  private clock = 0
  private raise = 0
  private factory: AvatarFactory
  readonly tag: HTMLDivElement
  /** what is drawn now (interpolated) */
  readonly pos = new THREE.Vector3()
  yaw = 0
  pitch = 0
  anim = 'idle'
  weapon = 0
  speed = 0


  /** the character it is drawn as (a team colour on team maps) */
  readonly look: string

  constructor(info: PlayerInfo, factory: AvatarFactory, scene: THREE.Scene, tags: HTMLElement, look?: string) {
    this.info = info
    this.factory = factory
    this.look = look ?? info.character
    const { root, model } = factory.create(this.look)
    this.root = root
    this.model = model
    this.mixer = new THREE.AnimationMixer(model)
    model.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones[o.name] = o })
    this.hitbox = new THREE.Mesh(
      new THREE.CapsuleGeometry(BODY_RADIUS * 0.85, CHARACTER_HEIGHT - BODY_RADIUS * 1.7, 4, 8),
      new THREE.MeshBasicMaterial(),
    )
    this.hitbox.position.y = CHARACTER_HEIGHT / 2
    this.hitbox.visible = false
    this.hitbox.userData.remotePlayer = info.id
    root.add(this.hitbox)
    if (factory.rifle) {
      this.rifle = factory.rifle.clone(true)
      this.rifle.visible = false
      this.rifle.scale.setScalar(factory.rifleScale)
      scene.add(this.rifle)
    }
    root.visible = false // until the first snapshot
    scene.add(root)
    this.tag = document.createElement('div')
    this.tag.className = 'mp-tag'
    this.tag.textContent = info.name
    if (info.team) this.tag.classList.add(`team-${info.team}`)
    tags.appendChild(this.tag)

  }

  push(serverTime: number, s: Snapshot) {
    const last = this.buffer[this.buffer.length - 1]
    if (last && serverTime <= last.t) return
    if (last && Math.hypot(s.p[0] - last.s.p[0], s.p[2] - last.s.p[2]) > TELEPORT) this.buffer.length = 0
    this.buffer.push({ t: serverTime, s })
    if (this.buffer.length > 30) this.buffer.splice(0, this.buffer.length - 30)
  }

  /** Respawn: jump there now instead of sliding across the map */
  teleport(p: [number, number, number], yaw: number) {
    this.buffer.length = 0
    this.pos.set(p[0], p[1], p[2])
    this.yaw = yaw
  }

  get alive() {
    return this.info.alive
  }

  update(dt: number, renderTime: number) {
    const b = this.buffer
    if (b.length) {
      this.root.visible = true
      // the two samples around renderTime (or the newest, extrapolated a little)
      let i = b.length - 1
      while (i > 0 && b[i - 1].t > renderTime) i--
      const s1 = b[i]
      const s0 = i > 0 ? b[i - 1] : s1
      if (s1 === s0 || renderTime >= s1.t) {
        const ahead = Math.min(Math.max(renderTime - s1.t, 0), 200) / 1000
        this.pos.set(s1.s.p[0] + s1.s.v[0] * ahead, s1.s.p[1], s1.s.p[2] + s1.s.v[2] * ahead)
        this.yaw = s1.s.y
        this.pitch = s1.s.pt
      } else {
        const k = THREE.MathUtils.clamp((renderTime - s0.t) / (s1.t - s0.t), 0, 1)
        this.pos.set(
          THREE.MathUtils.lerp(s0.s.p[0], s1.s.p[0], k),
          THREE.MathUtils.lerp(s0.s.p[1], s1.s.p[1], k),
          THREE.MathUtils.lerp(s0.s.p[2], s1.s.p[2], k),
        )
        this.yaw = s0.s.y + wrapAngle(s1.s.y - s0.s.y) * k
        this.pitch = THREE.MathUtils.lerp(s0.s.pt, s1.s.pt, k)
      }
      const cur = s1.s
      this.speed = Math.hypot(cur.v[0], cur.v[2])
      this.weapon = cur.w
      this.anim = this.info.alive ? cur.a : 'prone'
      this.setMount(cur.m)
      // drop samples we will never interpolate from again
      while (b.length > 2 && b[1].t < renderTime - 1000) b.shift()
    }

    this.root.position.copy(this.pos)
    this.model.rotation.y = this.yaw
    if (this.horse) {
      this.clock += dt
      this.gait += dt * (3 + this.speed * 0.55)
      this.horse.root.position.copy(this.pos)
      this.horse.root.rotation.y = this.yaw
      animateHorse(this.horse, this.gait, this.pos.y < 0.05 ? this.speed : 0, this.clock)
      // up on the saddle
      this.root.position.y += RIDER_Y + this.horse.body.position.y
    } else if (this.vehicle) {
      const v = this.vehicle
      const s = v.veh!
      v.root.position.copy(this.pos)
      v.root.rotation.y = this.yaw
      // in the air: the nose follows the climb or the fall
      const vy = this.buffer.length ? this.buffer[this.buffer.length - 1].s.v[1] : 0
      s.air = this.pos.y > groundAt(this.pos.x, this.pos.y, this.pos.z) + 0.3
      if (s.air) s.pitch = -Math.atan2(vy, Math.max(this.speed, 4)) * 0.6
      v.ride!.animate(v, this.speed, dt)
      tickVehicle(v, dt)
      this.root.position.y += v.ride!.seatY + v.body.position.y
    } else if (this.mount) {
      this.mount.position.set(this.pos.x, Math.max(this.pos.y - 0.125, 0), this.pos.z)
      this.mount.rotation.set(0, this.yaw, 0)
    }
    // rifle held under a layered state: legs from the state, upper body from the rifle clip
    const layered = this.weapon > 0 && LAYERED.has(this.anim) && this.info.alive && !this.horse && !this.vehicle
    const key = `${this.anim}${layered ? ':lower' : ''}`
    if (key !== this.wantKey) {
      this.wantKey = key
      void this.play(this.anim, layered, key)
    }
    this.syncUpper(layered)
    this.mixer.update(dt)
    this.poseRifle(dt)
  }

  private async play(state: string, layered: boolean, key: string) {
    const clip = await this.factory.clip(state)
    if (!clip || this.wantKey !== key) return // unknown state, or a newer one won meanwhile
    let action = this.actions.get(key)
    if (!action) {
      action = this.mixer.clipAction(layered ? this.factory.lower(clip) : clip)
      this.actions.set(key, action)
    }
    if (state === 'jump' || (state.startsWith('emote:') && !EMOTES.find((e) => `emote:${e.command}` === state)?.loop)) {
      action.setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
    } else action.setLoop(THREE.LoopRepeat, Infinity)
    if (this.base && this.base !== action) this.base.fadeOut(FADE)
    action.reset().fadeIn(FADE).play()
    this.base = action
  }

  /** The rifle's upper-body layer */
  private syncUpper(want: boolean) {
    if (want === this.upperOn) return
    this.upperOn = want
    if (want) {
      void this.factory.clip('rifle').then((clip) => {
        if (!clip || !this.upperOn) return
        this.upperAction ??= this.mixer.clipAction(this.factory.upper(clip))
        this.upperAction.setLoop(THREE.LoopRepeat, Infinity)
        this.upperAction.reset().fadeIn(FADE).play()
      })
    } else this.upperAction?.fadeOut(FADE)
  }

  private setMount(name: string) {
    if (name === this.mountName) return
    this.mountName = name
    // a vehicle: 'Jeep', 'Jeep smoke', 'Jeep fire'; 'Jeep wreck' when the one he drove blew up
    const vm = /^(Jeep|Quad)(?: (smoke|fire|wreck))?$/.exec(name)
    const kind = vm ? (vm[1] === 'Jeep' ? 'jeep' : 'quad') : null
    if (this.vehicle && (!kind || this.vehicle.veh!.kind !== kind || vm![2] === 'wreck')) {
      const v = this.vehicle
      this.vehicle = null
      vehicleWorld.remote.delete(v)
      if (vm?.[2] === 'wreck' && v.veh!.kind === kind) leaveWreck(v)
      else v.root.removeFromParent()
    }
    if (kind && vm![2] !== 'wreck') {
      if (!this.vehicle) {
        this.vehicle = buildVehicle(kind)
        this.root.parent?.add(this.vehicle.root)
        vehicleWorld.remote.add(this.vehicle)
      }
      // how it looks is all the tag says: smoking under half, burning under a quarter
      const s = this.vehicle.veh!
      s.hp = s.max * (vm![2] === 'fire' ? 0.2 : vm![2] === 'smoke' ? 0.4 : 1)
      s.burning = vm![2] === 'fire'
    }
    if (this.mount) { this.mount.removeFromParent(); this.mount = null }
    if (this.horse) { this.horse.root.removeFromParent(); this.horse = null }
    if (name === 'Horse') {
      this.horse = buildHorse()
      this.root.parent?.add(this.horse.root)
      return
    }
    // Skateboard: a board under the feet. Other mounts (seats, future vehicles): the
    // rider's own pose shows it; add their models here.
    if (name === 'Skateboard') {
      this.mount = buildSkateboard(1.15)
      this.root.parent?.add(this.mount)
    }
  }

  /** Rifle in world space from the body, both hands on it (two-bone IK) */
  private poseRifle(dt: number) {
    const r = this.rifle
    if (!r) return
    // on a horse the rifle is holstered
    const holding = this.weapon > 0 && this.info.alive && this.root.visible && !this.horse && !this.vehicle
    r.visible = holding
    const bb = this.bones
    if (!holding || !bb.RightArm || !bb.RightHand || !bb.LeftArm) return
    this.raise += ((this.weapon === 2 ? 1 : 0) - this.raise) * Math.min(1, dt * 12)
    const k = this.raise * this.raise * (3 - 2 * this.raise)
    this.root.updateMatrixWorld(true)
    const yaw = this.yaw
    _fwd.set(Math.sin(yaw), 0, Math.cos(yaw))
    _left.set(Math.cos(yaw), 0, -Math.sin(yaw))
    bb.RightArm.getWorldPosition(_sh)
    const pitch = THREE.MathUtils.clamp(this.pitch, -1, 1)
    _f.copy(_fwd).multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch))
    rifleQuat(_f, _qHigh)
    const ly = yaw + 0.45
    _f.set(Math.sin(ly) * Math.cos(-0.42), Math.sin(-0.42), Math.cos(ly) * Math.cos(-0.42))
    rifleQuat(_f, _qLow)
    r.quaternion.slerpQuaternions(_qLow, _qHigh, k)
    const q = r.quaternion
    _a.copy(_sh).addScaledVector(_left, 0.07).addScaledVector(_fwd, 0.05).addScaledVector(UP, -0.05)
    _a.sub(_b.copy(P_BUTT).applyQuaternion(q))
    r.position.copy(_sh).addScaledVector(_left, 0.14).addScaledVector(_fwd, 0.25).addScaledVector(UP, -0.36)
    r.position.sub(_b.copy(P_GRIP).applyQuaternion(q)).lerp(_a, k)

    _t.copy(P_GRIP).add(W_RIGHT).applyQuaternion(q).add(r.position)
    _pole.copy(_sh).addScaledVector(_left, -0.5).addScaledVector(UP, -0.6).addScaledVector(_fwd, -0.1)
    if (bb.RightForeArm) twoBoneIK(bb.RightArm, bb.RightForeArm, bb.RightHand, _t, 1, _pole)
    if (bb.LeftForeArm && bb.LeftHand) {
      _t.copy(P_FORE).setX(THREE.MathUtils.lerp(-0.03, P_FORE.x, k)).add(W_LEFT).applyQuaternion(q).add(r.position)
      bb.LeftArm.getWorldPosition(_pole).addScaledVector(_left, 0.5).addScaledVector(UP, -0.6)
      twoBoneIK(bb.LeftArm, bb.LeftForeArm, bb.LeftHand, _t, 1, _pole)
    }
  }

  /** World position of the muzzle (for beams), or chest height when no rifle is shown */
  muzzle(out: THREE.Vector3) {
    if (this.rifle?.visible) {
      this.rifle.updateWorldMatrix(true, false)
      return out.copy(P_MUZZLE).divideScalar(this.factory.rifleScale).applyMatrix4(this.rifle.matrixWorld)
    }
    return out.copy(this.pos).setY(this.pos.y + 1.35)
  }

  /** Name tag over the head (DOM; textContent only) */
  updateTag(w: number, h: number) {
    _head.copy(this.pos)
    _head.y += CHARACTER_HEIGHT + 0.35
    const d = camera.position.distanceTo(_head)
    _head.project(camera)
    const show = this.root.visible && _head.z < 1 && d < 70 && Math.abs(_head.x) < 1.1 && Math.abs(_head.y) < 1.1
    this.tag.style.display = show ? '' : 'none'
    if (!show) return
    this.tag.style.transform = `translate(-50%, -100%) translate(${((_head.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-_head.y * 0.5 + 0.5) * h).toFixed(1)}px)`
    this.tag.classList.toggle('dead', !this.info.alive)
  }

  /** The room's host or an admin: a crown on the tag */
  setCrown(on: boolean) {
    this.tag.classList.toggle('host', on)
  }

  rename(name: string) {
    this.info.name = name
    this.tag.textContent = name
  }

  dispose() {
    this.mixer.stopAllAction()
    this.root.removeFromParent()
    this.rifle?.removeFromParent()
    this.mount?.removeFromParent()
    this.horse?.root.removeFromParent()
    if (this.vehicle) { this.vehicle.root.removeFromParent(); vehicleWorld.remote.delete(this.vehicle) }
    this.hitbox.geometry.dispose()
    ;(this.hitbox.material as THREE.Material).dispose()
    this.tag.remove()
  }
}

/** All remote players, keyed by connection id */
export class RemotePlayers {
  readonly map = new Map<string, RemotePlayer>()
  private factory: AvatarFactory
  private scene: THREE.Scene
  private effects: ShotEffects
  private tags: HTMLElement
  /** server clock minus performance.now(), smoothed */
  private clockOffset: number | null = null

  constructor(factory: AvatarFactory, scene: THREE.Scene, effects: ShotEffects, tags: HTMLElement) {
    this.factory = factory
    this.scene = scene
    this.effects = effects
    this.tags = tags
  }

  /** look: draw them as another character (team colours); default their own */
  add(info: PlayerInfo, look?: string) {
    if (info.spectator || this.map.has(info.id)) return
    this.map.set(info.id, new RemotePlayer(info, this.factory, this.scene, this.tags, look))
  }

  /** Team maps: draw a player in another look (rebuilt; it reappears with the next snapshot) */
  restyle(info: PlayerInfo, look: string) {
    const r = this.map.get(info.id)
    if (r && r.look === look && r.tag.classList.contains(`team-${info.team}`) === !!info.team) return
    const at = r ? { p: r.pos.toArray() as [number, number, number], yaw: r.yaw } : null
    this.remove(info.id)
    this.add(info, look)
    if (at && r?.root.visible) this.map.get(info.id)?.teleport(at.p, at.yaw)
  }

  remove(id: string) {
    this.map.get(id)?.dispose()
    this.map.delete(id)
  }

  clear() {
    for (const id of [...this.map.keys()]) this.remove(id)
  }

  state(serverTime: number, list: Array<[string, Snapshot]>, selfId: string) {
    const sample = serverTime - performance.now()
    // track the server clock: follow it down at once (less lag), up slowly (jitter)
    if (this.clockOffset === null || sample < this.clockOffset) this.clockOffset = sample
    else this.clockOffset += (sample - this.clockOffset) * 0.02
    for (const [id, s] of list) if (id !== selfId) this.map.get(id)?.push(serverTime, s)
  }

  update(dt: number) {
    const renderTime = performance.now() + (this.clockOffset ?? 0) - INTERP_DELAY_MS
    const w = window.innerWidth
    const h = window.innerHeight
    for (const r of this.map.values()) {
      r.update(dt, renderTime)
      r.updateTag(w, h)
    }
  }

  /** A remote player's railgun beam */
  shot(id: string, o: number[], e: number[]) {
    const from = _a.fromArray(o)
    const to = _b.fromArray(e)
    const r = this.map.get(id)
    // start at their drawn muzzle when it is close to where they fired from
    if (r?.rifle) {
      const m = r.muzzle(_t)
      if (m.distanceTo(from) < 2.5) from.copy(m)
    }
    this.effects.muzzle(from)
    this.effects.beam(from, to)
    _f.subVectors(from, to).normalize()
    this.effects.impact(to, _f, null)
  }

  /** Hit capsules of everyone alive (for the local railgun) */
  collectHitboxes(list: THREE.Object3D[]) {
    for (const r of this.map.values()) if (r.alive && r.root.visible) list.push(r.hitbox)
  }

  byHitbox(obj: THREE.Object3D): RemotePlayer | undefined {
    const id = obj.userData.remotePlayer as string | undefined
    return id ? this.map.get(id) : undefined
  }

  /**
   * Push the local player out of other players (capsule vs capsule on the floor
   * plane). `prev` is where the player was last frame: the push goes back to that
   * side, so a long step at a low frame rate cannot tunnel through someone.
   */
  collide(pos: THREE.Vector3, vel: THREE.Vector3, prev: THREE.Vector3) {
    const min = BODY_RADIUS * 2
    // whoever walks into someone is the one stopped: standing still, nobody shoves you
    // (their own client blocks them), so nobody can be pushed around the map
    const step2 = prev.distanceToSquared(pos)
    if (step2 < 1e-6) return
    // a jump of metres in one frame is a teleport (spawn), not a step
    const from = step2 > 9 ? pos : prev
    for (const r of this.map.values()) {
      if (!r.alive || !r.root.visible) continue
      if (Math.abs(pos.y - r.pos.y) > CHARACTER_HEIGHT * 0.9) continue
      // closest point of this frame's step to the other player
      const sx = pos.x - from.x
      const sz = pos.z - from.z
      const len2 = sx * sx + sz * sz
      const t = len2 > 1e-8 ? THREE.MathUtils.clamp(((r.pos.x - from.x) * sx + (r.pos.z - from.z) * sz) / len2, 0, 1) : 1
      const cx = from.x + sx * t - r.pos.x
      const cz = from.z + sz * t - r.pos.z
      if (Math.hypot(cx, cz) >= min) continue
      // out on the side we came from
      const ox = from.x - r.pos.x
      const oz = from.z - r.pos.z
      const od = Math.hypot(ox, oz)
      const nx = od > 1e-4 ? ox / od : 1
      const nz = od > 1e-4 ? oz / od : 0
      const along = (pos.x - r.pos.x) * nx + (pos.z - r.pos.z) * nz
      if (along >= min) continue
      pos.x += nx * (min - along)
      pos.z += nz * (min - along)
      // no velocity into the other player
      const into = vel.x * nx + vel.z * nz
      if (into < 0) { vel.x -= into * nx; vel.z -= into * nz }
    }
  }
}
