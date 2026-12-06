import type * as THREE from 'three'
import type { PlayerState } from '../loop'

/**
 * The few places the game loop and the weapons look at the loaded map. Kept free
 * of the map kit itself (that is loaded on first use), so the playground pays
 * nothing: with no map loaded every hook is null or empty and nothing changes.
 */
export const mapHooks = {
  /** Per frame, after the playground's own collisions: map boxes, water, jump pads, ladders, traps */
  step: null as null | ((player: PlayerState, dt: number, ownsPosition: boolean) => void),
  /** Map meshes a shot can hit (walls, floors, props; not leaves or water) */
  hitMeshes: [] as THREE.Object3D[],
  /** Multiplayer: the server said which map the room is on (welcome.map) */
  onServerMap: null as null | ((id: string) => void),
}
