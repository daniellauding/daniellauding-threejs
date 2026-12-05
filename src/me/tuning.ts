/** Movement speeds, m/s. Clip playback rate is scaled to these so feet don't slide. */
export const SPEED = { walk: 1.05, run: 3.6, sneak: 0.48, airControl: 2.2, toChair: 1.05 }
/** Natural ground speed of each locomotion clip at timeScale 1 (measured from foot travel) */
export const CLIP_SPEED = { walk: 0.72, run: 4.0, sneak: 0.4 }
export const JUMP_VELOCITY = 6.2
/** Smaller hop in the strip so the head stays inside a short bar */
export const JUMP_VELOCITY_STRIP = 4.6
/** Turn rate towards the travel direction (1/s, exponential) */
export const TURN_RATE = 10
/** Hard cap on turning speed (rad/s) so a U-turn is a turn, not a snap */
export const MAX_TURN = 9

export const CHAIR = {
  /** E within this distance = sit down where the chair stands */
  sitReach: 1.1,
  ride: 1.3,
  rideFast: 2.4,
  spinImpulse: 12,
  /** Seated + no input for this long at the desk = falls asleep */
  sleepAfter: 14,
  /** Walking into the chair closer than this knocks it */
  bumpDist: 0.48,
}

export const CLIP_RATE = { sitDown: 1.45, standUp: 1.6 }

/** Hanging: how far below the grip the feet may go before knees bend */
export const HANG = { maxFeetBelow: 0.05 }

/** Sitting: hip joint this far above the seat surface (was ~17 cm = perched on the edge) */
export const SEAT = { hipAbove: 0.1 }

/** Upper arm may rise at most this far above horizontal (rad); higher stretches the hoodie */
export const ARM_MAX_ELEV = 0.12

/** Seated at the desk: procedural typing / mouse */
export const TYPING = {
  /** Wrist targets in desk-local metres (x across, z towards the sitter), y above the table top */
  left: [-0.19, 0.04, 0.3] as const,
  right: [0.03, 0.04, 0.3] as const,
  mouse: [0.3, 0.05, 0.3] as const,
  /** Forward lean of the spine while typing (rad) */
  lean: 0.14,
  /** Seconds between mouse visits (min, max) and how long a visit lasts */
  mouseEvery: [5, 11] as const,
  mouseFor: [1.6, 3.2] as const,
}

/** Standing still this long (no input) → stands tall and looks into the camera */
export const STAND_TALL_AFTER = 1.5

/** Mug in the drinking hand: metres past the wrist along the forearm, lift, how far it tips to the mouth */
export const MUG = { reach: 0.05, lift: -0.02, mouthUp: 0.06, tip: 0.8 }
