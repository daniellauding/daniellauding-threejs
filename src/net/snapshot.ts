import * as THREE from 'three'
import type { Character } from '../character'
import type { Interactable, InteractionManager } from '../interactable'
import type { Weapon } from '../weapon'
import { camera } from '../scene'
import { cam, isAiming, isFpsMode } from '../input/keyboard'
import type { Snapshot } from './protocol'
import { mountState } from '../tps/state'
import { vehicleWorld, vehicleTag } from '../tps/vehicleSim'

/**
 * Adapter between the local player and the wire snapshot. It reads the game's
 * own state objects as they are today; when the controller exposes
 * getSnapshot()/applySnapshot(), only this file needs to change.
 */
export interface LocalRefs {
  player: { position: THREE.Vector3; velocity: THREE.Vector3; facingYaw: number; isProne: boolean }
  character: Character
  interactions: InteractionManager
  interactionState: { isSitting: boolean; isRiding: boolean; ridingItem: Interactable | null }
  weapon: Weapon
}

const _dir = new THREE.Vector3()
const r2 = (x: number) => Math.round(x * 100) / 100

export function getSnapshot(r: LocalRefs): Snapshot {
  const { player, character, interactionState, interactions, weapon } = r
  camera.getWorldDirection(_dir)
  const holding = weapon.holding
  // the rifle is raised in first person, while aiming, or just after a shot (he faces the crosshair)
  const raised = holding && (isFpsMode() || !cam.thirdPerson || isAiming() || weapon.facesCamera())
  // on a horse (X-summoned or one standing in the arena): others draw a horse under him
  // in a vehicle: its kind and how it is ('Jeep', 'Jeep smoke', 'Jeep fire'); just blown up: 'Jeep wreck'
  const boom = vehicleWorld.boom.until > performance.now() ? vehicleWorld.boom.tag : ''
  const mount = mountState.phase === 'mounted' ? (vehicleTag(vehicleWorld.driven) || 'Horse') : boom || (interactionState.isRiding
    ? interactionState.ridingItem?.config.name ?? ''
    : interactionState.isSitting ? interactions.activeItem?.config.name ?? '' : '')
  const state = character.currentState
  return {
    p: [r2(player.position.x), r2(player.position.y), r2(player.position.z)],
    v: [r2(player.velocity.x), r2(player.velocity.y), r2(player.velocity.z)],
    y: r2(player.facingYaw),
    pt: r2(Math.asin(THREE.MathUtils.clamp(_dir.y, -1, 1))),
    a: /^(idle|walk|run|jump|crouchIdle|crouchWalk|prone|emote:\/[a-z]{1,16})$/.test(state) ? state : 'idle',
    w: holding ? (raised ? 2 : 1) : 0,
    m: mount,
  }
}

/** Put the local player at a server-given spot (spawn/respawn), facing `yaw`, camera behind */
export function placePlayer(r: LocalRefs, p: [number, number, number], yaw: number) {
  r.player.position.set(p[0], p[1], p[2])
  r.player.velocity.set(0, 0, 0)
  r.player.facingYaw = yaw
  if (r.character.model) r.character.model.rotation.y = yaw
  cam.yaw = yaw + Math.PI
}
