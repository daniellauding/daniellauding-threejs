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

  /** Right hand is (mostly) on the mouse */
  get onMouse() {
    return this.mouseW > 0.5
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
  // a low wave: hand in front of the chest, a little below shoulder height, the
  // elbow at the side and down – the upper arm never rises (no hoodie "wing")
  _t.copy(_a).addScaledVector(_rt, 0.08 + swing).addScaledVector(_fw, 0.3)
  _t.y -= 0.04
  _b.copy(_a).addScaledVector(_rt, 0.08).addScaledVector(_fw, 0.12)
  _b.y -= 0.4
  twoBoneIK(arm, fore, hand, _t, w, _b)
  hand.quaternion.slerp(bindLocal(av, hand as THREE.Bone), w * 0.7)
  hand.updateMatrixWorld(true)
}

/**
 * Leaning back (replaces Sit_Hands_on_Head_Lean_Back – hands behind the head
 * lift the arms above the shoulders): spine reclines, hands rest on the thighs.
 */
export function recline(av: Avatar, w: number, amount = 0.32, sides: readonly ('Left' | 'Right')[] = ['Left', 'Right']) {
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
    if (!sides.includes(s)) continue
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

const _cam = new THREE.Vector3()
const _hd = new THREE.Vector3()
const _bf = new THREE.Vector3()
const _ax = new THREE.Vector3()
const _fl2 = new THREE.Vector3()
const planted: THREE.Vector3[] = []

/**
 * Stand tall (on top of Idle, which stands wide and slightly hunched):
 * hips and spine eased towards the upright bind pose, feet drawn in under
 * the hips with leg IK so they stay planted.
 */
export function standTall(av: Avatar, w: number) {
  if (w < 0.002) return
  for (const n of ['Spine02', 'Spine01', 'Spine', 'neck'] as const) {
    const b = av.bones[n]
    const q = b && av.bindQ.get(b)
    if (b && q) b.quaternion.slerp(q, w * 0.7)
  }
  av.root.updateMatrixWorld(true)
  basis(av)
  // knees: lift the body until the legs are nearly straight (feet stay on the floor)
  const lu = av.bones.LeftUpLeg, ll = av.bones.LeftLeg, lf = av.bones.LeftFoot
  if (lu && ll && lf) {
    lu.getWorldPosition(_a)
    ll.getWorldPosition(_b)
    lf.getWorldPosition(_fl2)
    const len = _a.distanceTo(_b) + _b.distanceTo(_fl2)
    const lift = Math.max(0, len * 0.97 - (_a.y - _fl2.y))
    if (lift > 0) {
      const feet = [av.bones.LeftFoot, av.bones.RightFoot].map((f) => f!.getWorldPosition(new THREE.Vector3()))
      av.root.position.y += lift * w
      av.root.updateMatrixWorld(true)
      planted.splice(0, 2, ...feet)
    } else planted.length = 0
  }
  for (const s of ['Left', 'Right'] as const) {
    const up = av.bones[`${s}UpLeg`]
    const mid = av.bones[`${s}Leg`]
    const end = av.bones[`${s}Foot`]
    if (!up || !mid || !end) continue
    up.getWorldPosition(_a)
    end.getWorldPosition(_fl2)
    if (planted.length === 2) _fl2.copy(planted[s === 'Left' ? 0 : 1])
    // foot straight under the hip joint, a touch outwards, on the floor where it was
    const side = s === 'Left' ? -1 : 1
    _t.set(_a.x, _fl2.y, _a.z).addScaledVector(_rt, side * 0.03).addScaledVector(_fw, 0.02)
    _t.lerp(_fl2, 1 - w)
    mid.getWorldPosition(_b)
    _b.addScaledVector(_fw, 0.3)
    twoBoneIK(up, mid, end, _t, 1, _b)
  }
}

/**
 * Turn neck + head towards a world point, at most `max` radians away from
 * where the body faces (split between neck and head).
 */
/**
 * Relaxed arms for the tall stance: Idle hangs the hands against the thighs
 * (reads as holding the trousers). Hands a hand's width out from the legs and
 * a little forward, elbows softly bent and pointing back-out.
 */
export function relaxArms(av: Avatar, w: number) {
  if (w < 0.002) return
  basis(av)
  av.torsoUp(_up)
  for (const s of ['Left', 'Right'] as const) {
    const up = av.bones[`${s}Arm`]
    const mid = av.bones[`${s}ForeArm`]
    const end = av.bones[`${s}Hand`]
    if (!up || !mid || !end) continue
    const side = s === 'Left' ? -1 : 1
    up.getWorldPosition(_a)
    _t.copy(_a).addScaledVector(_up, -0.5).addScaledVector(_rt, side * 0.11).addScaledVector(_fw, 0.07)
    _b.copy(_a).addScaledVector(_up, -0.28).addScaledVector(_rt, side * 0.1).addScaledVector(_fw, -0.12)
    twoBoneIK(up, mid, end, _t, w, _b)
    end.quaternion.slerp(bindLocal(av, end as THREE.Bone), w * 0.5)
    end.updateMatrixWorld(true)
  }
}

export function lookAt(av: Avatar, target: THREE.Vector3, w: number, max = Math.PI / 3) {
  if (w < 0.002) return
  const head = av.bones.Head
  const neck = av.bones.neck
  if (!head) return
  head.getWorldPosition(_hd)
  _cam.subVectors(target, _hd).normalize()
  basis(av)
  _bf.copy(_fw)
  const ang = Math.acos(THREE.MathUtils.clamp(_bf.dot(_cam), -1, 1))
  if (ang < 1e-4) return
  _ax.crossVectors(_bf, _cam).normalize()
  const a = Math.min(ang, max) * w
  if (neck) rotateWorld(neck, _q.setFromAxisAngle(_ax, a * 0.45))
  rotateWorld(head, _q.setFromAxisAngle(_ax, a * 0.55))
}

/** A small white mug like the one on the desk, for the drink clips */
export function makeMug() {
  const g = new THREE.Group()
  const mat = new THREE.MeshStandardMaterial({ color: 0xf4f2f7, roughness: 0.35 })
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.034, 0.09, 24, 1, true), mat)
  body.castShadow = true
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.034, 24), mat)
  bottom.rotation.x = Math.PI / 2
  bottom.position.y = -0.045
  const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.035, 24), new THREE.MeshStandardMaterial({ color: 0x4a2c1d, roughness: 0.2 }))
  coffee.rotation.x = -Math.PI / 2
  coffee.position.y = 0.032
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.007, 8, 16, Math.PI), mat)
  handle.rotation.z = -Math.PI / 2
  handle.position.x = 0.038
  g.add(body, bottom, coffee, handle)
  ;(body.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide
  return g
}

/**
 * Drinking: the Meshy drink clips lift the hand above the head (elbow high,
 * hoodie stretched). While the clip raises the hand, steer it to just below
 * and in front of the mouth with the elbow down instead.
 */
export function handToMouth(av: Avatar, side: 'Left' | 'Right', w: number) {
  const up = av.bones[`${side}Arm`]
  const mid = av.bones[`${side}ForeArm`]
  const end = av.bones[`${side}Hand`]
  const head = av.bones.Head
  if (!up || !mid || !end || !head || w < 0.002) return
  basis(av)
  head.getWorldPosition(_hd)
  const s = side === 'Left' ? -1 : 1
  _t.copy(_hd).addScaledVector(_fw, 0.17).addScaledVector(_rt, s * 0.05)
  _t.y -= 0.06
  up.getWorldPosition(_a)
  _b.copy(_a).addScaledVector(_rt, s * 0.15).addScaledVector(_fw, 0.1)
  _b.y -= 0.35
  twoBoneIK(up, mid, end, _t, w, _b)
}

/** How far a hand is raised towards the mouth by the clip (0 at the chest, 1 at the face) */
export function handRaise(av: Avatar, side: 'Left' | 'Right') {
  const end = av.bones[`${side}Hand`]
  const head = av.bones.Head
  if (!end || !head) return 0
  end.getWorldPosition(_a)
  head.getWorldPosition(_hd)
  return THREE.MathUtils.clamp((_a.y - (_hd.y - 0.3)) / 0.25, 0, 1)
}

/**
 * Pulling the page: both hands reach towards the camera at hip height (the
 * bottom edge of the picture) as if gripping it, elbows bent down and out.
 */
export function pullArms(av: Avatar, toward: THREE.Vector3, w: number) {
  if (w < 0.002) return
  basis(av)
  const hips = av.bones.Hips
  if (!hips) return
  hips.getWorldPosition(_a)
  for (const [s, side] of [['Left', -1], ['Right', 1]] as const) {
    const up = av.bones[`${s}Arm`]
    const mid = av.bones[`${s}ForeArm`]
    const end = av.bones[`${s}Hand`]
    if (!up || !mid || !end) continue
    _t.copy(_a).addScaledVector(toward, 0.42).addScaledVector(_rt, side * 0.2)
    _t.y += 0.05
    mid.getWorldPosition(_b)
    _b.addScaledVector(_rt, side * 0.25)
    _b.y -= 0.15
    twoBoneIK(up, mid, end, _t, w, _b)
  }
}
