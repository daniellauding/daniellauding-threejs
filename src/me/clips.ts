import * as THREE from 'three'

/** Logical clip keys → animation names inside me.glb (Meshy rig, 18 clips). */
export const CLIP = {
  idle: 'Idle',
  walk: 'Casual_Walk',
  run: 'Run_03',
  jump: 'Regular_Jump',
  jumpRun: 'Jump_Run',
  duck: 'Squat_Stance',
  sneak: 'Sneaky_Walk',
  sit: 'Chair_Sit_Idle_M',
  work: 'Sitting_Answering_Questions',
  wave: 'Big_Wave_Hello',
  dance: 'FunnyDancing_01',
  fall: 'falling_down',
  lean: 'Sit_Hands_on_Head_Lean_Back',
  sleep: 'Sleep_on_Desk',
  sitDown: 'Stand_to_Sit_Transition_M',
  standUp: 'Sit_to_Stand_Transition_M',
  drinkSit: 'Sit_and_Drink',
  drinkStand: 'Stand_and_Drink',
  lieDown: 'Sleep_Normally',
  sideLie: 'Stand_To_Side_Lying',
  handstand: 'Handstand_Flip',
} as const

export type ClipKey = keyof typeof CLIP

/**
 * Clips whose Hips x/z and yaw are locked so only the controller moves/turns him.
 * Jumps also lose their vertical lift (physics does the height).
 */
const IN_PLACE: ClipKey[] = ['idle', 'walk', 'run', 'sneak', 'duck', 'jump', 'jumpRun', 'wave', 'dance', 'fall', 'drinkStand', 'lieDown', 'sideLie', 'handstand']
const NO_LIFT: ClipKey[] = ['jump', 'jumpRun']

const _q = new THREE.Quaternion()
const _e = new THREE.Euler(0, 0, 0, 'YXZ')

/**
 * Remove root motion from a clip in place.
 * - Hips.position x/z locked to the first key, or to a shared reference so clips
 *   with an off-centre start (wave, dance) don't pop sideways when blended.
 * - Hips yaw locked to `yaw` (radians, default the first key's yaw).
 * - Optional: clamp Hips y to the first key so jump clips don't add their own lift.
 */
export function stripRootMotion(
  clip: THREE.AnimationClip,
  opts: { lockYawTo?: number; lockXZTo?: [number, number]; noLift?: boolean } = {},
) {
  for (const tr of clip.tracks) {
    if (/(^|\.)Hips\.position$/.test(tr.name)) {
      const v = tr.values
      const x0 = opts.lockXZTo ? opts.lockXZTo[0] : v[0]
      const z0 = opts.lockXZTo ? opts.lockXZTo[1] : v[2]
      const y0 = v[1]
      for (let i = 0; i < v.length; i += 3) {
        v[i] = x0
        v[i + 2] = z0
        if (opts.noLift && v[i + 1] > y0) v[i + 1] = y0
      }
    }
    if (/(^|\.)Hips\.quaternion$/.test(tr.name)) {
      const v = tr.values
      _q.fromArray(v, 0)
      _e.setFromQuaternion(_q)
      const yaw = opts.lockYawTo ?? _e.y
      for (let i = 0; i < v.length; i += 4) {
        _q.fromArray(v, i)
        _e.setFromQuaternion(_q)
        _e.y = yaw
        _q.setFromEuler(_e)
        _q.toArray(v, i)
      }
    }
  }
  return clip
}

/** Pick the named clips out of the GLB and prepare them (root motion off where needed). */
export function prepareClips(all: THREE.AnimationClip[]): Partial<Record<ClipKey, THREE.AnimationClip>> {
  const out: Partial<Record<ClipKey, THREE.AnimationClip>> = {}
  // Shared x/z reference = Idle's first Hips key (walk/run/sneak start within ~1 cm of it)
  const idle = all.find((c) => c.name === CLIP.idle)
  const hipsPos = idle?.tracks.find((t) => /(^|\.)Hips\.position$/.test(t.name))
  const ref: [number, number] | undefined = hipsPos ? [hipsPos.values[0], hipsPos.values[2]] : undefined
  for (const key of Object.keys(CLIP) as ClipKey[]) {
    const clip = all.find((c) => c.name === CLIP[key])
    if (!clip) continue
    if (IN_PLACE.includes(key)) stripRootMotion(clip, { lockXZTo: ref, noLift: NO_LIFT.includes(key) })
    out[key] = clip
  }
  return out
}
