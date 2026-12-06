import * as THREE from 'three'

/**
 * Movement state of the third-person layer (sprint, slide, jump timing, mantle,
 * mount). Plain numbers and vectors so src/tps/snapshot.ts can serialise it.
 */

// --- Tuning ---
/** Stamina drained per second of sprint (full bar = 4 s) */
export const STAMINA_DRAIN = 0.25
/** Stamina regained per second once the delay has passed */
export const STAMINA_REGEN = 0.35
/** Seconds after sprinting before stamina comes back */
export const STAMINA_DELAY = 0.6
/** After running dry, sprint is back at this much stamina */
export const STAMINA_RECOVER = 0.3

/** Ground and air acceleration towards the wanted velocity (1/s) */
export const GROUND_ACCEL = 14
export const AIR_ACCEL = 4
/** Ground grip right after a dismount (momentum carries) and how long it lasts */
export const CARRY_ACCEL = 1.2
export const CARRY_TIME = 0.8
/** Walk speed factor while aiming down sights */
export const ADS_SPEED = 0.6

/** Slide: start speed, friction (m/s²), longest duration, speed it ends at */
export const SLIDE_SPEED = 19
export const SLIDE_FRICTION = 11
export const SLIDE_TIME = 1.0
export const SLIDE_END_SPEED = 5
/** Least horizontal speed for a crouch press to become a slide */
export const SLIDE_MIN_SPEED = 9

/** Coyote time and jump buffer (s) */
export const COYOTE_TIME = 0.12
export const JUMP_BUFFER = 0.15

/** Mantle: ledge between these heights above the feet, found within this reach (m) */
export const MANTLE_MIN = 0.4
export const MANTLE_MAX = 1.9
export const MANTLE_REACH = 1.0

/** Mount: cast time, top speed, accelerations, turn rates */
export const MOUNT_CAST = 1.2
export const MOUNT_SPEED = 24
export const MOUNT_ACCEL = 6
export const MOUNT_BRAKE = 10
export const MOUNT_TURN_SLOW = 3.2
export const MOUNT_TURN_FAST = 1.4

export type MovePhase = 'ground' | 'air' | 'slide' | 'mantle' | 'mounted'

export const motion = {
  phase: 'ground' as MovePhase,
  stamina: 1,
  /** Ran dry: no sprint until stamina is back at STAMINA_RECOVER */
  exhausted: false,
  staminaDelay: 0,
  /** Sprint held back for a moment (a shot or ADS cancelled it) */
  sprintLock: 0,
  /** C toggles this; Ctrl crouches while held */
  crouchToggle: false,
  slideT: 0,
  slideDir: new THREE.Vector3(),
  coyote: 0,
  jumpBuffer: 0,
  /** After a dismount: ground grip is low for a moment, so he carries the horse's speed */
  carryT: 0,
  prevJump: false,
  mantle: {
    t: 0,
    dur: 0.4,
    from: new THREE.Vector3(),
    to: new THREE.Vector3(),
  },
  /** Lower-body yaw against the aim (strafe), radians */
  hipYaw: 0,
  /** Legs going backwards while strafing */
  backwards: false,
  /** World point under the crosshair */
  aimPoint: new THREE.Vector3(),
  /** Aim pitch from the chest (radians, up positive) */
  aimPitch: 0,
}

export type MountPhase = 'none' | 'casting' | 'mounted'

export const mountState = {
  phase: 'none' as MountPhase,
  castT: 0,
  heading: 0,
  speed: 0,
  gallop: 0,
}
