/** Movement speeds, m/s. Clip playback rate is scaled to these so feet don't slide. */
export const SPEED = { walk: 1.05, run: 3.6, sneak: 0.48, airControl: 2.2, toChair: 1.05 }
/** Natural ground speed of each locomotion clip at timeScale 1 (measured from foot travel) */
export const CLIP_SPEED = { walk: 0.72, run: 4.0, sneak: 0.4 }
export const JUMP_VELOCITY = 6.2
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
