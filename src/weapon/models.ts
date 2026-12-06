import * as THREE from 'three'
import type { WeaponId } from './defs'

/**
 * Procedural low-poly weapon models in the rifle's frame (metres; barrel towards
 * -X, Y up, Z to its left), so the hold pose, the arm IK and the viewmodel that
 * fit the railgun fit these too: the grip sits near (0.24, -0.08), the forend
 * near (-0.1, -0.02). Materials are shared; nothing is built per shot.
 */

const mat = (color: number, rough = 0.55, metal = 0.35, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, flatShading: true, ...extra })

// the scene's palette: gunmetal and indigo bodies, warm orange / pink accents
const M = {
  metal: mat(0x3a3f4a, 0.45, 0.7),
  dark: mat(0x1d1a26, 0.6, 0.4),
  indigo: mat(0x2a2a5e, 0.5, 0.3),
  orange: mat(0xffa86b, 0.5, 0.1, { emissive: 0x3a1a00 }),
  pink: mat(0xff6b9d, 0.5, 0.1, { emissive: 0x330818 }),
  olive: mat(0x4f5a34, 0.7, 0.1),
  green: mat(0x6bffd6, 0.4, 0.2, { emissive: 0x0b3a30 }),
  white: mat(0xf4efe6, 0.6, 0.05),
  red: mat(0xd63a3a, 0.5, 0.05, { emissive: 0x300000 }),
  yellow: mat(0xffd84a, 0.5, 0.1, { emissive: 0x302400 }),
}

function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m)
  mesh.position.set(x, y, z)
  return mesh
}

/** A cylinder lying along X (the barrel axis) */
function tube(r: number, len: number, m: THREE.Material, x: number, y = 0, z = 0, seg = 10, r2 = r) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, len, seg), m)
  mesh.rotation.z = Math.PI / 2
  mesh.position.set(x, y, z)
  return mesh
}

function machinegun() {
  const g = new THREE.Group()
  g.add(box(0.5, 0.1, 0.07, M.metal, 0.08, 0.02)) // receiver
  g.add(box(0.14, 0.03, 0.05, M.dark, 0.0, 0.085)) // top rail
  g.add(tube(0.022, 0.3, M.dark, -0.32, 0.035)) // barrel
  g.add(tube(0.04, 0.16, M.metal, -0.24, 0.035, 0, 8)) // barrel shroud
  g.add(tube(0.03, 0.03, M.orange, -0.45, 0.035, 0, 8)) // muzzle ring
  g.add(box(0.14, 0.05, 0.075, M.dark, -0.1, -0.035)) // forend
  g.add(box(0.06, 0.14, 0.05, M.dark, 0.24, -0.08).rotateZ(-0.25)) // pistol grip
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 12), M.orange)
  drum.rotation.x = Math.PI / 2
  drum.position.set(0.06, -0.08, 0)
  g.add(drum) // drum magazine
  g.add(box(0.18, 0.08, 0.05, M.indigo, 0.42, -0.01)) // stock
  return g
}

function rocketLauncher() {
  const g = new THREE.Group()
  g.add(tube(0.075, 0.95, M.indigo, -0.07, 0.06, 0, 12)) // tube
  g.add(tube(0.085, 0.07, M.pink, -0.53, 0.06, 0, 12)) // front ring
  g.add(tube(0.085, 0.06, M.metal, 0.39, 0.06, 0, 12)) // rear ring
  g.add(box(0.06, 0.13, 0.05, M.dark, 0.24, -0.06).rotateZ(-0.2)) // grip
  g.add(box(0.05, 0.1, 0.05, M.dark, -0.1, -0.02)) // front handle
  g.add(box(0.12, 0.06, 0.03, M.metal, 0.05, 0.17)) // sight
  g.add(box(0.02, 0.04, 0.02, M.pink, -0.02, 0.21)) // sight post
  return g
}

function grenade() {
  const g = new THREE.Group()
  const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.055, 0), M.olive)
  body.position.set(0.24, -0.02, 0)
  g.add(body)
  g.add(box(0.03, 0.04, 0.03, M.metal, 0.24, 0.045)) // fuse
  g.add(box(0.05, 0.01, 0.025, M.yellow, 0.26, 0.07)) // lever
  return g
}

/** Model of a weapon in the rifle frame (railgun: none, it is the loaded GLB) */
export function buildWeaponModel(id: WeaponId): THREE.Group | null {
  const g = id === 'mg' ? machinegun() : id === 'rl' ? rocketLauncher() : id === 'gr' ? grenade() : null
  if (g) g.name = `weapon-${id}`
  return g
}

/** A flying rocket: nose towards +Z (lookAt) */
export function buildRocket() {
  const g = new THREE.Group()
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.34, 8), M.white)
  body.rotation.x = Math.PI / 2
  g.add(body)
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 8), M.pink)
  nose.rotation.x = Math.PI / 2
  nose.position.z = 0.23
  g.add(nose)
  for (let i = 0; i < 4; i++) {
    const fin = box(0.01, 0.09, 0.08, M.indigo, 0, 0, -0.14)
    const pivot = new THREE.Group()
    pivot.rotation.z = (i * Math.PI) / 2
    fin.position.y = 0.06
    pivot.add(fin)
    g.add(pivot)
  }
  return g
}

/** A thrown grenade (centre at the origin) */
export function buildGrenade() {
  const g = new THREE.Group()
  g.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.07, 0), M.olive))
  g.add(box(0.035, 0.05, 0.035, M.metal, 0, 0.07, 0))
  g.add(box(0.06, 0.012, 0.03, M.yellow, 0.02, 0.095, 0))
  return g
}

/** Medkit: white box with a red cross */
export function buildHealthPickup() {
  const g = new THREE.Group()
  g.add(box(0.42, 0.3, 0.3, M.white))
  g.add(box(0.26, 0.08, 0.31, M.red))
  g.add(box(0.08, 0.26, 0.31, M.red))
  g.add(box(0.43, 0.08, 0.08, M.red))
  return g
}

/** Ammo box: olive crate with a band in the weapon's colour */
export function buildAmmoPickup(id: WeaponId) {
  const g = new THREE.Group()
  g.add(box(0.4, 0.26, 0.28, M.olive))
  const band = id === 'mg' ? M.orange : id === 'rl' ? M.pink : M.yellow
  g.add(box(0.41, 0.07, 0.29, band))
  g.add(box(0.12, 0.04, 0.06, M.dark, 0, 0.15, 0))
  return g
}

/** Glowing ring under a pickup (shared) */
const ringGeo = new THREE.RingGeometry(0.42, 0.5, 28)
export function buildPickupBase(color: number) {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false }))
  m.rotation.x = -Math.PI / 2
  m.position.y = 0.02
  return m
}
