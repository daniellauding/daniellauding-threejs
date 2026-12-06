import * as THREE from 'three'

// Procedural skateboard, built at real-world scale (meters).
// Forward = +Z (matches player.facingYaw convention). Deck top ≈ 0.11m.
export function buildSkateboard(scale = 1): THREE.Group {
  const board = new THREE.Group()
  board.name = 'Skateboard'
  // a touch larger than a real deck reads better next to the character (1.15 ≈ 0.98 m)
  board.scale.setScalar(scale)

  const deckMat = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.6, metalness: 0.05 })
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.95 })
  const truckMat = new THREE.MeshStandardMaterial({ color: 0xb8b8c0, roughness: 0.35, metalness: 0.8 })
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0xffc857, roughness: 0.4 })

  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.015, 0.6), deckMat)
  deck.position.y = 0.095
  board.add(deck)

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.004, 0.58), gripMat)
  grip.position.y = 0.105
  board.add(grip)

  // Kicktails (nose/tail angled up)
  const tailGeo = new THREE.BoxGeometry(0.21, 0.015, 0.14)
  const nose = new THREE.Mesh(tailGeo, deckMat)
  nose.position.set(0, 0.115, 0.36)
  nose.rotation.x = -0.4
  board.add(nose)
  const tail = new THREE.Mesh(tailGeo, deckMat)
  tail.position.set(0, 0.115, -0.36)
  tail.rotation.x = 0.4
  board.add(tail)

  // Trucks
  const truckGeo = new THREE.BoxGeometry(0.16, 0.045, 0.03)
  for (const z of [0.22, -0.22]) {
    const truck = new THREE.Mesh(truckGeo, truckMat)
    truck.position.set(0, 0.062, z)
    board.add(truck)
  }

  // Wheels — geometry pre-rotated so the cylinder axis lies along X (the axle),
  // letting rotation.x spin them around the axle
  const wheelGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.045, 16)
  wheelGeo.rotateZ(Math.PI / 2)
  const wheels: THREE.Mesh[] = []
  for (const z of [0.22, -0.22]) {
    for (const x of [0.085, -0.085]) {
      const wheel = new THREE.Mesh(wheelGeo, wheelMat)
      wheel.name = 'wheel'
      wheel.position.set(x, 0.03, z)
      board.add(wheel)
      wheels.push(wheel)
    }
  }
  board.userData.wheels = wheels

  return board
}
