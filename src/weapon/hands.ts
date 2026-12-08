import * as THREE from 'three'
import type { WeaponId } from './defs'

/**
 * First-person hands: two hoodie sleeves with bare hands, holding whatever is in
 * the viewmodel. They hang in the viewmodel group (so bob, sway, recoil and the
 * reload dip move them with the weapon) and use the same rifle-frame points as
 * the third-person arm IK: right hand on the grip, left hand under the forend.
 *
 * Viewmodel space: the rifle frame turned so the barrel runs along -Z, i.e. a
 * rifle-frame point (x, y, z) sits at (-z, y, x).
 */

const SKIN = 0xd8a184
const HOODIE = 0xcfcfd2
const CUFF = 0xb9b9bd

const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.75, metalness: 0, flatShading: true })
const cloth = new THREE.MeshStandardMaterial({ color: HOODIE, roughness: 0.95, metalness: 0, flatShading: true })
const cuff = new THREE.MeshStandardMaterial({ color: CUFF, roughness: 0.95, metalness: 0, flatShading: true })

const Z = new THREE.Vector3(0, 0, 1)
const _d = new THREE.Vector3()
const _w = new THREE.Vector3()
const _e = new THREE.Vector3()
const _s = new THREE.Vector3()
const _r = new THREE.Vector3()
const ZERO = new THREE.Vector3()

/** Rifle-frame point → viewmodel space */
const vmPoint = (x: number, y: number, z = 0) => new THREE.Vector3(-z, y, x)

interface Arm {
  root: THREE.Group
  hand: THREE.Group
}

/** One arm: wrist at the root's origin, the forearm along +Z towards the elbow */
function buildArm(side: 1 | -1): Arm {
  const root = new THREE.Group()
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.062, 0.42, 9, 1), cloth)
  sleeve.rotation.x = Math.PI / 2
  sleeve.position.z = 0.27
  root.add(sleeve)
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.053, 0.053, 0.05, 9, 1), cuff)
  band.rotation.x = Math.PI / 2
  band.position.z = 0.07
  root.add(band)
  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.06, 8), skin)
  wrist.rotation.x = Math.PI / 2
  wrist.position.z = 0.02
  root.add(wrist)
  const hand = new THREE.Group()
  // palm wrapped round the grip: a flattened box, fingers curled under, thumb on top
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.095, 0.05), skin)
  palm.position.set(0, -0.01, -0.035)
  hand.add(palm)
  const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.04, 0.05), skin)
  fingers.position.set(-0.03 * side, -0.045, -0.05)
  hand.add(fingers)
  const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.06), skin)
  thumb.position.set(0.035 * side, 0.03, -0.05)
  thumb.rotation.y = -0.4 * side
  hand.add(thumb)
  root.add(hand)
  root.traverse((o) => { o.castShadow = false; o.receiveShadow = false })
  return { root, hand }
}

// Where each hand closes (viewmodel space) and where its elbow is, per weapon
const GRIP = vmPoint(0.24, -0.1)
const FORE = vmPoint(-0.1, -0.075, 0.02)
const R_ELBOW = new THREE.Vector3(0.2, -0.36, 0.42)
const L_ELBOW = new THREE.Vector3(-0.42, -0.36, 0.16)
/** Left hand during a reload: down at the magazine / round the back of the tube */
const L_RELOAD: Record<WeaponId, THREE.Vector3> = {
  rail: vmPoint(0.12, -0.16),
  mg: vmPoint(0.06, -0.17),
  rl: vmPoint(0.38, 0.02),
  gr: vmPoint(0.2, -0.2),
  sn: vmPoint(0.03, -0.16),
  pi: vmPoint(0.27, -0.17),
  kn: vmPoint(0.2, -0.2),
  fi: vmPoint(0.2, -0.2),
}
/** Pistol: the left hand cups the right under the grip */
const PI_FORE = vmPoint(0.235, -0.115, 0.04)
/** Sniper: the right hand on the bolt knob while working the bolt */
const BOLT = vmPoint(0.14, 0.0, -0.08)
/** Grenade: the left hand rests low, out of the way */
const L_FREE = new THREE.Vector3(-0.16, -0.3, 0.05)
/** Fists: the left one up in a guard */
const L_GUARD = new THREE.Vector3(-0.13, -0.15, -0.12)

export class FpsHands {
  readonly group = new THREE.Group()
  private right = buildArm(1)
  private left = buildArm(-1)
  private lw = FORE.clone()
  private t = 0

  constructor() {
    this.group.name = 'fps-hands'
    this.group.add(this.right.root, this.left.root)
    this.group.visible = false
  }

  /**
   * reload: 0..1 progress (0 when not reloading); throw: 0..1 grenade throw swing;
   * bolt: 0..1 through working the sniper's bolt (0: hand on the grip); stab: 0..1 through a knife
   * stab or a punch
   */
  update(dt: number, w: WeaponId, reload: number, throwK: number, shift: THREE.Vector3 | null, bolt = 0, stab = 0) {
    this.t += dt
    const r = reload > 0 ? Math.sin(Math.min(reload, 1) * Math.PI) : 0
    // the weapon's offset on the viewmodel (rifle frame → viewmodel space)
    _s.set(shift ? -shift.z : 0, shift ? shift.y : 0, shift ? shift.x : 0)
    // right hand: on the grip (grenade: wound back and over during a throw)
    _w.copy(GRIP).add(_s)
    if (w === 'gr' && throwK > 0) _w.add(_d.set(0.02, 0.12 * Math.sin(throwK * Math.PI), -0.18 * throwK))
    if (bolt > 0) _w.lerp(_d.copy(BOLT).add(_s), Math.sin(Math.min(bolt, 1) * Math.PI))
    // the knife's handle goes forward with the stab (src/weapon/arsenal.ts moves the blade the same);
    // a punch goes further, up to the crosshair
    if (stab > 0) {
      const k = Math.sin(Math.min(stab, 1) * Math.PI)
      if (w === 'fi') { _w.z -= 0.38 * k; _w.y += 0.1 * k; _w.x -= 0.08 * k } else { _w.z -= 0.32 * k; _w.y += 0.05 * k }
    }
    place(this.right.root, _w, R_ELBOW)
    // left hand: forend, magazine during a reload, low and free with a grenade
    const free = w === 'gr' || w === 'kn' || w === 'fi'
    const want = w === 'fi' ? L_GUARD : free ? L_FREE : w === 'pi' ? PI_FORE : FORE
    _e.copy(want).add(free ? ZERO : _s).lerp(_r.copy(L_RELOAD[w]).add(_s), r)
    this.lw.lerp(_e, Math.min(1, dt * 14))
    place(this.left.root, this.lw, L_ELBOW)
  }
}

/** Wrist at `wrist`, forearm pointing back to `elbow` */
function place(root: THREE.Group, wrist: THREE.Vector3, elbow: THREE.Vector3) {
  root.position.copy(wrist)
  _d.subVectors(elbow, wrist).normalize()
  root.quaternion.setFromUnitVectors(Z, _d)
}
