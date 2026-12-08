/**
 * The arsenal (Quake-style, slots 1–7, fists on 0). The railgun's own numbers stay in
 * src/weapon/index.ts (and party/arena.ts); the others are tuned here.
 * The sniper rifle (slot 5) only exists on maps that place one (src/maps).
 * The pistol (6), the knife (7) and the fists (0) are always his: the key draws them.
 * Slot numbers are only read from here (keys, HUD), so renumbering is one place.
 */

export type WeaponId = 'rail' | 'mg' | 'rl' | 'gr' | 'sn' | 'pi' | 'kn' | 'fi'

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
  /** Only placed on some maps: its HUD slot shows once he has it (the HUD stays as it was elsewhere) */
  optional?: boolean
  /** Always carried (pistol, knife): owned from the start, never picked up or lost */
  always?: boolean
  /** Hitscan reach (m; default 120). Knife: how far a stab reaches */
  range?: number
  /** Aiming with it eases the view to this FOV (degrees) instead of the rig's ADS zoom: a light zoom */
  adsFov?: number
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
  // bolt action: one round per bolt cycle (cooldown), five-round magazine, a long reload.
  // Spread: [scoped and still, hip fire]; damage is the body hit (a head hit: SNIPER_HEAD)
  sn: {
    id: 'sn', slot: 5, short: 'SNIPER', name: 'Sniper rifle', mag: 5, start: 10, max: 30,
    cooldown: 1.25, reload: 2.6, damage: 80, auto: false, spread: [0, 0.045], muzzle: [-0.82, 0.035, 0], optional: true,
  },
  // sidearm: semi-automatic (one shot per click), 12 rounds, a quick reload, endless spare magazines
  pi: {
    id: 'pi', slot: 6, short: 'PISTOL', name: 'Pistol', mag: 12, start: Infinity, max: Infinity,
    cooldown: 0.17, reload: 1.1, damage: 20, auto: false, spread: [0.006, 0.03], muzzle: [0.065, 0.0, 0],
    always: true, range: 60, adsFov: 55,
  },
  // knife: a quick stab ~2 m out; from behind it is a frag (KNIFE_BACK)
  kn: {
    id: 'kn', slot: 7, short: 'KNIFE', name: 'Knife', mag: 0, start: 0, max: 0,
    cooldown: 0.5, reload: 0, damage: 50, auto: false, muzzle: [0.0, -0.076, 0],
    always: true, range: 2.1,
  },
  // fists: a punch, shorter and softer than the knife (the server's copy: FI_* in src/net/protocol.ts)
  fi: {
    id: 'fi', slot: 0, short: 'FISTS', name: 'Fists', mag: 0, start: 0, max: 0,
    cooldown: 0.45, reload: 0, damage: 25, auto: false, muzzle: [0.0, 0.0, 0],
    always: true, range: 1.7,
  },
}

/** Slot order on the keyboard and in the HUD: 1–7, then 0 */
export const ORDER: WeaponId[] = ['rail', 'mg', 'rl', 'gr', 'sn', 'pi', 'kn', 'fi']
/** A knife in the back: more than anyone's health */
export const KNIFE_BACK = 200

/**
 * Sniper rifle (client side; the server's copy is in src/net/protocol.ts).
 * Range: Sommardal is 200 m across with hills on two corners, so 250 m reaches
 * from one hill to most of the other half of the valley.
 */
export const SNIPER_RANGE = 250
/** A head hit: more than anyone's health (a frag) */
export const SNIPER_HEAD = 150
/** Scope zoom steps (vertical FOV, degrees): the scroll wheel toggles between them */
export const SCOPE_FOV = [14, 7] as const
/** Above this height over the feet (m, standing 1.7 m tall) a hit is a head hit */
export const HEAD_FROM = 1.42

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
