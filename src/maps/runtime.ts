import * as THREE from 'three'
import { scene, sky, dirLight, ambientLight, hemiLight, camera, registerBox, unregisterCollidables } from '../scene'
import { applySky, captureAtmosphere, restoreAtmosphere, envState, type AtmosphereSnapshot } from '../environment'
import { cam } from '../input/keyboard'
import { moveDir } from '../tps/locomotion'
import type { PlayerState } from '../loop'
import type { Character } from '../character'
import type { InteractionManager } from '../interactable'
import type { Arsenal } from '../weapon/arsenal'
import type { Pickup } from '../weapon/pickups'
import type { Stable, Placed } from '../tps/stable'
import type { MountSystem } from '../tps/mount'
import { mapHooks } from './hooks'
import type { MapDef } from './format'
import { buildMap, type BuiltMap } from './build'
import { SKIES, materials } from './palette'
import { MAP_ANCHOR_XYZ, mapAnchor } from './shared.ts'
import { preloadModels } from './assets/models'
import { rayGround } from './terrain'

/**
 * A loaded map: puts it in the world, parks the playground (hidden, its pickups
 * paused), and steps the map's physics every frame through mapHooks.step:
 * box collision (walls you slide along, tops you stand on, steps and ramps you
 * walk up, ceilings), water, jump pads, ladders, traps and kill volumes.
 * Unloading puts back exactly what was there.
 */

export interface MapDeps {
  player: PlayerState
  character: Character
  interactions: InteractionManager
  state: { isSitting: boolean; isRiding: boolean }
  arsenal: Arsenal
  stable: () => Stable
  mount: () => MountSystem
  /** G: stand up / get off (before a map change) */
  release: () => Promise<void> | void
  say: (m: string) => void
}

/**
 * Where maps sit in the world: south of the playground's middle, clear of its
 * props, range, pickups and horses, and inside WORLD_RADIUS (95 m, also the
 * server's bound) for a map within MAP_MAX_SIZE / mapMaxWidth (format.ts).
 */
export const MAP_ANCHOR = new THREE.Vector3(...MAP_ANCHOR_XYZ)
// (a large map, `extent: 'large'`, moves it to its own spot while it is loaded: shared.ts, mapAnchor)

/** Large maps: the sun's shadow covers this much round the player (m) and follows him */
const SHADOW_HALF = 60
/** Driving: the body is about this wide against map boxes (m) */
const VEHICLE_R = 1.0

/** Player radius against map boxes, what he steps up without jumping, how far he sticks going down */
const R = 0.4
const R_MAN = R
const STEP = 0.4
const SNAP = 0.32
const CLIMB = 3.2
const WATER_SPEED = 0.55
const SWIM_DEPTH = 1.25
const FIRE_DPS = 120

interface Active {
  map: BuiltMap
  pickups: Pickup[]
  horses: Placed[]
  vehicles: Placed[]
  hidden: THREE.Object3D[]
  skyAt: THREE.Vector3
  parkedPickups: Pickup[]
  atmosphere: AtmosphereSnapshot
}

let deps: MapDeps
let active: Active | null = null

/** Read by QA and the HUD */
export const mapState = {
  t: 0,
  inWater: false,
  swimming: false,
  onLadder: false,
  zone: '',
  padLaunches: 0,
  trapHits: 0,
  lastGrounded: true,
  lastY: 0,
  lastX: 0,
  lastZ: 0,
  padCooldown: 0,
  padFlight: null as null | { p0: THREE.Vector3; v0: THREE.Vector3; t: number },
  mpTrapCooldown: 0,
}

export function initRuntime(d: MapDeps) {
  deps = d
}

export function current() {
  return active?.map ?? null
}

/** Spawn points for (re)spawning: a random one, or the first of a team (`any`: a random one of the team's) */
export function pickSpawn(team?: string, any = false) {
  if (!active) return null
  const list = active.map.spawns.filter((s) => !team || s.team === team)
  const from = list.length ? list : active.map.spawns
  const s = from[team && !any ? 0 : Math.floor(Math.random() * from.length)]
  // map yaw: degrees clockwise from north → the model's facing (0 faces +z)
  return { p: s.p.clone(), yaw: Math.PI - s.yaw }
}

function hidePlayground(): THREE.Object3D[] {
  const keep = new Set<THREE.Object3D>([sky, camera])
  if (deps.character.model) keep.add(deps.character.model)
  for (const it of deps.interactions.items) if (it.config.name === 'Rifle' && it.model) keep.add(it.model)
  const hidden: THREE.Object3D[] = []
  for (const o of scene.children) {
    if (!o.visible || keep.has(o) || (o as THREE.Light).isLight) continue
    // effects (tracers, flashes, decals…) manage their own visibility: they carry a render order
    if (o.renderOrder !== 0 || (o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) continue
    o.visible = false
    hidden.push(o)
  }
  return hidden
}

export async function load(def: MapDef) {
  // the map's bought-in models first (cached; what does not arrive in time falls back)
  await preloadModels(def)
  if (active) unload()
  const { state } = deps
  if (state.isSitting || state.isRiding) await deps.release()
  const mount = deps.mount()
  if (mount.mounted) mount.dismount('')

  const atmosphere = captureAtmosphere()
  const hidden = hidePlayground()
  const parkedPickups = deps.arsenal.pickups.list.filter((p) => !p.off)
  for (const p of parkedPickups) p.off = true

  MAP_ANCHOR.set(...mapAnchor(def))
  const map = buildMap(def, MAP_ANCHOR)
  scene.add(map.group)
  for (const b of map.colliders) registerBox(b, map.group)
  mapHooks.hitMeshes = map.hitMeshes

  const amount = { weapon: { mg: 40, rl: 6, gr: 4, sn: 5 }, ammo: { mg: 50, rl: 5, gr: 3, sn: 5 } } as const
  const pickups = deps.arsenal.pickups.place(map.pickups.map((p) => ({
    kind: p.kind, weapon: p.weapon, pos: p.pos, respawn: p.respawn ?? 15,
    amount: p.amount ?? (p.kind === 'health' ? 25 : amount[p.kind][p.weapon ?? 'mg']),
  })))
  const horses = map.horses.map((h) => deps.stable().place(h.p.x, h.p.y, h.p.z, h.yaw))
  const vehicles = map.vehicles.map((v) => deps.stable().place(v.p.x, v.p.y, v.p.z, v.yaw, v.kind))
  // a large map is far from the world's middle: the sky dome goes with it
  const skyAt = sky.position.clone()
  if (map.large) sky.position.copy(MAP_ANCHOR)

  // sky, sun over the map (its shadows cover the map), ambient
  const sk = def.atmosphere.sky === 'playground' ? null : SKIES[def.atmosphere.sky]
  if (sk) {
    const sun = def.atmosphere.sun ? new THREE.Vector3(...def.atmosphere.sun).normalize().multiplyScalar(40) : sk.sunPosition
    applySky({ ...sk, fogDensity: def.atmosphere.fog ?? sk.fogDensity, sunPosition: sun.clone().add(MAP_ANCHOR) })
    ambientLight.color.set(sk.ambientColor)
    ambientLight.intensity = sk.ambientIntensity
    hemiLight.color.set(sk.hemiSky)
    hemiLight.groundColor.set(sk.hemiGround)
    hemiLight.intensity = sk.hemiIntensity
    scene.background = new THREE.Color(sk.fogColor)
  } else dirLight.position.add(MAP_ANCHOR)
  dirLight.target.position.copy(MAP_ANCHOR)
  dirLight.target.updateMatrixWorld()
  const half = map.large ? SHADOW_HALF : Math.max(def.size[0], def.size[1]) / 2 + 6
  const sc = dirLight.shadow.camera
  sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half
  sc.updateProjectionMatrix()
  dirLight.shadow.normalBias = 0.03
  if (map.large) {
    // the sun's offset from what it lights; the shadow box follows the player (step)
    sunOffset.subVectors(dirLight.position, dirLight.target.position).setLength(90)
    shadowFar = sc.far
    sc.far = 220
    sc.updateProjectionMatrix()
  }

  active = { map, pickups, horses, vehicles, hidden, parkedPickups, atmosphere, skyAt }
  envState.currentMap = def.id
  mapHooks.step = step
  mapHooks.active = map
  mapHooks.floorAt = map.floorAt
  mapHooks.unbounded = map.large
  const grid = map.terrain
  mapHooks.groundHit = grid ? (o, d, far) => rayGround(grid, MAP_ANCHOR, o, d, far) : null
  // offline respawns: anywhere on the map (your team's side on a team map with bots)
  deps.arsenal.spawnHook = () => pickSpawn(mapHooks.localTeam ?? undefined, true)
  respawnAt(pickSpawn('a') ?? pickSpawn()!)
  return map
}

function respawnAt(s: { p: THREE.Vector3; yaw: number }) {
  const { player } = deps
  player.position.copy(s.p)
  player.velocity.set(0, 0, 0)
  player.facingYaw = s.yaw
  if (deps.character.model) deps.character.model.rotation.y = s.yaw
  cam.yaw = s.yaw + Math.PI
  mapState.lastX = s.p.x
  mapState.lastY = s.p.y
  mapState.lastZ = s.p.z
  mapState.padFlight = null
}

export function unload() {
  if (!active) return
  const a = active
  active = null
  mapHooks.step = null
  mapHooks.hitMeshes = []
  mapHooks.active = null
  mapHooks.floorAt = null
  mapHooks.unbounded = false
  mapHooks.groundHit = null
  deps.arsenal.spawnHook = null
  const mount = deps.mount()
  if (mount.mounted) mount.dismount('')
  deps.stable().unplace(a.horses)
  deps.stable().unplace(a.vehicles)
  sky.position.copy(a.skyAt)
  if (a.map.large) {
    dirLight.shadow.camera.far = shadowFar
    dirLight.shadow.camera.updateProjectionMatrix()
  }
  deps.arsenal.pickups.remove(a.pickups)
  for (const p of a.parkedPickups) p.off = false
  unregisterCollidables(new Set([a.map.group]))
  a.map.group.removeFromParent()
  a.map.dispose()
  for (const o of a.hidden) o.visible = true
  restoreAtmosphere(a.atmosphere)
  MAP_ANCHOR.set(...MAP_ANCHOR_XYZ)
  envState.currentMap = 'playground'
  // back where the playground starts
  const { player } = deps
  player.position.set(0, 0, 0)
  player.velocity.set(0, 0, 0)
}

// ---- per frame ----

const sunOffset = new THREE.Vector3()
let shadowFar = 100

/** Large maps: the shadow box over the player, moved in whole shadow-map texels (no shimmer) */
function followShadow(p: THREE.Vector3) {
  const sc = dirLight.shadow.camera
  const texel = (sc.right - sc.left) / dirLight.shadow.mapSize.x
  const x = Math.round(p.x / texel) * texel, z = Math.round(p.z / texel) * texel
  dirLight.target.position.set(x, p.y, z)
  dirLight.target.updateMatrixWorld()
  dirLight.position.copy(dirLight.target.position).add(sunOffset)
}

const inXZ = (b: THREE.Box3, p: THREE.Vector3, m = 0) => p.x >= b.min.x - m && p.x <= b.max.x + m && p.z >= b.min.z - m && p.z <= b.max.z + m

function hurt(amount: number, from: string) {
  const h = deps.arsenal.health
  if (h.dead) return
  if (h.server) {
    // multiplayer: the server owns hp; a trap sends him back to a spawn instead
    if (mapState.mpTrapCooldown > 0) return
    mapState.mpTrapCooldown = 1
    const s = pickSpawn(mapHooks.localTeam ?? undefined, true)
    if (s) respawnAt(s)
    deps.say('* The trap got you')
    return
  }
  h.damage(amount, from)
}

function step(player: PlayerState, dt: number, ownsPosition: boolean) {
  const a = active
  if (!a) return
  const m = a.map
  mapState.t += dt
  if (m.waterMat) m.waterMat.uniforms.uTime.value = mapState.t
  ;(materials().glow as THREE.MeshStandardMaterial).emissiveIntensity = 0.75 + 0.35 * Math.sin(mapState.t * 3)
  if (mapState.padCooldown > 0) mapState.padCooldown -= dt
  if (mapState.mpTrapCooldown > 0) mapState.mpTrapCooldown -= dt

  // traps: flames on their cycle
  for (const t of m.traps) {
    const period = t.cycle[0] + t.cycle[1]
    const on = t.kind === 'spikes' || (mapState.t % period) < t.cycle[0]
    if (t.mesh) {
      t.mesh.visible = on
      if (on) t.mesh.scale.y = 0.85 + 0.15 * Math.sin(mapState.t * 23)
    }
    ;(t as { on?: boolean }).on = on
  }

  const p = player.position
  const v = player.velocity
  if (m.large) followShadow(p)
  if (mapHooks.paused) { mapState.lastX = p.x; mapState.lastY = p.y; mapState.lastZ = p.z; return }
  if (ownsPosition) { mapState.lastX = p.x; mapState.lastY = p.y; mapState.lastZ = p.z; return } // mantling: it moves him itself

  const prevY = mapState.lastY
  const wasGrounded = mapState.lastGrounded
  const H = player.height
  // driving: the body is wider than a man against walls, trees and rocks
  const mount = deps.mount()
  const R = mount.mounted && mount.horse?.ride ? VEHICLE_R : R_MAN

  // --- ladders: pushing toward one climbs it, pulling back climbs down, no input: hang on.
  // Moved here at a fixed speed (the loop's gravity does not apply on a ladder)
  mapState.onLadder = false
  let grounded = player.isGrounded
  for (const L of m.ladders) {
    // at a low frame rate one frame's step can carry him through the volume into what the
    // ladder leans on (the walls push him back after this): pushing into it from where he
    // stood last frame, on the ladder and below its top (not the hop over it), counts too
    if (!L.box.containsPoint(p) && !(prevY < L.top - 0.2 && moveDir.x * L.out.x + moveDir.z * L.out.z > 0.3 && L.box.containsPoint(_last.set(mapState.lastX, prevY, mapState.lastZ)))) continue
    mapState.onLadder = true
    mapState.padFlight = null
    const into = moveDir.x * L.out.x + moveDir.z * L.out.z
    const climb = into > 0.3 ? 1 : into < -0.3 ? -1 : 0
    p.y = Math.max(L.box.min.y, prevY + climb * CLIMB * dt)
    v.y = 0
    // at the top: a hop over the edge
    if (prevY >= L.top - 0.2 && climb > 0) { v.x = L.out.x * 3; v.z = L.out.z * 3; v.y = 4 }
    grounded = true
    break
  }

  // --- water: slower, and deep water floats him (feet below the surface, head out)
  mapState.inWater = false
  mapState.swimming = false
  for (const w of m.water) {
    if (!inXZ(w.box, p) || p.y >= w.top || p.y < w.box.min.y) continue
    mapState.inWater = true
    // move less than his legs say (frame-rate independent)
    p.x -= v.x * dt * (1 - WATER_SPEED)
    p.z -= v.z * dt * (1 - WATER_SPEED)
    if (v.y < -4) v.y = -4
    if (w.top - prevY > SWIM_DEPTH - 0.05 && !mapState.onLadder) {
      mapState.swimming = true
      // float up to swimming depth (a jump still kicks him out)
      if (v.y <= 1) {
        const target = w.top - SWIM_DEPTH
        p.y = prevY + (target - prevY) * Math.min(1, 4 * dt)
        v.y = 0
      }
      grounded = true
    }
    break
  }

  // --- jump-pad flight: on the exact arc the pad aimed (any frame rate), until he lands or hits something
  const flight = mapState.padFlight
  if (flight) {
    flight.t += dt
    const t = flight.t
    p.set(flight.p0.x + flight.v0.x * t, flight.p0.y + flight.v0.y * t - 10 * t * t, flight.p0.z + flight.v0.z * t)
    v.set(flight.v0.x, flight.v0.y - 20 * t, flight.v0.z)
    grounded = false
    if (t > 4) mapState.padFlight = null
  }

  // --- boxes, swept in short steps from where he ended last frame (no tunnelling through a
  // 0.3 m wall at a low frame rate): at each step stand on the highest top he can step or
  // fall onto, then push out of what is too tall to step on (keeping the speed along it)
  const tx = p.x, ty = p.y, tz = p.z
  const fx = mapState.lastX, fz = mapState.lastZ
  const dist = Math.hypot(tx - fx, tz - fz)
  const teleported = dist > 4 || Math.abs(ty - prevY) > 4
  const n = teleported ? 1 : Math.max(1, Math.ceil(dist / 0.12))
  if (!teleported) { p.x = fx; p.z = fz; p.y = prevY }
  let dy = teleported ? 0 : (ty - prevY) / n
  let fl = -Infinity
  for (let i = 0; i < n; i++) {
    if (!teleported) {
      p.x += (tx - fx) / n
      p.z += (tz - fz) / n
      p.y += dy
      fl = m.floorAt ? m.floorAt(p.x, p.y, p.z) : 0
      if (p.y < fl) p.y = fl
    }
    let onBox = false
    if (v.y <= 0 && !mapState.onLadder) {
      const reach = p.y - dy + STEP
      const low = p.y - (wasGrounded || grounded ? SNAP : 0) - 1e-4
      let best = -Infinity
      for (const b of m.colliders) {
        const top = b.max.y
        if (top > reach || top < low || top <= best) continue
        if (!inXZ(b, p, R * 0.5)) continue
        best = top
      }
      if (best > -Infinity) {
        p.y = best
        v.y = 0
        dy = 0
        grounded = true
        onBox = true
        if (mapState.padFlight) mapState.padFlight = null
      }
    }
    // terrain: down a slope he stays on the ground (as on stairs) instead of hopping off it,
    // unless something he can stand on (a bridge's deck) holds him
    if (m.terrain && !teleported && !onBox && v.y <= 0 && (wasGrounded || grounded) && !mapState.onLadder && !mapState.padFlight && p.y > fl && p.y - fl < SNAP + 0.25) {
      p.y = fl
      v.y = 0
      dy = 0
      grounded = true
    }
    resolveWalls(m.colliders, p, v, H, prevY, R)
  }
  player.isGrounded = grounded
  // blocked on the way (a wall, a ceiling): the arc is over, ordinary falling from here
  if (flight && mapState.padFlight && (Math.abs(p.x - tx) > 0.05 || Math.abs(p.z - tz) > 0.05 || Math.abs(p.y - ty) > 0.05) && !grounded) mapState.padFlight = null

  // --- jump pads (UT): stand on one, get thrown where it points
  if (mapState.padCooldown <= 0 && grounded) {
    for (const pad of m.pads) {
      if (Math.hypot(p.x - pad.pos.x, p.z - pad.pos.z) > pad.radius || Math.abs(p.y - pad.pos.y) > 0.3) continue
      v.copy(pad.vel)
      player.isGrounded = false
      mapState.padCooldown = 0.5
      mapState.padLaunches++
      mapState.padFlight = { p0: pad.pos.clone(), v0: pad.vel.clone(), t: 0 }
      break
    }
  }

  // --- traps and kill volumes (feet a little up, so standing in it counts)
  const probe = _probe.set(p.x, p.y + 0.15, p.z)
  for (const t of m.traps) {
    if (!(t as { on?: boolean }).on || !t.box.containsPoint(probe)) continue
    mapState.trapHits++
    if (t.kind === 'spikes') hurt(999, 'the spikes')
    else hurt(FIRE_DPS * dt, 'the fire')
  }
  for (const k of m.kill) if (k.containsPoint(probe)) hurt(999, 'the drop')
  if (p.y < -20) hurt(999, 'the void')

  // --- keep him on the map
  const bx = m.bounds
  if (p.x < bx.min.x + R) { p.x = bx.min.x + R; v.x = Math.max(0, v.x) }
  if (p.x > bx.max.x - R) { p.x = bx.max.x - R; v.x = Math.min(0, v.x) }
  if (p.z < bx.min.z + R) { p.z = bx.min.z + R; v.z = Math.max(0, v.z) }
  if (p.z > bx.max.z - R) { p.z = bx.max.z - R; v.z = Math.min(0, v.z) }

  // --- callout he is in (first match)
  mapState.zone = ''
  for (const z of m.zones) if (inXZ(z.box, p)) { mapState.zone = z.name; break }

  mapState.lastX = p.x
  mapState.lastY = p.y
  mapState.lastZ = p.z
  mapState.lastGrounded = player.isGrounded
}

/** Out of every box too tall to step onto; head stops under an underside while rising */
function resolveWalls(boxes: THREE.Box3[], p: THREE.Vector3, v: THREE.Vector3, H: number, prevY: number, R = R_MAN) {
  for (const b of boxes) {
    if (b.max.y <= p.y + STEP || b.min.y >= p.y + H) continue
    if (v.y > 0 && prevY + H <= b.min.y + 0.06 && inXZ(b, p, -0.05)) {
      p.y = b.min.y - H
      v.y = 0
      continue
    }
    const cx = Math.min(Math.max(p.x, b.min.x), b.max.x)
    const cz = Math.min(Math.max(p.z, b.min.z), b.max.z)
    let nx = p.x - cx, nz = p.z - cz
    const d2 = nx * nx + nz * nz
    if (d2 >= R * R) continue
    let push: number
    if (d2 > 1e-10) {
      const d = Math.sqrt(d2)
      nx /= d; nz /= d
      push = R - d
    } else {
      // inside: out through the nearest side
      const l = p.x - b.min.x, r = b.max.x - p.x, n = p.z - b.min.z, s = b.max.z - p.z
      const mn = Math.min(l, r, n, s)
      nx = mn === l ? -1 : mn === r ? 1 : 0
      nz = mn === n ? -1 : mn === s ? 1 : 0
      if (nx && nz) nz = 0
      push = mn + R
    }
    p.x += nx * push
    p.z += nz * push
    const vn = v.x * nx + v.z * nz
    if (vn < 0) { v.x -= vn * nx; v.z -= vn * nz }
  }
}

const _probe = new THREE.Vector3()
const _last = new THREE.Vector3()
