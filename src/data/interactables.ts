import * as THREE from 'three'
import { type InteractableConfig } from '../interactable'
import { buildSkateboard } from '../models/skateboard'
import { buildBall, buildCone, buildRing } from '../models/props'

export interface InteractableSpawn {
  config: InteractableConfig
  spawnPosition: THREE.Vector3
}

export const INTERACTABLES: InteractableSpawn[] = [
  {
    config: {
      name: 'Chair', type: 'sit', modelPath: '/models/objects/chair.glb',
      scale: 1.0, promptText: 'Press G to sit', // 1.0m to the top of the back (an office chair)
      sitOffsetY: -0.1, // Y offset while sitting so hips align with the chair seat
    },
    spawnPosition: new THREE.Vector3(5, 0, -3),
  },
  {
    config: {
      name: 'Rifle', type: 'hold', modelPath: '/models/objects/rifle.glb',
      scale: 1.0, scaleBy: 'length', attachBone: 'RightHand', // 1.0m long rifle
      offset: new THREE.Vector3(0, 0, 0.02),
      rotationOffset: new THREE.Euler(-Math.PI / 2, 0, 0),
      promptText: 'Press G to pick up',
    },
    spawnPosition: new THREE.Vector3(-3, 0, -6),
  },
  {
    config: {
      name: 'Skateboard', type: 'ride', buildModel: () => buildSkateboard(1.15),
      speedMultiplier: 2.5,
      promptText: 'Press G to ride',
      rideHeight: 0.125, // deck top height — player stands on the board
    },
    spawnPosition: new THREE.Vector3(0, 0, -10),
  },
  // Small props: pick up (G), drop (G), throw (click), kick by walking into them
  {
    config: {
      name: 'Ball', type: 'hold', carry: true, rolls: true, buildModel: buildBall,
      attachBone: 'RightHand', offset: new THREE.Vector3(0, 0.18, 0.06),
      promptText: 'Press G to pick up', radius: 1.4,
    },
    spawnPosition: new THREE.Vector3(-7, 0, -2),
  },
  {
    config: {
      name: 'Cone', type: 'hold', carry: true, buildModel: buildCone,
      attachBone: 'RightHand', offset: new THREE.Vector3(0, 0.12, 0.05),
      promptText: 'Press G to pick up', radius: 1.4,
    },
    spawnPosition: new THREE.Vector3(3, 0, -7),
  },
  {
    config: {
      name: 'Ring', type: 'hold', carry: true, buildModel: buildRing,
      attachBone: 'RightHand', offset: new THREE.Vector3(0, 0.12, 0.05),
      promptText: 'Press G to pick up', radius: 1.4,
    },
    spawnPosition: new THREE.Vector3(-1, 0, 3),
  },
]
