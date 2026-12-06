import { cam, isAiming, isFpsMode } from '../input/keyboard'
import type { PlayerState } from '../loop'
import type { Character } from '../character'
import type { Weapon } from '../weapon'
import type { MountSystem } from './mount'
import { motion, mountState, type MovePhase, type MountPhase } from './state'

/**
 * Plain, JSON-safe picture of the player's movement state – what a multiplayer
 * layer would send each tick and apply to a remote avatar. No networking here.
 */
export interface PlayerSnapshot {
  /** ms since page load (performance.now) */
  t: number
  position: [number, number, number]
  velocity: [number, number, number]
  /** body facing (radians, 0 = +z) */
  yaw: number
  /** camera/aim yaw and pitch (radians) */
  aimYaw: number
  pitch: number
  grounded: boolean
  stance: 'stand' | 'crouch' | 'prone'
  phase: MovePhase
  sprinting: boolean
  stamina: number
  /** dominant base animation state and the blend weights */
  anim: string
  animWeights: Record<string, number>
  mount: { phase: MountPhase; castT: number; heading: number; speed: number }
  weapon: { held: boolean; ammo: number; reloading: boolean; aiming: boolean }
  view: 'third' | 'first'
}

interface SnapDeps {
  player: PlayerState
  character: Character
  weapon: Weapon
  mount: MountSystem
}

let deps: SnapDeps | null = null
export function initSnapshot(d: SnapDeps) {
  deps = d
}

const r3 = (v: number) => Math.round(v * 1000) / 1000

export function getSnapshot(): PlayerSnapshot | null {
  if (!deps) return null
  const { player, character, weapon } = deps
  return {
    t: Math.round(performance.now()),
    position: [r3(player.position.x), r3(player.position.y), r3(player.position.z)],
    velocity: [r3(player.velocity.x), r3(player.velocity.y), r3(player.velocity.z)],
    yaw: r3(player.facingYaw),
    aimYaw: r3(cam.yaw + Math.PI),
    pitch: r3(cam.pitch),
    grounded: player.isGrounded,
    stance: player.isProne ? 'prone' : player.isCrouching ? 'crouch' : 'stand',
    phase: motion.phase,
    sprinting: player.isSprinting,
    stamina: r3(motion.stamina),
    anim: character.currentState,
    animWeights: character.baseWeights(),
    mount: { phase: mountState.phase, castT: r3(mountState.castT), heading: r3(mountState.heading), speed: r3(mountState.speed) },
    weapon: { held: weapon.holding, ammo: weapon.ammo, reloading: weapon.reloading, aiming: weapon.holding && isAiming() },
    view: isFpsMode() || !cam.thirdPerson ? 'first' : 'third',
  }
}

/**
 * Apply a snapshot to the local player (a remote avatar would use the same
 * fields). Movement state, stance and mount follow; the camera and the weapon's
 * held/aim state are left to their owners.
 */
export function applySnapshot(s: PlayerSnapshot) {
  if (!deps) return
  const { player, mount } = deps
  player.position.set(s.position[0], s.position[1], s.position[2])
  player.velocity.set(s.velocity[0], s.velocity[1], s.velocity[2])
  player.facingYaw = s.yaw
  player.isGrounded = s.grounded
  player.isProne = s.stance === 'prone'
  motion.crouchToggle = s.stance === 'crouch'
  motion.stamina = s.stamina
  if (s.phase === 'slide' || s.phase === 'ground' || s.phase === 'air') motion.phase = s.phase
  if (s.mount.phase === 'mounted' && !mount.mounted) mount.mount()
  else if (s.mount.phase !== 'mounted' && mount.mounted) mount.dismount('')
  mountState.heading = s.mount.heading
  mountState.speed = s.mount.speed
  if (deps.weapon.holding) deps.weapon.ammo = s.weapon.ammo
}
