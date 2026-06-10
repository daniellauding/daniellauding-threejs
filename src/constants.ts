// --- Gameplay tuning constants ---

/** Player clamped to a circle of this radius (ground plane bounds) */
export const WORLD_RADIUS = 95

/** Keyboard turn speed (A/D, arrow keys) in radians/sec */
export const TURN_SPEED = 2.5

/** Per-frame velocity damping when no movement input */
export const GROUND_FRICTION = 0.85

/** Velocity multiplier applied when pushed out of a collision */
export const COLLISION_DAMP = 0.3

/** How far in front of the player dropped items land (meters) */
export const DROP_DISTANCE = 1.5

/** Standing character height in meters */
export const CHARACTER_HEIGHT = 1.7

/** Lerp factor for character model yaw toward facing direction */
export const ROTATION_LERP_FACTOR = 10

/** Base movement speed (m/s) */
export const PLAYER_SPEED = 8

/** Speed multiplier while sprinting */
export const SPRINT_MULTIPLIER = 2.2

/** Upward velocity applied on jump (m/s) */
export const JUMP_FORCE = 8

/** Gravity acceleration (m/s²) */
export const GRAVITY = -20

/** Character height while crouching (meters) */
export const CROUCH_HEIGHT = 0.9

/** Character height while prone (meters) */
export const PRONE_HEIGHT = 0.4
