import * as THREE from 'three'
import type { Me } from './me'
import { CHAIR, CLIP_RATE, JUMP_VELOCITY, SPEED } from './tuning'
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
  | 'dance' | 'wave'

const LOCO: StateName[] = ['idle', 'walk', 'run', 'duck', 'sneak']

export const ALLOWED: Record<StateName, StateName[]> = {
  idle: [...LOCO, 'jump', 'walkToChair', 'sittingDown', 'held', 'dance', 'wave'],
  walk: [...LOCO, 'jump', 'walkToChair', 'sittingDown', 'held', 'dance', 'wave'],
  run: [...LOCO, 'jump', 'walkToChair', 'sittingDown', 'held', 'dance', 'wave'],
  duck: [...LOCO, 'jump', 'walkToChair', 'sittingDown', 'held', 'dance', 'wave'],
  sneak: [...LOCO, 'jump', 'walkToChair', 'sittingDown', 'held', 'dance', 'wave'],
  jump: [...LOCO, 'hanging', 'held'],
  hanging: ['jump', 'held'],
  walkToChair: [...LOCO, 'jump', 'sittingDown', 'held'],
  sittingDown: ['seated', 'standingUp', 'held'],
  seated: ['ridingChair', 'leaningBack', 'sleeping', 'standingUp', 'held'],
  ridingChair: ['seated', 'leaningBack', 'standingUp', 'held'],
  leaningBack: ['seated', 'ridingChair', 'standingUp', 'held'],
  sleeping: ['seated', 'held'],
  standingUp: [...LOCO, 'jump', 'held'],
  held: ['thrown', 'idle', 'dance'],
  thrown: ['idle', 'held'],
  dance: [...LOCO, 'jump', 'walkToChair', 'sittingDown', 'held', 'wave'],
  wave: [...LOCO, 'jump', 'walkToChair', 'sittingDown', 'held', 'dance'],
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
    m.nextArgs = { impulse: JUMP_VELOCITY }
    return 'jump'
  }
  if (code === 'KeyE') return m.chairDistance() < CHAIR.sitReach ? 'sittingDown' : 'walkToChair'
  if (code === 'KeyH') return 'wave'
  if (code === 'KeyB') return 'dance'
}

function loco(self: StateName, clip: 'idle' | 'walk' | 'run' | 'duck' | 'sneak'): StateDef {
  return {
    enter: (m) => m.avatar.play(clip, { fade: 0.25 }),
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
      const { x, y } = m.keys.axis()
      if (x || y) {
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
      m.avatar.play(m.atDesk() ? 'work' : 'sit', { fade: 0.35 })
    },
    update(m, dt) {
      if (m.t > 0.6) m.scootIn(dt)
      m.followChair('sit')
      const want = m.atDesk() ? 'work' : 'sit'
      if (m.avatar.current !== want) m.avatar.play(want, { fade: 0.4 })
      const { x, y } = m.keys.axis()
      if (x || y) return 'ridingChair'
      if (m.atDesk() && m.clock - m.idleSince > CHAIR.sleepAfter) return 'sleeping'
    },
    key(m, code) {
      m.idleSince = m.clock
      if (code === 'Space') m.chair.spin += CHAIR.spinImpulse
      if (code === 'KeyE') return 'standingUp'
      if (code === 'KeyF') return 'leaningBack'
    },
  },

  ridingChair: {
    seated: true,
    enter: (m) => m.avatar.play('sit', { fade: 0.3 }),
    update(m, dt) {
      m.idleSince = m.clock
      const moving = m.driveChair(dt)
      m.followChair('sit')
      if (!moving && m.chair.vel.length() < 0.12) return 'seated'
    },
    exit: (m) => m.stopDriving(),
    key(m, code) {
      if (code === 'Space') m.chair.spin += CHAIR.spinImpulse
      if (code === 'KeyE') return 'standingUp'
      if (code === 'KeyF') return 'leaningBack'
    },
  },

  leaningBack: {
    seated: true,
    enter: (m) => m.avatar.play('lean', { fade: 0.4 }),
    update(m) {
      m.followChair('lean')
      const { x, y } = m.keys.axis()
      if (x || y) return 'ridingChair'
    },
    key(m, code) {
      if (code === 'Space') m.chair.spin += CHAIR.spinImpulse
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

  wave: {
    enter: (m) => m.avatar.play('wave', { loop: false, fade: 0.3 }),
    update(m, dt) {
      const want = m.groundMove(dt)
      if (want === 'fall') return 'jump'
      if (want !== 'idle') return want
      if (m.avatar.progress('wave') > 0.93) return 'idle'
    },
    key: groundKeys,
  },
}

export function isSeatedState(s: StateName) {
  return !!STATES[s].seated
}
