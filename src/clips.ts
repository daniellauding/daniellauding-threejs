import * as THREE from 'three'

/** Hips and legs: what locomotion drives while an upper-body pose (the rifle) is layered on top */
const LOWER_BONE = /^(Hips|(Left|Right)(UpLeg|Leg|Foot|ToeBase))$/

const boneOf = (track: THREE.KeyframeTrack) => track.name.slice(0, track.name.lastIndexOf('.'))

/**
 * Make every Meshy clip move the same body.
 *
 * The idle clip scales Hips (and so the whole body) by 1.177 and lifts the hips to
 * match; no other clip does, so he grew and shrank ~18 % every time he stopped or
 * started walking. No clip needs bone scale, so all scale tracks go, and a clip that
 * scaled the hips gets its hips height divided back so the feet stay on the ground.
 */
export function normalizeClip(clip: THREE.AnimationClip): THREE.AnimationClip {
  const hipsScale = clip.tracks.find((t) => t.name === 'Hips.scale')
  if (hipsScale) {
    const v = hipsScale.values
    let s = 0
    for (let i = 0; i < v.length; i += 3) s += v[i + 1]
    s /= v.length / 3
    const hipsPos = clip.tracks.find((t) => t.name === 'Hips.position')
    if (hipsPos && Math.abs(s - 1) > 0.01) {
      const p = hipsPos.values
      for (let i = 0; i < p.length; i++) p[i] /= s
    }
  }
  clip.tracks = clip.tracks.filter((t) => !t.name.endsWith('.scale'))
  return clip
}

/** The clip's hips and legs only (locomotion under an upper-body layer) */
export function lowerBodyClip(clip: THREE.AnimationClip): THREE.AnimationClip {
  return new THREE.AnimationClip(`${clip.name}:lower`, clip.duration, clip.tracks.filter((t) => LOWER_BONE.test(boneOf(t))))
}

/**
 * The clip's spine, arms and head only, for layering over locomotion.
 *
 * Upper-body poses are authored on top of their own hips: a rifle clip turns the hips
 * and counter-turns the spine. Under someone else's hips that counter-turn twists the
 * chest away, so the clip's own hips turn (relative to the rest pose) is folded into
 * the first spine bone instead – the chest keeps the pose it was authored with.
 */
export function upperBodyClip(clip: THREE.AnimationClip, restHips: THREE.Quaternion, firstSpine: string): THREE.AnimationClip {
  const tracks = clip.tracks.filter((t) => !LOWER_BONE.test(boneOf(t))).map((t) => t.clone())
  const hips = clip.tracks.find((t) => t.name === 'Hips.quaternion')
  const spine = tracks.find((t) => t.name === `${firstSpine}.quaternion`)
  if (hips && spine) {
    const restInv = restHips.clone().invert()
    const hq = new THREE.Quaternion(), sq = new THREE.Quaternion()
    const hipsAt = (time: number) => {
      // hips rotation at this time (linear search is fine: runs once per clip)
      const ts = hips.times
      let k = 0
      while (k < ts.length - 1 && ts[k + 1] <= time) k++
      const k2 = Math.min(k + 1, ts.length - 1)
      const f = k2 === k ? 0 : (time - ts[k]) / (ts[k2] - ts[k])
      const a = new THREE.Quaternion().fromArray(hips.values, k * 4)
      const b = new THREE.Quaternion().fromArray(hips.values, k2 * 4)
      return a.slerp(b, Math.min(1, Math.max(0, f)))
    }
    const out = spine.values
    for (let k = 0; k < spine.times.length; k++) {
      hq.copy(hipsAt(spine.times[k]))
      sq.fromArray(out, k * 4)
      restInv.clone().multiply(hq).multiply(sq).toArray(out, k * 4)
    }
  }
  return new THREE.AnimationClip(`${clip.name}:upper`, clip.duration, tracks)
}
