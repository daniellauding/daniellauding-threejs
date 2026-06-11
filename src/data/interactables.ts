import * as THREE from 'three'
import { type InteractableConfig } from '../interactable'
import { buildSkateboard } from '../models/skateboard'

export interface InteractableSpawn {
  config: InteractableConfig
  spawnPosition: THREE.Vector3
}

export const INTERACTABLES: InteractableSpawn[] = [
  {
    config: {
      name: 'Chair', type: 'sit', modelPath: '/models/objects/chair.glb',
      scale: 1.5, promptText: 'Press G to sit', // 1.5m total chair height
      sitOffsetY: -0.1, // Y offset while sitting so hips align with the chair seat
    },
    spawnPosition: new THREE.Vector3(5, 0, -3),
  },
  {
    config: {
      name: 'Rifle', type: 'hold', modelPath: '/models/objects/rifle.glb',
      scale: 1.0, attachBone: 'RightHand', // 1.0m long rifle
      offset: new THREE.Vector3(0, 0, 0.02),
      rotationOffset: new THREE.Euler(-Math.PI / 2, 0, 0),
      promptText: 'Press G to pick up',
    },
    spawnPosition: new THREE.Vector3(-3, 0, -6),
  },
  {
    config: {
      name: 'Skateboard', type: 'ride', buildModel: buildSkateboard,
      speedMultiplier: 2.5,
      promptText: 'Press G to ride',
      rideHeight: 0.11, // deck top height — player stands on the board
    },
    spawnPosition: new THREE.Vector3(0, 0, -10),
  },
]
