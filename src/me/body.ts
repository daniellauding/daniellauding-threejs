import * as THREE from 'three'
import type { Avatar } from './avatar'
import type { DeskCorner } from './world'
import { limitArm, rotateWorld, twoBoneIK } from './ik'
import { ARM_MAX_ELEV, TYPING } from './tuning'

const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _up = new THREE.Vector3()
const _right = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _fl = new THREE.Vector3()
const _fr = new THREE.Vector3()
const _tl = new THREE.Vector3()
const _tr = new THREE.Vector3()

/**
 * Clamp both upper arms to shoulder height (skinning stretches the hoodie above
 * that). "Up" is the torso's own up, so a leaning torso keeps its arms. When an
 * arm had to come down, the clavicle is eased back to rest too (a shrugged
 * shoulder lifts the armpit just as much).
 */
export function limitArms(av: Avatar, maxElev = ARM_MAX_ELEV) {
  av.torsoUp(_up)
  for (const s of ['Left', 'Right'] as const) {
    const arm = av.bones[`${s}Arm`]
    const fore = av.bones[`${s}ForeArm`]
    const sh = av.bones[`${s}Shoulder`]
    if (!arm || !fore) continue
    arm.getWorldPosition(_a)
    fore.getWorldPosition(_b)
    const elev = Math.asin(THREE.MathUtils.clamp(_b.sub(_a).normalize().dot(_up), -1, 1))
    if (elev <= maxElev) continue
    if (sh) {
      sh.quaternion.slerp(av.restShoulder[s], Math.min(1, (elev - maxElev) * 2))
      sh.updateMatrixWorld(true)
    }
    limitArm(arm, fore, _up, maxElev)
  }
}

/**
 * Lower the seated body by `drop` metres while the feet stay where the clip put
 * them: two-bone IK on each leg bends the knees instead of pushing the feet
 * through the floor.
 */
export function sinkIntoSeat(av: Avatar, drop: number) {
  if (drop <= 0.0005) return
  const L = [av.bones.LeftUpLeg, av.bones.LeftLeg, av.bones.LeftFoot] as const
  const R = [av.bones.RightUpLeg, av.bones.RightLeg, av.bones.RightFoot] as const
  if (!L[2] || !R[2]) return
  L[2].getWorldPosition(_fl)
  R[2].getWorldPosition(_fr)
  av.root.position.y -= drop
  av.root.updateMatrixWorld(true)
  for (const [[up, mid, end], t] of [[L, _fl], [R, _fr]] as const) {
    if (!up || !mid || !end) continue
    // pole: in front of the knee, so it keeps bending forwards
    mid.getWorldPosition(_a)
    _b.set(Math.sin(av.root.rotation.y), 0, Math.cos(av.root.rotation.y)).multiplyScalar(0.4).add(_a)
    twoBoneIK(up, mid, end, t, 1, _b)
  }
}

/**
 * Seated at the desk: hands to the keyboard with small key strokes, the right
 * hand now and then over to the mouse. Weight eases in/out.
 */
export class Typing {
  w = 0
  private mouseW = 0
  private phase = 0
  private nextMouse = 4
  private mouseUntil = -1

  update(dt: number, active: boolean, clock: number) {
    this.w += ((active ? 1 : 0) - this.w) * (1 - Math.exp(-dt * (active ? 2.2 : 5)))
    this.phase += dt
    if (active && clock > this.nextMouse && this.mouseUntil < clock) {
      this.mouseUntil = clock + rand(TYPING.mouseFor)
      this.nextMouse = this.mouseUntil + rand(TYPING.mouseEvery)
    }
    const onMouse = active && clock < this.mouseUntil
    this.mouseW += ((onMouse ? 1 : 0) - this.mouseW) * (1 - Math.exp(-dt * 5))
  }

  apply(av: Avatar, desk: DeskCorner) {
    const w = this.w
    if (w < 0.002) return
    const m = desk.group.matrixWorld
    const top = desk.tableTop
    // lean in a little so the hands reach without straight arms
    const spine = av.bones.Spine01 ?? av.bones.Spine
    if (spine) {
      const yaw = av.root.rotation.y
      _right.set(Math.cos(yaw), 0, -Math.sin(yaw))
      rotateWorld(spine, _q.setFromAxisAngle(_right, TYPING.lean * w))
    }
    // key strokes: quick alternating dips, slow drift across the keys
    const p = this.phase
    const strokeL = Math.max(0, Math.sin(p * 13.0)) ** 3 * 0.014
    const strokeR = Math.max(0, Math.sin(p * 11.3 + 1.7)) ** 3 * 0.014
    const drift = Math.sin(p * 0.9) * 0.025
    _tl.set(TYPING.left[0] + drift, top + TYPING.left[1] - strokeL, TYPING.left[2]).applyMatrix4(m)
    _tr.set(TYPING.right[0] + drift, top + TYPING.right[1] - strokeR, TYPING.right[2]).applyMatrix4(m)
    if (this.mouseW > 0.001) {
      const mx = Math.sin(p * 1.7) * 0.02
      _a.set(TYPING.mouse[0] + mx, top + TYPING.mouse[1], TYPING.mouse[2] + Math.cos(p * 1.3) * 0.015).applyMatrix4(m)
      _tr.lerp(_a, this.mouseW)
    }
    for (const [s, t] of [['Left', _tl], ['Right', _tr]] as const) {
      const up = av.bones[`${s}Arm`]
      const mid = av.bones[`${s}ForeArm`]
      const end = av.bones[`${s}Hand`]
      if (!up || !mid || !end) continue
      // elbows out and down
      mid.getWorldPosition(_a)
      _b.copy(_a).y -= 0.3
      twoBoneIK(up, mid, end, t, w, _b)
      // straight wrist, palm towards the keys
      end.quaternion.slerp(bindLocal(av, end as THREE.Bone), w * 0.85)
      end.updateMatrixWorld(true)
    }
  }

  /** Tests: put the right hand on the mouse for `sec` seconds from `clock` */
  mouseNow(clock: number, sec = 3) {
    this.mouseUntil = clock + sec
    this.nextMouse = clock + sec + 5
  }
}

/** A bone's local rotation in the bind pose (straight wrist) */
export function bindLocal(av: Avatar, bone: THREE.Bone) {
  return av.bindQ.get(bone) ?? bone.quaternion
}

function rand([a, b]: readonly [number, number]) {
  return a + Math.random() * (b - a)
}

const _fw = new THREE.Vector3()
const _rt = new THREE.Vector3()
const _t = new THREE.Vector3()

/** His own forward and right on the floor (root yaw) */
function basis(av: Avatar) {
  const yaw = av.root.rotation.y
  _fw.set(Math.sin(yaw), 0, Math.cos(yaw))
  _rt.set(-Math.cos(yaw), 0, Math.sin(yaw))
}

/**
 * Procedural wave (replaces Big_Wave_Hello, which tilts the whole torso and
 * pulls the hoodie into a wing): right forearm up beside the head, elbow at
 * shoulder height, hand swinging side to side.
 */
export function waveArm(av: Avatar, w: number, t: number) {
  if (w < 0.002) return
  const arm = av.bones.RightArm
  const fore = av.bones.RightForeArm
  const hand = av.bones.RightHand
  if (!arm || !fore || !hand) return
  basis(av)
  arm.getWorldPosition(_a)
  const swing = Math.sin(t * 2 * Math.PI * 1.9) * 0.06
  // hand up in front of the shoulder at about head height
  _t.copy(_a).addScaledVector(_rt, 0.1 + swing).addScaledVector(_fw, 0.24)
  _t.y += 0.2
  // elbow down and forwards (not out to the side: that stretches the hoodie)
  _b.copy(_a).addScaledVector(_rt, 0.12).addScaledVector(_fw, 0.25)
  _b.y -= 0.35
  twoBoneIK(arm, fore, hand, _t, w, _b)
  hand.quaternion.slerp(bindLocal(av, hand as THREE.Bone), w * 0.7)
  hand.updateMatrixWorld(true)
}

/**
 * Leaning back (replaces Sit_Hands_on_Head_Lean_Back – hands behind the head
 * lift the arms above the shoulders): spine reclines, hands rest on the thighs.
 */
export function recline(av: Avatar, w: number, amount = 0.32) {
  if (w < 0.002) return
  basis(av)
  const low = av.bones.Spine02
  if (low) {
    // rotate about his left axis by a negative angle = backwards
    _left.copy(_rt).negate()
    rotateWorld(low, _q.setFromAxisAngle(_left, -amount * w))
  }
  const hips = av.bones.Hips
  if (!hips) return
  hips.getWorldPosition(_a)
  for (const [s, side] of [['Left', -1], ['Right', 1]] as const) {
    const up = av.bones[`${s}Arm`]
    const mid = av.bones[`${s}ForeArm`]
    const end = av.bones[`${s}Hand`]
    if (!up || !mid || !end) continue
    _t.copy(_a).addScaledVector(_fw, 0.3).addScaledVector(_rt, side * 0.13)
    _t.y += 0.1
    mid.getWorldPosition(_b)
    _b.addScaledVector(_rt, side * 0.3)
    _b.y -= 0.2
    twoBoneIK(up, mid, end, _t, w, _b)
  }
}
const _left = new THREE.Vector3()
