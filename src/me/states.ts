import * as THREE from 'three'
import type { Me } from './me'
import { CHAIR, CLIP_RATE, SPEED } from './tuning'
import { angleDiff } from './chair'

/**
 * The character is in exactly one of these states. Every allowed transition is
 * listed in ALLOWED; Me.go() refuses anything else. A state owns its clip, its
 * movement and its procedural layers – there are no side flags.
 */
export type StateName =
  | 'idle' | 'walk' | 'run' | 'duck' | 'sneak'
  | 'jump' | 'hanging'
  | 'walkToChair' | 'sittingDown' | 'seated' | 'ridingChair' | 'leaningBack' | 'sleeping' | 'standingUp'
  | 'held' | 'thrown'
  | 'dance' | 'wave' | 'drinking' | 'sipping' | 'lying' | 'sideLying' | 'handstand' | 'pulling'

const LOCO: StateName[] = ['idle', 'walk', 'run', 'duck', 'sneak']
const GROUND_TO: StateName[] = [...LOCO, 'jump', 'walkToChair', 'sittingDown', 'held', 'dance', 'wave', 'drinking', 'lying', 'sideLying', 'handstand', 'pulling']

export const ALLOWED: Record<StateName, StateName[]> = {
  idle: GROUND_TO,
  walk: GROUND_TO,
  run: GROUND_TO,
  duck: GROUND_TO,
  sneak: GROUND_TO,
  jump: [...LOCO, 'hanging', 'held'],
  hanging: ['jump', 'held'],
  walkToChair: [...LOCO, 'jump', 'sittingDown', 'held'],
  sittingDown: ['seated', 'standingUp', 'held'],
  seated: ['ridingChair', 'leaningBack', 'sleeping', 'standingUp', 'held', 'sipping'],
  ridingChair: ['seated', 'leaningBack', 'standingUp', 'held', 'sipping'],
  leaningBack: ['seated', 'ridingChair', 'standingUp', 'held', 'sipping'],
  sipping: ['seated', 'ridingChair', 'leaningBack', 'sleeping', 'standingUp', 'held'],
  sleeping: ['seated', 'held'],
  standingUp: [...LOCO, 'jump', 'held'],
  held: ['thrown', 'idle', 'dance'],
  thrown: ['idle', 'held'],
  dance: GROUND_TO.filter((s) => s !== 'dance'),
  wave: GROUND_TO.filter((s) => s !== 'wave'),
  drinking: GROUND_TO.filter((s) => s !== 'drinking'),
  lying: ['idle', 'held', 'jump', 'sideLying'],
  sideLying: ['idle', 'held', 'jump', 'lying'],
  handstand: ['idle', 'held'],
  pulling: [...LOCO, 'held'],
}

/** Parameters a transition may hand to the next state's enter() */
export interface EnterArgs {
  impulse?: number
}

export interface StateDef {
  enter?(m: Me, from: StateName, args: EnterArgs): void
  /** Return the next state to switch to, or nothing to stay */
  update(m: Me, dt: number): StateName | void
  exit?(m: Me, to: StateName): void
  /** Discrete key press (already filtered by Keys) */
  key?(m: Me, code: string): StateName | void
  /** States that pin the hips to the seat say so (used for continuity on exit) */
  seated?: boolean
}

const _v = new THREE.Vector3()
/** Seconds a wave lasts */
export const WAVE_TIME = 2.2
/** Free floor needed in front of the seat to stand up / sit down (clip hips travel + body) */
const STAND_ROOM = 0.62

const smooth = (x: number) => {
  const t = THREE.MathUtils.clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}

/** Locomotion states share one update; the input decides which of the five we want */
function locoUpdate(self: StateName) {
  return (m: Me, dt: number): StateName | void => {
    const want = m.groundMove(dt)
    if (want === 'fall') return 'jump'
    if (want !== self) return want
  }
}

/** Keys shared by everything standing on the ground */
function groundKeys(m: Me, code: string): StateName | void {
  if (code === 'Space') {
    m.nextArgs = { impulse: m.jumpV }
    return 'jump'
  }
  if (code === 'KeyE' && m.chairOn) {
    m.afterSit = null
    // near the desk: the chair rolls to its place at the desk, facing the screen
    // (exactly home first: sitting down pulls it out for leg room and it scoots back in from there)
    const c = m.chair
    const off = Math.hypot(c.position.x - c.home.x, c.position.z - c.home.z) > 0.05 || Math.abs(angleDiff(c.yaw, c.homeYaw)) > 0.1
    if (m.desk?.near(m.pos, 1.3) && off) c.homing = true
    return m.chairDistance() < CHAIR.sitReach && !m.chair.homing ? 'sittingDown' : 'walkToChair'
  }
  if (code === 'KeyH') return 'wave'
  if (code === 'KeyB') return 'dance'
}

function loco(self: StateName, clip: 'idle' | 'walk' | 'run' | 'duck' | 'sneak'): StateDef {
  return {
    // getting up from the floor has no clip: a long cross-fade reads as standing up
    enter: (m, from) => m.avatar.play(clip, { fade: from === 'lying' ? 0.8 : 0.25 }),
    update: locoUpdate(self),
    key: groundKeys,
  }
}

export const STATES: Record<StateName, StateDef> = {
  idle: loco('idle', 'idle'),
  walk: loco('walk', 'walk'),
  run: loco('run', 'run'),
  duck: loco('duck', 'duck'),
  sneak: loco('sneak', 'sneak'),

  jump: {
    enter(m, from, args) {
      // Jump_Run only: Regular_Jump throws the arms up and stretches the hoodie mesh badly
      if (args.impulse) {
        m.vel.y = args.impulse
        m.avatar.play('jumpRun', { loop: false, fade: 0.1, at: from === 'run' ? 0.4 : 0.3, timeScale: 1.1 })
      } else {
        // walked off an edge / let go of the shelf: mid-air pose
        m.avatar.play('jumpRun', { loop: false, fade: 0.15, at: 0.6, timeScale: 0.6 })
      }
    },
    update(m, dt) {
      const landed = m.airMove(dt)
      if (m.canGrabShelf()) return 'hanging'
      if (landed) {
        const want = m.groundMove(0)
        return want === 'fall' ? undefined : want
      }
    },
  },

  hanging: {
    enter(m) {
      m.vel.set(0, 0, 0)
      m.avatar.play('jumpRun', { fade: 0.15, at: 0.68, freeze: true })
      m.startHang()
    },
    update(m, dt) {
      m.hangUpdate(dt)
    },
    key(m, code) {
      if (code === 'Space' || code === 'KeyS' || code === 'ArrowDown') {
        m.releaseHang()
        m.nextArgs = {}
        return 'jump'
      }
    },
  },

  walkToChair: {
    enter: (m) => m.avatar.play('walk', { fade: 0.25 }),
    update(m, dt) {
      const { x, y } = m.axis()
      if (x || y) {
        m.afterSit = null
        const w = m.groundMove(dt)
        return w === 'fall' ? 'jump' : w
      }
      // tucked-in chair: roll it out so there is room in front of the seat
      if (m.chairDistance() < 1.4) m.pullOutChair(dt, STAND_ROOM)
      const target = m.chairStandPoint(_v)
      const arrived = m.walkTowards(target, SPEED.toChair, dt)
      if (arrived) return 'sittingDown'
    },
    key: (m, code) => (code === 'KeyE' ? 'idle' : code === 'Space' ? groundKeys(m, code) : undefined),
  },

  sittingDown: {
    seated: true,
    enter(m) {
      m.chair.vel.set(0, 0)
      m.chair.spin = 0
      m.avatar.play('sitDown', { loop: false, fade: 0.25, timeScale: CLIP_RATE.sitDown })
      m.sitFrom.copy(m.pos)
      m.sitFromYaw = m.yaw
    },
    update(m) {
      if (m.t < 0.6) m.pullOutChair(1 / 60, STAND_ROOM)
      const p = m.avatar.progress('sitDown')
      const settle = smooth(m.t / 0.45)
      // glide the root to where the clip expects to stand, turn to the chair's facing
      m.seatRoot('sitDown', 'end', _v)
      m.pos.lerpVectors(m.sitFrom, _v, settle)
      m.yaw = m.sitFromYaw + angleDiff(m.chair.yaw, m.sitFromYaw) * settle
      m.setSeatAnchor(smooth(p / 0.85))
      if (p >= 0.97) return 'seated'
    },
    key: (_m, code) => (code === 'KeyE' ? 'standingUp' : undefined),
  },

  seated: {
    seated: true,
    enter(m) {
      m.idleSince = m.clock
      // the upright 'work' clip everywhere: at the desk the typing layer drives the
      // hands, elsewhere they rest on the lap ('sit' idles hunched over the knees
      // for most of its cycle)
      if (m.avatar.current !== 'work') m.avatar.play('work', { fade: 0.35 })
    },
    update(m, dt) {
      if (m.t > 0.6) m.scootIn(dt)
      m.followChair('sit')
      if (m.afterSit && m.t > 0.4) {
        const next = m.afterSit
        m.afterSit = null
        if (next !== 'sleeping' || m.atDesk()) return next
      }
      const { x, y } = m.axis()
      if (x || y) return 'ridingChair'
      if (m.atDesk() && m.clock - m.idleSince > CHAIR.sleepAfter) return 'sleeping'
    },
    key(m, code) {
      m.idleSince = m.clock
      if (code === 'Space') m.chair.hop()
      if (code === 'KeyE') return 'standingUp'
      if (code === 'KeyF') return 'leaningBack'
    },
  },

  ridingChair: {
    seated: true,
    enter: (m) => {
      if (m.avatar.current !== 'work') m.avatar.play('work', { fade: 0.3 })
    },
    update(m, dt) {
      m.idleSince = m.clock
      const moving = m.driveChair(dt)
      m.followChair('sit')
      if (!moving && m.chair.vel.length() < 0.12) return 'seated'
    },
    exit: (m) => m.stopDriving(),
    key(m, code) {
      if (code === 'Space') m.chair.hop()
      if (code === 'KeyE') return 'standingUp'
      if (code === 'KeyF') return 'leaningBack'
    },
  },

  leaningBack: {
    seated: true,
    // upright clip + procedural recline (the Meshy lean clip puts the hands behind the head)
    enter: (m) => m.avatar.play('work', { fade: 0.4 }),
    update(m) {
      m.followChair('work')
      const { x, y } = m.axis()
      if (x || y) return 'ridingChair'
    },
    key(m, code) {
      if (code === 'Space') m.chair.hop()
      if (code === 'KeyF') return 'seated'
      if (code === 'KeyE') return 'standingUp'
    },
  },

  sleeping: {
    seated: true,
    enter: (m) => m.avatar.play('sleep', { fade: 0.8 }),
    update(m) {
      m.followChair('sleep')
      if (m.keys.anyDown()) return 'seated'
    },
    key: () => 'seated',
  },

  standingUp: {
    seated: true,
    enter(m) {
      m.chair.vel.set(0, 0)
      m.avatar.play('standUp', { loop: false, fade: 0.3, timeScale: CLIP_RATE.standUp })
      m.seatRoot('standUp', 'start', m.pos)
      m.yaw = m.chair.yaw
    },
    update(m, dt) {
      // roll back from the desk first if he would stand up into it; root rides along
      if (m.pullOutChair(dt, STAND_ROOM)) m.seatRoot('standUp', 'start', m.pos)
      const p = m.avatar.progress('standUp')
      m.setSeatAnchor(1 - smooth(p / 0.55))
      if (p >= 0.95) return 'idle'
    },
  },

  held: {
    enter(m) {
      m.vel.set(0, 0, 0)
      m.avatar.play('jumpRun', { fade: 0.15, at: 0.68, freeze: true })
    },
    update(m, dt) {
      m.heldUpdate(dt)
    },
  },

  thrown: {
    enter(m) {
      m.avatar.play('fall', { loop: false, fade: 0.12, at: 0.15 })
      m.startTumble()
    },
    update(m, dt) {
      if (m.thrownUpdate(dt)) return 'idle'
    },
  },

  dance: {
    enter: (m) => m.avatar.play('dance', { fade: 0.3 }),
    update(m, dt) {
      const want = m.groundMove(dt)
      if (want === 'fall') return 'jump'
      if (want !== 'idle') return want
      if (m.t > m.avatar.duration('dance') - 0.3) return 'idle'
    },
    key: (m, code) => (code === 'KeyB' ? 'idle' : groundKeys(m, code)),
  },

  drinking: {
    enter: (m) => m.avatar.play('drinkStand', { loop: false, fade: 0.3 }),
    update(m, dt) {
      const want = m.groundMove(dt)
      if (want === 'fall') return 'jump'
      if (want !== 'idle') return want
      if (m.avatar.progress('drinkStand') > 0.95) return 'idle'
    },
    key: groundKeys,
  },

  /** Lying on his back on the floor (Sleep_Normally). Steering, Space, E or a tap gets him up. */
  lying: {
    enter: (m) => m.avatar.play('lieDown', { fade: 0.9 }),
    update(m) {
      m.vel.set(0, 0, 0)
      const { x, y } = m.axis()
      if (x || y) return 'idle'
    },
    key: (_m, code) => (code === 'Space' || code === 'KeyE' ? 'idle' : undefined),
  },

  /** Lies down on his side (Stand_To_Side_Lying, held on its last frame) */
  sideLying: {
    enter: (m) => m.avatar.play('sideLie', { loop: false, fade: 0.35 }),
    update(m) {
      m.vel.set(0, 0, 0)
      const { x, y } = m.axis()
      if ((x || y) && m.t > 0.8) return 'idle'
    },
    key: (m, code) => ((code === 'Space' || code === 'KeyE') && m.t > 0.5 ? 'idle' : undefined),
  },

  /**
   * Pulling the next page section up: faces the camera, reaches for the bottom
   * edge of the picture and walks backwards while the page scrolls (the mount
   * drives the scroll and ends the state).
   */
  pulling: {
    enter: (m) => m.avatar.play('walk', { fade: 0.25, timeScale: -0.75 }),
    update(m, dt) {
      m.pullStep(dt)
      if (m.t > 2.2) return 'idle'
    },
  },

  /** Handstand_Flip once, in place, then back to idle */
  handstand: {
    enter: (m) => m.avatar.play('handstand', { loop: false, fade: 0.25 }),
    update(m) {
      m.vel.set(0, 0, 0)
      if (m.avatar.progress('handstand') > 0.96) return 'idle'
    },
  },

  sipping: {
    seated: true,
    enter: (m) => m.avatar.play('drinkSit', { loop: false, fade: 0.35 }),
    update(m) {
      m.followChair('sit')
      const { x, y } = m.axis()
      if (x || y) return 'ridingChair'
      if (m.avatar.progress('drinkSit') > 0.95) return 'seated'
    },
    key(m, code) {
      if (code === 'Space') m.chair.hop()
      if (code === 'KeyE') return 'standingUp'
    },
  },

  wave: {
    // idle + procedural arm (Big_Wave_Hello tilts the torso and stretches the hoodie)
    enter: (m) => m.avatar.play('idle', { fade: 0.3 }),
    update(m, dt) {
      const want = m.groundMove(dt)
      if (want === 'fall') return 'jump'
      if (want !== 'idle') return want
      if (m.t > WAVE_TIME) return 'idle'
    },
    key: groundKeys,
  },
}

export function isSeatedState(s: StateName) {
  return !!STATES[s].seated
}
