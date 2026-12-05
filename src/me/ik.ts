import * as THREE from 'three'

const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _c = new THREE.Vector3()
const _t = new THREE.Vector3()
const _ac = new THREE.Vector3()
const _ab = new THREE.Vector3()
const _at = new THREE.Vector3()
const _ba = new THREE.Vector3()
const _bc = new THREE.Vector3()
const _ax0 = new THREE.Vector3()
const _ax1 = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _pq = new THREE.Quaternion()
const _wq = new THREE.Quaternion()

/** Rotate a bone by a world-space rotation on top of its current pose */
export function rotateWorld(b: THREE.Object3D, q: THREE.Quaternion) {
  if (!b.parent) return
  b.parent.getWorldQuaternion(_pq)
  b.getWorldQuaternion(_wq)
  _wq.premultiply(q)
  b.quaternion.copy(_pq.invert().multiply(_wq))
  b.updateMatrixWorld(true)
}

const acosC = (x: number) => Math.acos(THREE.MathUtils.clamp(x, -1, 1))

/**
 * Two-bone IK (upper → mid → end), world space, blended by w.
 * The mid joint (elbow/knee) is placed in the plane towards `pole` (default: where
 * it is now, so the bend keeps its side), then each bone is swung onto its new
 * direction with the smallest rotation. Robust when the limb hangs straight.
 */
export function twoBoneIK(
  upper: THREE.Object3D,
  mid: THREE.Object3D,
  end: THREE.Object3D,
  target: THREE.Vector3,
  w = 1,
  pole?: THREE.Vector3,
) {
  if (w <= 0.001) return
  upper.getWorldPosition(_a)
  mid.getWorldPosition(_b)
  end.getWorldPosition(_c)
  _t.copy(_c).lerp(target, w)
  const lab = _b.distanceTo(_a)
  const lbc = _c.distanceTo(_b)
  _at.subVectors(_t, _a)
  const dist = THREE.MathUtils.clamp(_at.length(), Math.abs(lab - lbc) + 0.002, lab + lbc - 0.002)
  _at.normalize()
  // bend direction: pole (or the current mid joint) minus its part along a→t
  _ax0.copy(pole ?? _b).sub(_a)
  _ax0.addScaledVector(_at, -_ax0.dot(_at))
  if (_ax0.lengthSq() < 1e-8) {
    _ax0.subVectors(_b, _a).addScaledVector(_at, -_ab.subVectors(_b, _a).dot(_at))
    if (_ax0.lengthSq() < 1e-8) _ax0.set(0, 1, 0).addScaledVector(_at, -_at.y)
  }
  _ax0.normalize()
  const cosA = acosC((lab * lab + dist * dist - lbc * lbc) / (2 * lab * dist))
  // desired mid joint
  _ax1.copy(_a).addScaledVector(_at, Math.cos(cosA) * lab).addScaledVector(_ax0, Math.sin(cosA) * lab)
  // swing the upper bone onto a → newMid
  _ab.subVectors(_b, _a).normalize()
  _ac.subVectors(_ax1, _a).normalize()
  rotateWorld(upper, _q.setFromUnitVectors(_ab, _ac))
  // then the mid bone onto newMid → target
  mid.getWorldPosition(_b)
  end.getWorldPosition(_c)
  _bc.subVectors(_c, _b).normalize()
  _ba.subVectors(_t, _b).normalize()
  rotateWorld(mid, _q.setFromUnitVectors(_bc, _ba))
}

/**
 * Keep an upper arm at or below `maxElev` radians above the plane perpendicular
 * to the spine (0 = arm straight out to the side). The hoodie is skinned so that
 * lifting the arm higher stretches the armpit into a "wing".
 */
export function limitArm(
  arm: THREE.Object3D,
  fore: THREE.Object3D,
  spineUp: THREE.Vector3,
  maxElev: number,
) {
  arm.getWorldPosition(_a)
  fore.getWorldPosition(_b)
  _ab.subVectors(_b, _a).normalize()
  const elev = Math.asin(THREE.MathUtils.clamp(_ab.dot(spineUp), -1, 1))
  if (elev <= maxElev) return 0
  _ax0.crossVectors(_ab, spineUp)
  if (_ax0.lengthSq() < 1e-8) _ax0.set(1, 0, 0)
  _ax0.normalize()
  // rotating around (dir × up) by a negative angle lowers the arm
  rotateWorld(arm, _q.setFromAxisAngle(_ax0, -(elev - maxElev)))
  return elev - maxElev
}
