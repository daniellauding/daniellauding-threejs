/**
 * The arsenal (Quake-style, slots 1–4). The railgun's own numbers stay in
 * src/weapon/index.ts (and party/arena.ts); the others are tuned here.
 */

export type WeaponId = 'rail' | 'mg' | 'rl' | 'gr'

export interface WeaponDef {
  id: WeaponId
  slot: number
  /** HUD label and kill-feed tag */
  short: string
  name: string
  /** Rounds per magazine (grenades: thrown one at a time, no magazine) */
  mag: number
  /** Spare rounds when picked up, and the most you can carry */
  start: number
  max: number
  /** Seconds between shots */
  cooldown: number
  /** Seconds to reload (0: no reload) */
  reload: number
  /** Damage per bullet / direct hit (splash below) */
  damage: number
  /** Holds to keep firing */
  auto: boolean
  /** Hitscan spread (radians): resting, and the most it blooms to */
  spread?: [number, number]
  /** Splash weapons: radius (m), damage at the centre, knockback speed at the centre (m/s) */
  splash?: { radius: number; damage: number; knock: number }
  /** Where the barrel ends, in the rifle frame (metres, X towards the butt) */
  muzzle: [number, number, number]
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rail: {
    id: 'rail', slot: 1, short: 'RAIL', name: 'Railgun', mag: 10, start: Infinity, max: Infinity,
    cooldown: 0.45, reload: 1.2, damage: 100, auto: false, muzzle: [-0.5, 0.02, 0],
  },
  mg: {
    id: 'mg', slot: 2, short: 'MG', name: 'Machinegun', mag: 40, start: 80, max: 200,
    cooldown: 0.09, reload: 1.4, damage: 8, auto: true, spread: [0.012, 0.06], muzzle: [-0.46, 0.035, 0],
  },
  rl: {
    id: 'rl', slot: 3, short: 'RL', name: 'Rocket launcher', mag: 4, start: 8, max: 24,
    cooldown: 0.8, reload: 1.8, damage: 100, auto: false,
    splash: { radius: 4, damage: 90, knock: 16 }, muzzle: [-0.55, 0.06, 0],
  },
  gr: {
    id: 'gr', slot: 4, short: 'GREN', name: 'Grenade', mag: 0, start: 5, max: 10,
    cooldown: 0.7, reload: 0, damage: 0, auto: false,
    splash: { radius: 3.6, damage: 80, knock: 14 }, muzzle: [-0.1, 0.05, 0],
  },
}

export const ORDER: WeaponId[] = ['rail', 'mg', 'rl', 'gr']

/** Your own splash hurts you this much (rocket jumps cost a little health) */
export const SELF_DAMAGE = 0.35
/** Rocket flight speed (m/s) and longest flight (s) */
export const ROCKET_SPEED = 30
export const ROCKET_LIFE = 4
/** Grenade throw speed (m/s), extra lift (m/s), fuse (s) */
export const GRENADE_SPEED = 15
export const GRENADE_LIFT = 3.5
export const GRENADE_FUSE = 2
export const GRENADE_GRAVITY = 16
