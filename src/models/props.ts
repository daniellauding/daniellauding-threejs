import * as THREE from 'three'

// Small props you can pick up, carry, drop, throw and kick, at real-world size.
// Each mesh is centred on its own origin (the physics keeps the centre at half
// its height above the floor).

function prop(geo: THREE.BufferGeometry, color: number) {
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.4 }))
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

/** Ball (klot), 0.5 m across – rolls when kicked */
export const buildBall = () => prop(new THREE.SphereGeometry(0.25, 32, 24), 0x6bcfff)

/** Traffic-cone-sized cone, 0.6 m */
export const buildCone = () => prop(new THREE.ConeGeometry(0.22, 0.6, 16), 0x6bff8b)

/** Ring / doughnut lying flat, 0.56 m across */
export function buildRing() {
  const geo = new THREE.TorusGeometry(0.22, 0.07, 16, 32)
  geo.rotateX(Math.PI / 2)
  return prop(geo, 0xffb86b)
}
