import * as THREE from 'three'
import type { Avatar } from './avatar'
import type { Chair } from './chair'
import { angleDiff, CHAIR_RADIUS } from './chair'
import type { DeskCorner } from './world'
import type { Keys } from './input'
import type { OrbitRig } from './camera'
import { BODY_RADIUS, GRAVITY, moveBody, STEP_UP, supportAt, type Bounds } from './physics'
import { ALLOWED, STATES, WAVE_TIME, type EnterArgs, type StateName } from './states'
import { CHAIR, CLIP_SPEED, JUMP_VELOCITY, MAX_TURN, MUG, SEAT, SPEED, STAND_TALL_AFTER, TURN_RATE } from './tuning'
import { handRaise, handToMouth, limitArms, pullArms, lookAt, makeMug, recline, relaxArms, sinkIntoSeat, standTall, Typing, waveArm } from './body'
import type { ClipKey } from './clips'

type Loco = 'idle' | 'walk' | 'run' | 'duck' | 'sneak'

const _h = new THREE.Vector3()
const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _fwd = new THREE.Vector3()
const _right = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _axis = new THREE.Vector3()
const _q2 = new THREE.Quaternion()

export type Activity = 'typing' | 'testing' | 'sitting' | 'thinking' | 'sleeping' | 'resting' | 'coffee' | 'dancing' | 'walking' | 'playing' | 'idle'

/** Arms-up reach from the feet to the grip, metres (measured on the rig ≈ 2.15) */
const REACH = 2.1

/**
 * Character controller. Holds the physical state (pos/vel/yaw) and the single
 * current StateName, runs the state table each frame, then applies the
 * procedural layers on top of the mixer:
 *   1. seat anchor  – pins Hips x/z to the chair's seat point (weight 0..1)
 *   2. settle       – after leaving a seat, holds the hips still while clips cross-fade
 *   3. leg paddle   – alternating UpLeg/Leg swing while the chair rolls
 *   4. hang         – arms straight up, hands pinned to the shelf edge
 *   5. tumble       – pivot rotation while thrown
 *   6. arm limit    – no upper arm above shoulder height (hoodie skinning)
 *   7. seat sink    – hips down onto the seat, knees bend via IK
 *   8. typing       – hands on keyboard/mouse while seated at the desk
 */
export class Me {
  state: StateName = 'idle'
  /** Seconds in the current state */
  t = 0
  clock = 0
  readonly pos = new THREE.Vector3()
  readonly vel = new THREE.Vector3()
  yaw = 0
  idleSince = 0
  nextArgs: EnterArgs = {}
  readonly sitFrom = new THREE.Vector3()
  sitFromYaw = 0
  lastInput = -99
  /** Walk here when no key is held (touch "go there", strip wander); cleared on arrival */
  steer: THREE.Vector3 | null = null
  steerRun = false
  /** Called once when he reaches the walk target (e.g. hop up to the shelf) */
  onArrive: (() => void) | null = null
  /** Hop at the start of the next frame (safe from inside a state update) */
  pendingHop = false
  /** Return true to take a key away from the states (the mount's page navigation) */
  keyFilter: (code: string) => boolean = () => false
  /** Pulling a page section: unit vector from him towards the camera, on the floor */
  readonly pullDir = new THREE.Vector3(0, 0, 1)
  /** Analog input from a drag or on-screen buttons: x right, y towards the viewer (screen), run */
  pad: { x: number; y: number; run: boolean } | null = null
  /** Talking (speech bubble) until this clock time: stands still facing the camera */
  talkUntil = -1
  /** Edge of the picture: steps in this direction are refused for a moment */
  private blockDir = new THREE.Vector3()
  private blockedUntil = -1
  /** Yaw that faces the current camera (set by the mount: strip and orbit differ) */
  faceCamera: () => number = () => 0
  /** Strip: only left/right, no depth */
  lane = false
  /** Chair available (hidden in the strip) */
  chairOn = true
  jumpV = JUMP_VELOCITY
  /** State to go to once seated (emote "lean back"/"sleep" from standing) */
  afterSit: StateName | null = null
  readonly typing = new Typing()
  private waveW = 0
  private reclineW = 0
  private lapW = 0
  private tallW = 0
  private lookW = 0
  /** "Look here" emote: stands tall facing the camera until this clock time */
  lookUntil = -1
  /** World point the head turns to (the camera; set by the mount) */
  readonly lookTarget = new THREE.Vector3(0, 1.5, 10)
  readonly mug = makeMug()

  private seatW = 0
  private settle = new THREE.Vector3()
  private settleW = 0
  private chairDrive: THREE.Vector2 | null = null
  private paddlePhase = 0
  private hangGrip = new THREE.Vector3()
  private hangW = 0
  private hangReleasedAt = -99
  private tumbleAxis = new THREE.Vector3(1, 0, 0)
  private tumbleAngle = 0
  private tumbleSpeed = 0
  private resting = 0
  readonly holdTarget = new THREE.Vector3()
  private listeners: ((to: StateName, from: StateName) => void)[] = []

  readonly avatar: Avatar
  readonly chair: Chair
  desk: DeskCorner | null
  readonly keys: Keys
  readonly rig: OrbitRig
  readonly bounds: Bounds

  constructor(avatar: Avatar, chair: Chair, desk: DeskCorner | null, keys: Keys, rig: OrbitRig, bounds: Bounds) {
    this.avatar = avatar
    this.chair = chair
    this.desk = desk
    this.keys = keys
    this.rig = rig
    this.bounds = bounds
    avatar.sampleHips()
    avatar.play('idle', { fade: 0 })
    this.mug.visible = false
    avatar.root.add(this.mug)
    keys.onPress((code) => this.onKey(code))
  }

  onState(fn: (to: StateName, from: StateName) => void) {
    this.listeners.push(fn)
  }

  /** Hard reset to standing idle at (x, z) – used when the scene changes mode */
  reset(x: number, z: number, yaw = this.yaw) {
    const from = this.state
    this.state = 'idle'
    this.t = 0
    this.seatW = 0
    this.hangW = 0
    this.settleW = 0
    this.steer = null
    this.afterSit = null
    this.vel.set(0, 0, 0)
    this.pos.set(x, supportAt(x, z, this.desk), z)
    this.yaw = yaw
    this.avatar.pivot.quaternion.identity()
    this.avatar.play('idle', { fade: 0.2 })
    if (from !== 'idle') for (const l of this.listeners) l('idle', from)
  }

  get grounded() {
    return ['idle', 'walk', 'run', 'duck', 'sneak', 'dance', 'wave', 'drinking'].includes(this.state)
  }

  /** Pulling: face the camera, step backwards (away from it) */
  pullStep(dt: number) {
    this.turnTo(Math.atan2(this.pullDir.x, this.pullDir.z), dt)
    this.vel.set(0, 0, 0)
    const sp = 0.7 * Math.min(1, this.t * 3)
    this.pos.y = moveBody(this.pos, -this.pullDir.x * sp * dt, -this.pullDir.z * sp * dt, this.desk, this.bounds)
  }

  /** The mount refused this frame's step (it would leave the picture) */
  blockStep(dx: number, dz: number) {
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) return
    this.blockDir.set(dx / len, 0, dz / len)
    this.blockedUntil = this.clock + 0.25
    this.vel.x = 0
    this.vel.z = 0
  }

  /** Idle with nobody steering for a moment → stand tall, face the camera */
  standingStill() {
    return this.state === 'idle' && this.t > STAND_TALL_AFTER && this.clock - this.lastInput > STAND_TALL_AFTER && !this.steer && !this.steering()
  }

  /** What he is doing, for speech lines and the screen */
  activity(): Activity {
    switch (this.state) {
      case 'sleeping': return 'sleeping'
      case 'lying': case 'sideLying': return 'resting'
      case 'handstand': return 'playing'
      case 'drinking': case 'sipping': return 'coffee'
      case 'dance': return 'dancing'
      case 'leaningBack': return 'thinking'
      case 'walk': case 'run': case 'sneak': case 'walkToChair': return 'walking'
      case 'jump': case 'held': case 'thrown': case 'hanging': return 'playing'
    }
    if (this.state === 'seated' && this.typing.w > 0.5) return this.typing.onMouse ? 'testing' : 'typing'
    if (this.seatedNow) return 'sitting'
    return 'idle'
  }

  /** Any steering input right now (keys, drag, on-screen buttons) */
  steering() {
    const a = this.axis()
    return a.x !== 0 || a.y !== 0
  }

  get seatedNow() {
    return !!STATES[this.state].seated
  }

  /** Hop (touch/tap or Space). Seated: spin the chair instead. */
  hop() {
    this.lastInput = this.clock
    if (this.seatedNow) {
      if (this.state !== 'sittingDown' && this.state !== 'standingUp') this.chair.hop()
      return
    }
    // lying: the hop button (or a tap on him) gets him up first
    if (this.state === 'lying' || this.state === 'sideLying') return void this.go('idle')
    if (!this.grounded) return
    this.go('jump', { impulse: this.jumpV })
  }

  /** Emote wheel / shortcuts. Returns false when it can't happen here. */
  emote(name: 'dance' | 'coffee' | 'sit' | 'lean' | 'sleep' | 'wave' | 'lie' | 'look' | 'sideLie' | 'handstand'): boolean {
    this.lastInput = this.clock
    const seated = this.seatedNow
    switch (name) {
      case 'dance':
        if (seated) return false
        return this.go(this.state === 'dance' ? 'idle' : 'dance')
      case 'wave':
        return !seated && this.go('wave')
      case 'look':
        if (seated || !this.grounded) return false
        this.lookUntil = this.clock + 5
        this.steer = null
        return this.state === 'idle' || this.go('idle')
      case 'lie':
      case 'sideLie': {
        if (seated) return false
        const want = name === 'lie' ? 'lying' : 'sideLying'
        if (this.state === want) return this.go('idle')
        return (this.grounded || this.state === 'lying' || this.state === 'sideLying') && this.go(want)
      }
      case 'handstand':
        return !seated && this.grounded && this.go('handstand')
      case 'coffee':
        if (seated) return ['seated', 'ridingChair', 'leaningBack'].includes(this.state) && this.go('sipping')
        return this.grounded && this.go('drinking')
      case 'sit':
      case 'lean':
      case 'sleep': {
        if (!this.chairOn) return false
        const want: StateName | null = name === 'lean' ? 'leaningBack' : name === 'sleep' ? 'sleeping' : null
        if (seated) {
          if (!want) return true
          if (want === 'sleeping' && !this.atDesk()) return false
          return this.go(want)
        }
        if (!this.grounded) return false
        this.afterSit = want
        return this.go(this.chairDistance() < CHAIR.sitReach ? 'sittingDown' : 'walkToChair')
      }
    }
  }

  // ---------------------------------------------------------------- FSM

  go(to: StateName, args: EnterArgs = this.nextArgs): boolean {
    this.nextArgs = {}
    if (to === this.state) return true
    const from = this.state
    if (!ALLOWED[from].includes(to)) {
      console.warn(`[me] refused transition ${from} → ${to}`)
      return false
    }
    this.avatar.boneWorld('Hips', _h)
    STATES[from].exit?.(this, to)
    this.state = to
    this.t = 0
    this.seatW = 0
    this.hangW = 0
    if (STATES[from].seated && !STATES[to].seated && to !== 'held') {
      // Continuity: put the root where the new (in-place) pose has its hips under
      // the current hips, and hold the hips there while the clips cross-fade.
      const ref = this.avatar.hipsOf('idle')
      this.pos.x = _h.x - (Math.cos(this.yaw) * ref.x + Math.sin(this.yaw) * ref.z)
      this.pos.z = _h.z - (-Math.sin(this.yaw) * ref.x + Math.cos(this.yaw) * ref.z)
      this.pos.y = supportAt(this.pos.x, this.pos.z, this.desk)
      this.settle.copy(_h)
      this.settleW = 1
    }
    if (from === 'held' || from === 'thrown' || from === 'hanging') this.avatar.pivot.quaternion.identity()
    STATES[to].enter?.(this, from, args)
    for (const l of this.listeners) l(to, from)
    return true
  }

  private onKey(code: string) {
    this.lastInput = this.clock
    if (this.keyFilter(code)) return
    if (code === 'KeyQ') return this.rig.turn(Math.PI / 4)
    if (code === 'KeyR') return this.rig.reset()
    if (code === 'Equal') return this.rig.zoom(-1)
    if (code === 'Minus') return this.rig.zoom(1)
    if (code === 'KeyK') return void this.emote('coffee')
    const next = STATES[this.state].key?.(this, code)
    if (next) this.go(next)
  }

  update(dt: number) {
    this.clock += dt
    this.t += dt
    if (this.keys.anyDown()) this.lastInput = this.clock
    if (this.pendingHop) {
      this.pendingHop = false
      this.hop()
    }
    this.chairDrive = null
    const next = STATES[this.state].update(this, dt)
    if (next && next !== this.state) this.go(next)

    // Chair: rides if driven, otherwise coasts; bumps when walked into
    if (this.chairOn) {
      this.chair.update(dt, this.desk, this.bounds, this.chairDrive)
      this.bumpChair()
    }

    // Root transform from the controller
    const root = this.avatar.root
    root.position.copy(this.pos)
    if (STATES[this.state].seated) root.position.y += this.chair.wobbleY + this.chair.lift
    root.rotation.y = this.yaw

    this.avatar.update(dt)
    this.applyLayers(dt)
  }

  // ---------------------------------------------------------------- ground movement

  /** Camera-relative input → world direction (unit or zero) */
  inputDir(out: THREE.Vector3) {
    const { x, y } = this.axis()
    if (this.lane) return out.set(Math.sign(x), 0, 0)
    this.rig.floorBasis(_fwd, _right)
    out.set(0, 0, 0).addScaledVector(_fwd, -y).addScaledVector(_right, x)
    if (out.lengthSq() > 0) out.normalize()
    return out
  }

  /** Key axis; in the strip there is no depth */
  axis() {
    const a = this.keys.axis()
    if (!a.x && !a.y && this.pad) {
      a.x = this.pad.x
      a.y = this.pad.y
    }
    if (this.lane) a.y = 0
    return a
  }

  private turnTo(target: number, dt: number) {
    const step = angleDiff(target, this.yaw) * (1 - Math.exp(-TURN_RATE * dt))
    this.yaw += THREE.MathUtils.clamp(step, -MAX_TURN * dt, MAX_TURN * dt)
  }

  /** Walk/run/sneak on the floor or the desk. Returns the locomotion state the input asks for. */
  groundMove(dt: number): Loco | 'fall' {
    const dir = this.inputDir(_dir)
    let run = this.keys.shift || (!!this.pad?.run && !this.keys.anyDown())
    let ease = 1
    const talking = this.clock < this.talkUntil
    if (dir.lengthSq() > 0) {
      this.steer = null
      this.onArrive = null
    } else if (talking) this.steer = null
    else if (this.steer) {
      dir.set(this.steer.x - this.pos.x, 0, this.steer.z - this.pos.z)
      if (this.lane) dir.z = 0
      const d = dir.length()
      if (d < 0.08) {
        this.steer = null
        dir.set(0, 0, 0)
        const f = this.onArrive
        this.onArrive = null
        f?.()
      } else {
        dir.divideScalar(d)
        run = this.steerRun && d > 0.7
        ease = Math.min(1, d * 2.5)
      }
    }
    // at the edge of the picture: stand still instead of walking on the spot
    if (this.clock < this.blockedUntil && dir.dot(this.blockDir) > 0.2) dir.set(0, 0, 0)
    const moving = dir.lengthSq() > 0
    const duck = this.keys.duck
    const speed = (duck ? SPEED.sneak : run ? SPEED.run : SPEED.walk) * ease
    const a = 1 - Math.exp(-dt * 12)
    this.vel.x += (dir.x * speed - this.vel.x) * a
    this.vel.z += (dir.z * speed - this.vel.z) * a
    if (!moving && this.vel.lengthSq() < 0.0004) this.vel.set(0, 0, 0)
    if (moving) this.turnTo(Math.atan2(dir.x, dir.z), dt)
    // talking, "look here", or standing still a while: turn to face the viewer
    else if (this.state === 'idle' && (talking || this.clock < this.lookUntil)) this.turnTo(this.faceCamera(), dt * 0.8)
    else if (this.state === 'idle' && this.standingStill()) this.turnTo(this.faceCamera(), dt * 0.35)
    if (dt > 0) {
      const ground = moveBody(this.pos, this.vel.x * dt, this.vel.z * dt, this.desk, this.bounds)
      if (ground < this.pos.y - 0.05) return 'fall'
      this.pos.y = ground
    }
    this.syncClipRate()
    if (duck) return moving ? 'sneak' : 'duck'
    if (!moving) return 'idle'
    return run ? 'run' : 'walk'
  }

  /** Scale walk/run/sneak playback to the real ground speed so feet don't slide */
  private syncClipRate() {
    const cur = this.avatar.current
    if (cur !== 'walk' && cur !== 'run' && cur !== 'sneak') return
    const a = this.avatar.actions.get(cur)
    if (!a) return
    const v = Math.hypot(this.vel.x, this.vel.z)
    a.timeScale = THREE.MathUtils.clamp(v / CLIP_SPEED[cur], 0.3, 1.9)
  }

  /** Airborne integration. Returns true on landing. */
  airMove(dt: number) {
    const dir = this.inputDir(_dir)
    if (dir.lengthSq() > 0) {
      const a = 1 - Math.exp(-dt * 4)
      const sp = Math.max(SPEED.airControl, Math.hypot(this.vel.x, this.vel.z))
      this.vel.x += (dir.x * sp - this.vel.x) * a
      this.vel.z += (dir.z * sp - this.vel.z) * a
      this.turnTo(Math.atan2(dir.x, dir.z), dt)
    }
    this.vel.y -= GRAVITY * dt
    this.pos.y += this.vel.y * dt
    const ground = moveBody(this.pos, this.vel.x * dt, this.vel.z * dt, this.desk, this.bounds)
    if (this.pos.y <= ground && this.vel.y <= 0) {
      this.pos.y = ground
      this.vel.y = 0
      return true
    }
    return false
  }

  /** Walk towards a point; true when arrived */
  walkTowards(target: THREE.Vector3, speed: number, dt: number) {
    _dir.set(target.x - this.pos.x, 0, target.z - this.pos.z)
    const d = _dir.length()
    if (d < 0.06) {
      this.vel.set(0, 0, 0)
      return true
    }
    _dir.divideScalar(d)
    const sp = Math.min(speed, d * 4)
    this.vel.set(_dir.x * sp, 0, _dir.z * sp)
    this.turnTo(Math.atan2(_dir.x, _dir.z), dt)
    this.pos.y = moveBody(this.pos, this.vel.x * dt, this.vel.z * dt, this.desk, this.bounds)
    this.syncClipRate()
    return false
  }

  /** Walking into the chair knocks it away and sets it spinning */
  private bumpChair() {
    if (!this.chairOn) return
    if (STATES[this.state].seated || this.state === 'walkToChair' || this.state === 'held') return
    if (this.pos.y > this.chair.seatY) return
    const c = this.chair.position
    const dx = c.x - this.pos.x
    const dz = c.z - this.pos.z
    const d = Math.hypot(dx, dz)
    if (d > CHAIR.bumpDist || d < 1e-4) return
    const nx = dx / d
    const nz = dz / d
    // only when actually walking into it (standing up next to it is not a bump)
    if (this.vel.x * nx + this.vel.z * nz < 0.25) return
    const overlap = CHAIR.bumpDist - d
    c.x += nx * overlap
    c.z += nz * overlap
    const speed = Math.hypot(this.vel.x, this.vel.z)
    // the bigger the hit, the harder the shove; side hits spin more
    const side = nx * this.vel.z - nz * this.vel.x
    // always some spin; a glancing hit spins it more and decides the direction
    const dirSign = Math.sign(side) || (Math.random() < 0.5 ? -1 : 1)
    this.chair.push(nx, nz, overlap * 6 + speed * 0.5, dirSign * Math.max(Math.abs(side) * 3, 1.5 + speed))
  }

  // ---------------------------------------------------------------- chair

  chairDistance() {
    return Math.hypot(this.chair.position.x - this.pos.x, this.chair.position.z - this.pos.z)
  }

  /** Root position such that the given clip's hips (start/end) land on the seat */
  seatRoot(clip: ClipKey, when: 'start' | 'end', out: THREE.Vector3) {
    const h = this.avatar.hipsOf(clip, when)
    const yaw = this.chair.yaw
    const seat = this.chair.seatPoint(_a)
    out.set(
      seat.x - (Math.cos(yaw) * h.x + Math.sin(yaw) * h.z),
      0,
      seat.z - (-Math.sin(yaw) * h.x + Math.cos(yaw) * h.z),
    )
    return out
  }

  /** Where he stands to sit down on the chair (the clip's start spot) */
  chairStandPoint(out: THREE.Vector3) {
    return this.seatRoot('sitDown', 'start', out)
  }

  /**
   * Is there room to stand `front` metres in front of the seat? If not (chair tucked
   * under the desk), roll the chair straight back a bit. Returns true while it moves.
   */
  pullOutChair(dt: number, front: number) {
    if (!this.desk) return false
    const f = this.chair.forward(_fwd)
    const seat = this.chair.seatPoint(_b)
    const blocked = () => this.desk!.heightUnder(seat.x + f.x * front, seat.z + f.z * front, BODY_RADIUS) > STEP_UP
    if (!blocked()) return false
    const step = Math.min(dt * 1.1, 0.05)
    this.chair.position.addScaledVector(f, -step)
    this.chair.vel.set(0, 0)
    return true
  }

  /** Seated at the desk: scoot the chair back in towards its tucked-in home */
  scootIn(dt: number) {
    const c = this.chair
    if (c.position.distanceTo(c.home) > 0.7 || Math.abs(angleDiff(c.yaw, c.homeYaw)) > 0.5) return
    _a.subVectors(c.home, c.position).setY(0)
    const d = _a.length()
    if (d < 0.005) return
    c.position.addScaledVector(_a, Math.min(1, (dt * 0.35) / d))
    c.turnTowards(c.homeYaw, 2, dt)
  }

  setSeatAnchor(w: number) {
    this.seatW = w
  }

  /** Seated family: root and facing ride along with the chair */
  followChair(clip: ClipKey) {
    this.seatRoot(clip, 'start', this.pos)
    this.yaw = this.chair.yaw
    this.seatW = 1
  }

  atDesk() {
    return this.chair.isHome(0.45) && Math.abs(angleDiff(this.chair.yaw, this.chair.homeYaw)) < 0.7
  }

  /** Steer the chair from the keys. Returns true while there is input. */
  driveChair(dt: number) {
    const dir = this.inputDir(_dir)
    if (dir.lengthSq() === 0) return false
    const sp = this.keys.shift ? CHAIR.rideFast : CHAIR.ride
    this.chairDrive = new THREE.Vector2(dir.x * sp, dir.z * sp)
    this.chair.turnTowards(Math.atan2(dir.x, dir.z), 5, dt)
    return true
  }

  stopDriving() {
    this.chairDrive = null
  }

  // ---------------------------------------------------------------- shelf

  canGrabShelf() {
    if (!this.desk || this.clock - this.hangReleasedAt < 0.6) return false
    const s = this.desk.shelf
    _a.subVectors(this.pos, s.grip)
    const along = _a.x * s.along.x + _a.z * s.along.z
    const out = _a.x * s.out.x + _a.z * s.out.z
    const hands = this.pos.y + REACH
    return (
      Math.abs(along) < s.halfLength - 0.05 &&
      out > -0.15 && out < 0.6 &&
      hands > s.grip.y - 0.05 && hands < s.grip.y + 0.7 &&
      this.pos.y < s.grip.y - 1.2
    )
  }

  startHang() {
    const s = this.desk!.shelf
    _a.subVectors(this.pos, s.grip)
    const along = THREE.MathUtils.clamp(_a.x * s.along.x + _a.z * s.along.z, -s.halfLength + 0.18, s.halfLength - 0.18)
    this.hangGrip.copy(s.grip).addScaledVector(s.along, along).addScaledVector(s.out, 0.03)
    this.hangGrip.y += 0.02
  }

  hangUpdate(dt: number) {
    const s = this.desk!.shelf
    this.turnTo(Math.atan2(-s.out.x, -s.out.z), dt * 2)
    this.hangW = Math.min(1, this.t / 0.18)
    // small decaying swing
    const swing = Math.sin(this.t * 4.2) * 0.12 * Math.exp(-this.t * 1.2)
    this.avatar.pivot.quaternion.setFromAxisAngle(_axis.set(1, 0, 0), swing)
  }

  releaseHang() {
    const s = this.desk!.shelf
    this.pos.copy(this.avatar.root.position)
    this.vel.set(s.out.x * 0.8, 0, s.out.z * 0.8)
    this.hangReleasedAt = this.clock
  }

  // ---------------------------------------------------------------- held / thrown

  heldUpdate(dt: number) {
    const a = 1 - Math.exp(-dt * 25)
    _a.copy(this.pos)
    this.pos.lerp(this.holdTarget, a)
    const ground = supportAt(this.pos.x, this.pos.z, this.desk)
    this.pos.y = Math.max(ground, this.pos.y)
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, this.bounds.minX + BODY_RADIUS, this.bounds.maxX - BODY_RADIUS)
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, this.bounds.minZ + BODY_RADIUS, this.bounds.maxZ - BODY_RADIUS)
    if (dt > 0) {
      _b.subVectors(this.pos, _a).divideScalar(dt)
      this.vel.lerp(_b, 0.35)
    }
    this.yaw += angleDiff(Math.atan2(this.rig.camera.position.x - this.pos.x, this.rig.camera.position.z - this.pos.z), this.yaw) * a * 0.3
    this.avatar.pivot.quaternion.setFromAxisAngle(_axis.set(0, 0, 1), Math.sin(this.clock * 9) * 0.08)
  }

  /** Let go of the mouse: drop softly or fly */
  release() {
    if (this.state !== 'held') return
    const v = this.vel.length()
    this.vel.clampLength(0, 9)
    if (v < 1.2 && this.pos.y < 0.4) this.go('idle')
    else this.go('thrown')
  }

  startTumble() {
    _axis.set(this.vel.z, 0, -this.vel.x)
    if (_axis.lengthSq() < 1e-4) _axis.set(1, 0, 0)
    this.tumbleAxis.copy(_axis.normalize())
    this.tumbleAngle = 0
    this.tumbleSpeed = Math.min(14, Math.hypot(this.vel.x, this.vel.z) * 2.2 + 2)
    this.resting = 0
  }

  /** Ballistic flight with bounces off the play-area edges, desk and floor. True when he has settled. */
  thrownUpdate(dt: number) {
    const b = this.bounds
    this.vel.y -= GRAVITY * dt
    const nx = this.pos.x + this.vel.x * dt
    const nz = this.pos.z + this.vel.z * dt
    const h = (x: number, z: number) => (this.desk ? this.desk.heightUnder(x, z, BODY_RADIUS) : 0)
    if (h(nx, this.pos.z) > this.pos.y + 0.1) { this.vel.x *= -0.5; this.tumbleSpeed *= -0.7 } else this.pos.x = nx
    if (h(this.pos.x, nz) > this.pos.y + 0.1) { this.vel.z *= -0.5; this.tumbleSpeed *= -0.7 } else this.pos.z = nz
    this.pos.y += this.vel.y * dt
    const r = BODY_RADIUS
    if (this.pos.x < b.minX + r) { this.pos.x = b.minX + r; this.vel.x = Math.abs(this.vel.x) * 0.6; this.tumbleSpeed *= -0.7 }
    if (this.pos.x > b.maxX - r) { this.pos.x = b.maxX - r; this.vel.x = -Math.abs(this.vel.x) * 0.6; this.tumbleSpeed *= -0.7 }
    if (this.pos.z < b.minZ + r) { this.pos.z = b.minZ + r; this.vel.z = Math.abs(this.vel.z) * 0.6 }
    if (this.pos.z > b.maxZ - r) { this.pos.z = b.maxZ - r; this.vel.z = -Math.abs(this.vel.z) * 0.6 }
    if (this.pos.y > b.ceiling) { this.pos.y = b.ceiling; this.vel.y = -Math.abs(this.vel.y) * 0.5 }
    const ground = supportAt(this.pos.x, this.pos.z, this.desk)
    let onGround = false
    if (this.pos.y <= ground) {
      this.pos.y = ground
      if (this.vel.y < -2.5) {
        this.vel.y = -this.vel.y * 0.42
        this.vel.x *= 0.7
        this.vel.z *= 0.7
      } else {
        this.vel.y = 0
        onGround = true
        const f = Math.exp(-dt * 6)
        this.vel.x *= f
        this.vel.z *= f
      }
    }
    // Tumble in the air, then roll back upright to the nearest full turn
    if (!onGround) {
      this.tumbleAngle += this.tumbleSpeed * dt
      this.tumbleSpeed *= Math.exp(-dt * 0.6)
    } else {
      const k = Math.round(this.tumbleAngle / (Math.PI * 2)) * Math.PI * 2
      this.tumbleAngle += (k - this.tumbleAngle) * (1 - Math.exp(-dt * 7))
      this.resting += dt
    }
    this.avatar.pivot.quaternion.setFromAxisAngle(this.localAxis(), this.tumbleAngle)
    const upright = Math.abs(this.tumbleAngle - Math.round(this.tumbleAngle / (Math.PI * 2)) * Math.PI * 2) < 0.05
    return onGround && upright && this.resting > 0.5 && Math.hypot(this.vel.x, this.vel.z) < 0.25 && this.t > this.avatar.duration('fall') * 0.6
  }

  /** Tumble axis expressed in the root's local frame (root is yawed) */
  private localAxis() {
    return _axis.copy(this.tumbleAxis).applyAxisAngle(_b.set(0, 1, 0), -this.yaw)
  }

  // ---------------------------------------------------------------- procedural layers

  private applyLayers(dt: number) {
    const av = this.avatar
    const root = av.root

    // 6. arms never above the shoulders (not while hanging, on his hands or lying down)
    if (!['hanging', 'handstand', 'lying', 'sideLying'].includes(this.state)) {
      root.updateMatrixWorld(true)
      limitArms(av)
    }

    // 3. legs paddle while the chair rolls (additive on top of the sit clip)
    if (this.state === 'ridingChair' || (this.state === 'seated' && this.chair.vel.length() > 0.1)) {
      const sp = this.chair.vel.length()
      const amt = Math.min(sp / CHAIR.ride, 1)
      this.paddlePhase += dt * (5 + sp * 4)
      root.updateMatrixWorld(true)
      _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
      for (const [side, off] of [['Left', 0], ['Right', Math.PI]] as const) {
        const s = Math.sin(this.paddlePhase + off)
        av.rotateBoneWorld(`${side}UpLeg`, _q.setFromAxisAngle(_right, -s * 0.38 * amt))
        av.rotateBoneWorld(`${side}Leg`, _q.setFromAxisAngle(_right, Math.max(0, s) * 0.55 * amt))
      }
    }

    // 4. hanging: arms up, hands on the shelf, knees tucked a bit
    if (this.state === 'hanging') {
      av.armsUp(this.hangW)
      root.updateMatrixWorld(true)
      av.boneWorld('LeftHand', _a)
      av.boneWorld('RightHand', _b)
      _a.add(_b).multiplyScalar(0.5)
      const k = this.hangW
      root.position.x += (this.hangGrip.x - _a.x) * k
      root.position.y += (this.hangGrip.y - _a.y) * k
      root.position.z += (this.hangGrip.z - _a.z) * k
      this.pos.copy(root.position)
    }

    // 1. seat anchor: hips x/z onto the seat point
    const seatW = STATES[this.state].seated ? this.seatW : 0
    if (seatW > 0.001) {
      root.updateMatrixWorld(true)
      av.boneWorld('Hips', _h)
      const seat = this.chair.seatPoint(_a)
      root.position.x += (seat.x - _h.x) * seatW
      root.position.z += (seat.z - _h.z) * seatW
      root.updateMatrixWorld(true)
      // 7. down onto the seat (each clip has its own hip height), knees take up the difference
      av.boneWorld('Hips', _h)
      const drop = _h.y - (this.chair.seatY + this.chair.wobbleY + this.chair.lift + SEAT.hipAbove)
      if (drop > 0) sinkIntoSeat(av, drop * seatW)
    }

    // procedural wave / recline (replace clips that lift the arms)
    const waving = this.state === 'wave' && this.t < WAVE_TIME - 0.35
    this.waveW += ((waving ? 1 : 0) - this.waveW) * (1 - Math.exp(-dt * 7))
    if (this.state !== 'wave' && this.waveW < 0.01) this.waveW = 0
    if (this.waveW > 0.002) {
      root.updateMatrixWorld(true)
      waveArm(av, this.waveW, this.t)
    }
    this.reclineW += ((this.state === 'leaningBack' ? 1 : 0) - this.reclineW) * (1 - Math.exp(-dt * 3))
    if (this.reclineW > 0.002 && seatW > 0.001) {
      root.updateMatrixWorld(true)
      recline(av, this.reclineW)
    }
    // seated away from the keyboard, and while sitting down / standing up: hands on
    // the thighs (the transition clips reach back for the seat – behind the chair back)
    const lap = (this.state === 'seated' || this.state === 'ridingChair') && this.typing.w < 0.5 && this.t > 0.3
    const transit = this.state === 'sittingDown' || this.state === 'standingUp'
    this.lapW += ((lap || transit ? 1 : 0) - this.lapW) * (1 - Math.exp(-dt * (transit ? 8 : 4)))
    if (this.lapW > 0.002 && (seatW > 0.001 || transit) && this.reclineW < 0.05) {
      root.updateMatrixWorld(true)
      // sitting down: from the first moment; standing up: let go as he rises
      const k = this.state === 'sittingDown' ? Math.min(1, this.t * 4) : this.state === 'standingUp' ? Math.max(0, 1 - this.avatar.progress('standUp') * 1.5) : 1
      recline(av, this.lapW * (1 - this.typing.w) * k, 0)
    }
    // sipping: the free hand rests on the thigh
    if (this.state === 'sipping' && seatW > 0.001) {
      root.updateMatrixWorld(true)
      recline(av, Math.min(1, this.t * 2), 0, ['Left'])
    }

    // lying: the clip ends propped ~20 cm up; settle the body onto the floor
    if (this.state === 'lying') {
      root.updateMatrixWorld(true)
      av.boneWorld('Hips', _h)
      // only the last few cm (never while the clip is still on its way down)
      const drop = THREE.MathUtils.clamp(_h.y - this.pos.y - 0.11, 0, 0.1)
      if (drop > 0) {
        root.position.y -= drop
        root.updateMatrixWorld(true)
      }
    }

    // stand tall + look into the camera when still
    const still = this.state === 'idle' && (this.standingStill() || this.clock < this.lookUntil || this.clock < this.talkUntil)
    this.tallW += ((still ? 1 : 0) - this.tallW) * (1 - Math.exp(-dt * (still ? 2.5 : 8)))
    const looking = still || (this.state === 'wave' && this.t > 0.2)
    this.lookW += ((looking ? 1 : 0) - this.lookW) * (1 - Math.exp(-dt * 3))
    if (this.state !== 'idle') this.tallW = Math.min(this.tallW, this.state === 'wave' ? 1 : 0)
    if (this.tallW > 0.002) {
      root.updateMatrixWorld(true)
      standTall(av, this.tallW)
      // the wave owns the right arm; otherwise both arms hang relaxed
      if (this.state === 'idle') relaxArms(av, this.tallW)
    }
    if (this.lookW > 0.002 && !this.seatedNow) {
      root.updateMatrixWorld(true)
      lookAt(av, this.lookTarget, this.lookW)
    }

    // drinking: hand to the mouth with the elbow down (the clips lift it over the head)
    if (this.state === 'drinking' || this.state === 'sipping') {
      const side = this.state === 'drinking' ? 'Left' : 'Right'
      root.updateMatrixWorld(true)
      const w = THREE.MathUtils.smoothstep(handRaise(av, side), 0, 1)
      handToMouth(av, side, w)
    }

    // pulling the page: both hands forward and down, gripping the bottom edge of the picture
    if (this.state === 'pulling') {
      root.updateMatrixWorld(true)
      pullArms(av, this.pullDir, Math.min(1, this.t * 4))
    }

    // 8. typing at the desk
    const typing = this.state === 'seated' && this.t > 0.5 && this.atDesk() && !!this.desk
    this.typing.update(dt, typing, this.clock)
    if (this.desk && this.typing.w > 0.002) {
      root.updateMatrixWorld(true)
      this.typing.apply(av, this.desk)
    }

    // 2. settle: keep the hips where they were while leaving the seat
    if (this.settleW > 0.001) {
      root.updateMatrixWorld(true)
      av.boneWorld('Hips', _h)
      root.position.x += (this.settle.x - _h.x) * this.settleW
      root.position.z += (this.settle.z - _h.z) * this.settleW
      this.settleW = Math.max(0, this.settleW - dt / 0.35)
    }
    root.updateMatrixWorld(true)
    this.placeMug()
  }

  /**
   * Mug in the drinking hand while a drink clip plays (Stand_and_Drink uses the
   * left hand, Sit_and_Drink the right). Placed in world space, not in the bone's
   * own axes: just past the wrist along the forearm, upright, handle towards the
   * wrist, tipped towards the mouth as the hand comes up.
   */
  private placeMug() {
    const show = this.state === 'drinking' || this.state === 'sipping'
    this.mug.visible = show
    if (!show) return
    const side = this.state === 'drinking' ? 'Left' : 'Right'
    const av = this.avatar
    const hand = av.bones[`${side}Hand`]
    const fore = av.bones[`${side}ForeArm`]
    const head = av.bones.Head
    if (!hand || !fore || !head) return
    hand.getWorldPosition(_a)
    fore.getWorldPosition(_b)
    _dir.subVectors(_a, _b).normalize()
    const pos = _a.clone().addScaledVector(_dir, MUG.reach)
    pos.y += MUG.lift
    // tip towards the mouth when the hand is up near the face
    head.getWorldPosition(_b)
    const mouth = _b.clone()
    mouth.y += MUG.mouthUp
    const near = THREE.MathUtils.clamp(1 - (mouth.distanceTo(pos) - 0.12) / 0.25, 0, 1)
    const up = _axis.set(0, 1, 0).lerp(_b.subVectors(mouth, pos).normalize(), near * MUG.tip).normalize()
    // handle (+x) towards the wrist, across the mug's axis
    const xAxis = _right.subVectors(_a, pos)
    xAxis.addScaledVector(up, -xAxis.dot(up))
    if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0)
    xAxis.normalize()
    const zAxis = _fwd.crossVectors(xAxis, up)
    const m = new THREE.Matrix4().makeBasis(xAxis, up, zAxis)
    _q.setFromRotationMatrix(m)
    av.root.updateMatrixWorld(true)
    this.mug.position.copy(av.root.worldToLocal(pos))
    av.root.getWorldQuaternion(_q2).invert()
    this.mug.quaternion.copy(_q2.multiply(_q))
  }

  // ---------------------------------------------------------------- UI helpers

  nearChair() {
    return this.chairDistance() < CHAIR.sitReach
  }

  nearDesk() {
    return !!this.desk && this.desk.near(this.pos, 0.6)
  }

  nearShelf() {
    if (!this.desk) return false
    const s = this.desk.shelf
    _a.subVectors(this.pos, s.grip)
    const along = _a.x * s.along.x + _a.z * s.along.z
    const out = _a.x * s.out.x + _a.z * s.out.z
    return Math.abs(along) < s.halfLength + 0.2 && out > -0.2 && out < 0.9
  }

  /**
   * Page-scroll intent: +1 = walking/riding down against the front edge,
   * -1 = moving up (the mount only scrolls up while the scene is partly above the fold).
   */
  scrollIntent() {
    if (!['walk', 'run', 'sneak', 'ridingChair'].includes(this.state)) return 0
    const { y } = this.axis()
    if (y < 0) return -1
    if (y === 0) return 0
    const p = STATES[this.state].seated ? this.chair.position : this.pos
    const r = STATES[this.state].seated ? CHAIR_RADIUS : BODY_RADIUS
    return this.bounds.maxZ - r - p.z < 0.25 ? 1 : 0
  }
}
