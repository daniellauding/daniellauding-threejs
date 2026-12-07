import * as THREE from 'three'
import type { Character } from '../character'
import type { AnimationDef } from '../emotes'
import { rotateWorld, twoBoneIK } from '../me/ik'
import { buildHorse, animateHorse, SADDLE_Y, type Horse } from './horse'
import {
  mountState, motion, CARRY_TIME, MOUNT_CAST, MOUNT_SPEED, MOUNT_ACCEL, MOUNT_BRAKE, MOUNT_TURN_SLOW, MOUNT_TURN_FAST,
} from './state'
import { setCast, failCast } from './hud'
import { driveStep, launchCheck } from './vehicleSim'

/**
 * Mount (Realm Royale / WoW style): X starts a 1.2 s cast; moving, jumping, firing
 * or taking damage interrupts it. On completion a horse appears under him.
 * Mounted: faster top speed, slower acceleration, wider turns, seated pose.
 * Fire, crouch, X or damage dismounts at once and he keeps the horse's velocity
 * (in the air too).
 */

/** Rider's root (feet origin of the skinned model) above the horse's hooves */
export const RIDER_Y = SADDLE_Y - 0.62
/** First-person eye height on the horse */
export const MOUNT_EYE = SADDLE_Y + 0.86

const SIT: AnimationDef = { command: '/sit', file: 'sit.glb', loop: true }
const POP_IN = 0.28
const POP_OUT = 0.22

const UP = new THREE.Vector3(0, 1, 0)
const THIGHS = [['LeftUpLeg', -1], ['RightUpLeg', 1]] as const
const KNEES = ['LeftLeg', 'RightLeg'] as const
const ARMS = [['LeftArm', 'LeftForeArm', 'LeftHand', -1], ['RightArm', 'RightForeArm', 'RightHand', 1]] as const
const _q = new THREE.Quaternion()
const _fwd = new THREE.Vector3()
const _right = new THREE.Vector3()
const _t = new THREE.Vector3()
const _pole = new THREE.Vector3()

interface MountDeps {
  scene: THREE.Scene
  player: { position: THREE.Vector3; velocity: THREE.Vector3; facingYaw: number; isGrounded: boolean }
  character: Character
  say: (msg: string) => void
  /** Sitting on the chair or riding the skateboard */
  busy: () => boolean
}

export class MountSystem {
  horse: Horse | null = null
  private deps: MountDeps
  /** 0 → 1 pop-in scale, then 1 → 0 on dismount */
  private pop = 0
  private leaving = false
  private time = 0
  private bones: Record<string, THREE.Object3D> = {}
  /** Riding a horse placed in the arena (src/tps/stable.ts): it stays when he gets off */
  private placed: { onLeave: () => void; summoned: Horse | null } | null = null

  constructor(deps: MountDeps) {
    this.deps = deps
  }

  get mounted() { return mountState.phase === 'mounted' }
  get casting() { return mountState.phase === 'casting' }

  /** X: start the cast, cancel it, or get off */
  press() {
    if (this.mounted) { this.dismount('* Dismounted'); return }
    if (this.casting) { this.interrupt('Cancelled'); return }
    if (this.deps.busy()) { this.deps.say('* Stand up first (press G)'); return }
    if (!this.deps.player.isGrounded) { failCast('Must be on the ground'); return }
    mountState.phase = 'casting'
    mountState.castT = 0
    setCast('Summon mount', 0, MOUNT_CAST)
    // load the seated pose meanwhile
    void this.deps.character.loadEmote(SIT)
  }

  /** Moving, jumping, firing or damage during the cast */
  interrupt(reason = 'Interrupted') {
    if (!this.casting) return
    mountState.phase = 'none'
    mountState.castT = 0
    failCast(reason)
  }

  /** Per frame while casting: returns true when the cast completed this frame */
  stepCast(dt: number, moving: boolean) {
    if (!this.casting) return false
    if (moving) { this.interrupt(); return false }
    mountState.castT += dt
    setCast('Summon mount', Math.min(1, mountState.castT / MOUNT_CAST), MOUNT_CAST)
    if (mountState.castT < MOUNT_CAST) return false
    this.mount()
    return true
  }

  /** Get on at once (end of the cast, or applySnapshot) */
  mount() {
    const { player, character, scene } = this.deps
    mountState.phase = 'mounted'
    mountState.castT = 0
    mountState.heading = player.facingYaw
    mountState.speed = Math.hypot(player.velocity.x, player.velocity.z)
    motion.phase = 'mounted'
    setCast(null)
    if (!this.horse) {
      this.horse = buildHorse()
      character.model?.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones[o.name] = o })
    }
    if (!Object.keys(this.bones).length) character.model?.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones[o.name] = o })
    this.horse.root.position.set(player.position.x, player.position.y, player.position.z)
    this.horse.root.rotation.set(0, mountState.heading, 0)
    this.horse.root.scale.setScalar(0.01)
    if (!this.horse.root.parent) scene.add(this.horse.root)
    this.pop = 0
    this.leaving = false
    // seated pose (whole body; the rifle layer rests under it)
    void character.loadEmote(SIT).then(() => {
      if (!this.mounted) return
      character.playEmote(SIT)
      character.lockedEmote = true
    })
    this.deps.say(this.horse.ride ? `* Driving the ${this.horse.ride.label.toLowerCase()} (G, X, fire or crouch to get out)` : '* Mounted (X, fire or crouch to get off)')
  }

  /**
   * Get on a horse standing in the arena: the same mounted state as the summoned
   * one (no cast, no pop-in); `onLeave` runs when he gets off, the horse stays put.
   */
  mountPlaced(h: Horse, onLeave: () => void) {
    const { player, character } = this.deps
    if (this.mounted || this.casting) return
    // a summoned horse still popping out goes at once
    if (this.leaving && this.horse) { this.horse.root.removeFromParent(); this.leaving = false }
    this.placed = { onLeave, summoned: this.horse }
    if (!Object.keys(this.bones).length) character.model?.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones[o.name] = o })
    this.horse = h
    player.position.set(h.root.position.x, h.root.position.y, h.root.position.z)
    player.velocity.set(0, 0, 0)
    player.facingYaw = h.root.rotation.y
    this.mount()
    this.pop = 1
    h.root.scale.setScalar(1)
  }

  /** Off the horse; he keeps the velocity he had (mid-air too) */
  dismount(msg = '* Dismounted') {
    if (!this.mounted) return
    const { character } = this.deps
    const ride = this.horse?.ride
    if (ride && this.placed) {
      // out of a vehicle: beside the driver's door, with a little of its speed; the vehicle rolls on
      const { player } = this.deps
      // (rolled over: it tumbles to a stop in a few metres)
      this.horse?.veh?.vel.copy(player.velocity).multiplyScalar(this.horse.veh.flip ? 0.35 : 1)
      const yaw = mountState.heading
      player.position.x += Math.cos(yaw) * 1.5
      player.position.z -= Math.sin(yaw) * 1.5
      player.velocity.multiplyScalar(0.25)
      mountState.speed = 0
    }
    mountState.phase = 'none'
    motion.phase = this.deps.player.isGrounded ? 'ground' : 'air'
    motion.carryT = CARRY_TIME
    character.lockedEmote = false
    character.stopEmote()
    this.leaving = true
    if (this.placed) {
      // a placed horse stays where he got off; the summoned one comes back next time
      const { onLeave, summoned } = this.placed
      this.placed = null
      this.leaving = false
      this.horse = summoned
      onLeave()
    }
    this.deps.say(msg)
  }

  /**
   * Mounted movement: the horse turns towards the stick/keys at a limited rate
   * (wider at speed) and accelerates slowly to a higher top speed.
   */
  stepRide(dt: number, input: THREE.Vector3, amount: number) {
    const { player } = this.deps
    const ms = mountState
    // a vehicle has its own handling; the horse the MOUNT_* tuning
    const r = this.horse?.ride
    const top = r?.speed ?? MOUNT_SPEED, accel = r?.accel ?? MOUNT_ACCEL, brake = r?.brake ?? MOUNT_BRAKE
    // a vehicle flies off ramps and crests (src/tps/vehicleSim.ts): in the air the keys tilt it instead
    const veh = this.horse?.veh ? this.horse : null
    if (veh) {
      const mode = driveStep(veh, player, ms, dt, input, amount)
      if (mode === 'rolled') { this.dismount(`* The ${r!.label.toLowerCase()} rolled over`); return }
      if (mode === 'air') { player.facingYaw = ms.heading; return }
    }
    if (amount > 0.05) {
      const want = Math.atan2(input.x, input.z)
      let d = want - ms.heading
      while (d > Math.PI) d -= Math.PI * 2
      while (d < -Math.PI) d += Math.PI * 2
      const rate = THREE.MathUtils.lerp(r?.turnSlow ?? MOUNT_TURN_SLOW, r?.turnFast ?? MOUNT_TURN_FAST, Math.min(1, ms.speed / top))
      ms.heading += THREE.MathUtils.clamp(d, -rate * dt, rate * dt)
      // turning hard (more than ~100°) reins in first
      const target = top * amount * (Math.abs(d) > 1.8 ? 0.35 : 1)
      ms.speed += THREE.MathUtils.clamp(target - ms.speed, -brake * dt, accel * dt)
    } else {
      ms.speed = Math.max(0, ms.speed - brake * dt)
    }
    if (player.isGrounded) {
      player.velocity.x = Math.sin(ms.heading) * ms.speed
      player.velocity.z = Math.cos(ms.heading) * ms.speed
    }
    player.facingYaw = ms.heading
    if (veh) launchCheck(veh, player, dt)
  }

  /** Horse follows him, gait, pop in/out; then the rider's legs and hands */
  update(dt: number) {
    this.time += dt
    const h = this.horse
    if (!h || !h.root.parent) return
    const { player } = this.deps
    if (this.leaving) {
      this.pop = Math.max(0, this.pop - dt / POP_OUT)
      h.root.scale.setScalar(Math.max(0.01, this.pop))
      if (this.pop <= 0) {
        h.root.removeFromParent()
        this.leaving = false
      }
      return
    }
    this.pop = Math.min(1, this.pop + dt / POP_IN)
    // a small overshoot as it appears
    const k = this.pop
    h.root.scale.setScalar(Math.max(0.01, k < 1 ? 1 - Math.pow(1 - k, 3) + Math.sin(k * Math.PI) * 0.12 : 1))
    h.root.position.copy(player.position)
    h.root.rotation.y = mountState.heading
    const speed = Math.hypot(player.velocity.x, player.velocity.z)
    if (h.ride) { h.ride.animate(h, speed, dt); return }
    mountState.gallop += dt * (3 + speed * 0.55)
    animateHorse(h, mountState.gallop, player.isGrounded ? speed : 0, this.time)
  }

  /** Rider height above the player's feet: on the saddle, moving with the horse's bob */
  riderOffset() {
    return (this.horse?.ride?.seatY ?? RIDER_Y) + (this.horse ? this.horse.body.position.y : 0)
  }

  /**
   * After the mixer: the chair-sit clip, legs swung down and apart round the
   * horse's barrel, hands on the reins.
   */
  poseRider() {
    if (!this.mounted || !this.horse) return
    const b = this.bones
    const yaw = mountState.heading
    _fwd.set(Math.sin(yaw), 0, Math.cos(yaw))
    _right.set(-Math.cos(yaw), 0, Math.sin(yaw)) // his right
    // thighs: down from the chair's horizontal, then apart (a vehicle's seat: as on a chair)
    const seat = this.horse.ride && !this.horse.ride.straddle
    for (const [name, side] of seat ? [] : THIGHS) {
      const leg = b[name]
      if (!leg) continue
      rotateWorld(leg, _q.setFromAxisAngle(_right, 0.55))
      rotateWorld(leg, _q.setFromAxisAngle(_fwd, -0.42 * side))
    }
    for (const name of seat ? [] : KNEES) {
      const knee = b[name]
      if (knee) rotateWorld(knee, _q.setFromAxisAngle(_right, -0.35))
    }
    // hands on the reins, just ahead of the saddle horn
    const h = this.horse
    h.root.updateMatrixWorld(true)
    for (const [arm, fore, hand, side] of ARMS) {
      if (!b[arm] || !b[fore] || !b[hand]) continue
      _t.set(0.11 * -side, h.reins.y - 0.12, 0.32)
      h.body.localToWorld(_t)
      b[arm].getWorldPosition(_pole)
      _pole.addScaledVector(_right, 0.4 * side).addScaledVector(UP, -0.5).addScaledVector(_fwd, -0.2)
      twoBoneIK(b[arm], b[fore], b[hand], _t, 1, _pole)
    }
  }
}
