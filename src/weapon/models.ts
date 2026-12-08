import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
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
  wood: mat(0x6b4a33, 0.8, 0.05),
  lens: mat(0x6bc4ff, 0.15, 0.6, { emissive: 0x123a55 }),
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

/** A magazine as its own group ('<id>-mag'): the arsenal drops it out and back in on a reload */
function magazine(id: WeaponId, ...parts: THREE.Object3D[]) {
  const m = new THREE.Group()
  m.name = `${id}-mag`
  m.add(...parts)
  return m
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
  g.add(magazine('mg', drum)) // drum magazine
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

/**
 * Bolt-action sniper rifle: a long free-floating barrel with a muzzle brake, a wooden
 * stock with a cheek rest, a scope on rings, a five-round box magazine and a folded
 * bipod. The bolt (named 'sn-bolt', pivot on the barrel axis) is turned and drawn back
 * by the arsenal between shots.
 */
function sniperRifle() {
  const g = new THREE.Group()
  g.add(tube(0.016, 0.62, M.dark, -0.47, 0.035, 0, 8)) // barrel
  g.add(tube(0.026, 0.07, M.metal, -0.79, 0.035, 0, 8)) // muzzle brake
  g.add(box(0.03, 0.012, 0.06, M.dark, -0.79, 0.035)) // brake ports
  g.add(box(0.36, 0.075, 0.062, M.metal, 0.02, 0.03)) // receiver
  g.add(box(0.5, 0.06, 0.07, M.wood, -0.16, -0.01)) // fore-stock (the left hand holds it near -0.1)
  g.add(box(0.07, 0.13, 0.055, M.wood, 0.24, -0.075).rotateZ(-0.3)) // pistol grip
  g.add(box(0.3, 0.1, 0.06, M.wood, 0.42, -0.02)) // butt stock
  g.add(box(0.16, 0.035, 0.055, M.wood, 0.4, 0.045)) // cheek rest
  g.add(box(0.03, 0.13, 0.068, M.dark, 0.575, -0.025)) // butt pad
  g.add(magazine('sn',
    box(0.07, 0.09, 0.045, M.dark, 0.03, -0.075), // magazine (5)
    box(0.05, 0.012, 0.05, M.orange, 0.03, -0.122))) // magazine floor plate
  g.add(box(0.07, 0.03, 0.012, M.dark, 0.17, -0.07, 0)) // trigger guard
  // scope: tube on two rings, bigger objective at the front, a cyan lens glint at both ends
  g.add(tube(0.022, 0.34, M.dark, -0.02, 0.115, 0, 10)) // scope tube
  g.add(tube(0.024, 0.09, M.dark, -0.21, 0.115, 0, 12, 0.034)) // objective bell (radiusTop = the front, wider)
  g.add(tube(0.028, 0.06, M.dark, 0.17, 0.115, 0, 10)) // eyepiece
  g.add(tube(0.031, 0.006, M.lens, -0.258, 0.115, 0, 12)) // objective lens
  g.add(tube(0.024, 0.006, M.lens, 0.2, 0.115, 0, 10)) // eyepiece lens
  g.add(box(0.025, 0.045, 0.03, M.metal, -0.1, 0.08)) // front ring
  g.add(box(0.025, 0.045, 0.03, M.metal, 0.07, 0.08)) // rear ring
  g.add(box(0.025, 0.025, 0.03, M.orange, -0.02, 0.145)) // elevation turret
  // folded bipod under the fore-stock
  g.add(box(0.26, 0.012, 0.012, M.metal, -0.4, -0.048, 0.022))
  g.add(box(0.26, 0.012, 0.012, M.metal, -0.4, -0.048, -0.022))
  // bolt: a pivot on the bore axis with the handle sticking out on the right (−Z)
  const bolt = new THREE.Group()
  bolt.name = 'sn-bolt'
  bolt.position.set(0.12, 0.04, 0)
  bolt.add(tube(0.014, 0.1, M.metal, 0, 0, 0, 8)) // bolt body (shows when drawn back)
  const handle = box(0.014, 0.014, 0.07, M.metal, 0.02, -0.005, -0.045)
  handle.rotation.x = 0.35
  bolt.add(handle)
  const knob = new THREE.Mesh(new THREE.IcosahedronGeometry(0.016, 0), M.dark)
  knob.position.set(0.02, -0.02, -0.08)
  bolt.add(knob)
  g.add(bolt)
  return g
}

/** Pistol: slide and frame over the grip (the rifle frame's grip point), a short barrel forward */
function pistol() {
  const g = new THREE.Group()
  g.add(box(0.2, 0.042, 0.032, M.metal, 0.17, 0.0)) // slide
  g.add(box(0.03, 0.01, 0.026, M.dark, 0.255, 0.024)) // rear sight
  g.add(box(0.012, 0.012, 0.008, M.orange, 0.08, 0.026)) // front sight
  g.add(box(0.18, 0.026, 0.028, M.dark, 0.165, -0.03)) // frame
  g.add(box(0.05, 0.11, 0.03, M.indigo, 0.245, -0.09).rotateZ(-0.22)) // grip
  g.add(magazine('pi', box(0.035, 0.008, 0.024, M.orange, 0.265, -0.148).rotateZ(-0.22))) // magazine base
  g.add(box(0.045, 0.026, 0.01, M.dark, 0.2, -0.05)) // trigger guard
  g.add(tube(0.009, 0.02, M.dark, 0.064, 0.0, 0, 8)) // muzzle
  return g
}

/**
 * Knife: the handle in the right hand at the grip point, the blade forward (−X),
 * edge down. The arsenal stabs it forward between 0 and 1 (named 'kn-blade' pivot).
 */
function knife() {
  const g = new THREE.Group()
  const p = new THREE.Group()
  p.name = 'kn-blade'
  p.position.set(0.24, -0.08, 0)
  p.add(box(0.11, 0.03, 0.026, M.dark, 0.0, 0.0)) // handle
  p.add(box(0.012, 0.05, 0.04, M.metal, -0.06, 0.0)) // guard
  p.add(box(0.012, 0.02, 0.02, M.orange, 0.06, 0.0)) // pommel
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.032, 0.006), mat(0xd9dee6, 0.25, 0.9))
  blade.position.set(-0.145, 0.004, 0)
  p.add(blade)
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.04, 4), mat(0xd9dee6, 0.25, 0.9))
  tip.rotation.z = Math.PI / 2
  tip.scale.set(1, 1, 0.2)
  tip.position.set(-0.245, 0.004, 0)
  p.add(tip)
  g.add(p)
  return g
}

/** Model of a weapon in the rifle frame (railgun: none, it is the loaded GLB) */
export function buildWeaponModel(id: WeaponId): THREE.Group | null {
  const g = id === 'mg' ? machinegun() : id === 'rl' ? rocketLauncher() : id === 'gr' ? grenade() : id === 'sn' ? sniperRifle() : id === 'pi' ? pistol() : id === 'kn' ? knife() : null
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
  const band = id === 'mg' ? M.orange : id === 'rl' ? M.pink : id === 'sn' ? M.lens : M.yellow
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

const ONE_MESH = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3, flatShading: true })

/**
 * One mesh per material (or one mesh in all, with vertex colours) for a model that only spins (a pickup): the sniper rifle alone is
 * ~25 boxes and tubes, each a draw call otherwise. Transforms are baked in.
 */
export function mergeByMaterial(root: THREE.Object3D, oneMesh = false) {
  root.updateMatrixWorld(true)
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert()
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>()
  root.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh || Array.isArray(m.material)) return
    const g = m.geometry.toNonIndexed()
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld))
    let list = byMat.get(m.material)
    if (!list) byMat.set(m.material, (list = []))
    list.push(g)
  })
  const out = new THREE.Group()
  out.name = root.name
  if (oneMesh) {
    // a single draw: each part keeps its material's colour as a vertex colour
    const all: THREE.BufferGeometry[] = []
    for (const [mat, list] of byMat) {
      const c = (mat as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1)
      for (const g of list) {
        const n = g.getAttribute('position').count
        const col = new Float32Array(n * 3)
        for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3))
        all.push(g)
      }
    }
    const g = mergeGeometries(all, false)
    for (const l of all) l.dispose()
    if (g) out.add(new THREE.Mesh(g, ONE_MESH))
    return out
  }
  for (const [mat, list] of byMat) {
    const g = list.length === 1 ? list[0] : mergeGeometries(list, false)
    if (list.length > 1) for (const l of list) l.dispose()
    if (g) out.add(new THREE.Mesh(g, mat))
  }
  return out
}
