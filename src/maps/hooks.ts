import type * as THREE from 'three'
import type { PlayerState } from '../loop'
import type { BuiltMap } from './build'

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
  /**
   * Multiplayer: the server said which map the room is on (welcome.map, and the
   * `map` message when it rotates). Resolves once that map is the current one
   */
  onServerMap: null as null | ((id: string) => void | Promise<unknown>),
  /**
   * v2 underground: the floor under a world point (y = 0, or a room's floor below
   * ground). Null when the map has no underground: everything keeps y = 0
   */
  floorAt: null as null | ((x: number, y: number, z: number) => number),
  /** The loaded map (null on the playground): bots read its boxes, spawns and pickups */
  active: null as null | BuiltMap,
  /** Multiplayer: hold the map's physics for a moment (picking up the rifle on the playground) */
  paused: false,
  /**
   * Multiplayer with a server that takes map requests (features ≥ 3): /map and the Esc menu ask the
   * server (alone or as host: at once; else a vote). Returns true when it sent the request
   */
  requestMap: null as null | ((id: string) => boolean),
  /** Multiplayer on a team map: the local player's team (trap respawns use its spawns) */
  localTeam: null as null | 'a' | 'b',
}
