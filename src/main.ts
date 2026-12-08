import './style.css'
import * as THREE from 'three'
import { Character } from './character'
import type { Emote, AnimationDef } from './emotes'
import { Interactable, InteractionManager } from './interactable'
import { INTERACTABLES } from './data/interactables'
import {
  DROP_DISTANCE, CHARACTER_HEIGHT, PLAYER_SPEED, SPRINT_MULTIPLIER,
  JUMP_FORCE, GRAVITY, CROUCH_HEIGHT, PRONE_HEIGHT,
} from './constants'
import { scene, camera, renderer, registerCollidable, refreshCollidableFor, sceneObjects } from './scene'
import { initChat, addChatMessage, addChatCommand, isChatActive } from './ui/chat'
import { initEmotePanel, emotePanel } from './ui/emotePanel'
import { initMenu } from './ui/menu'
import { initFullscreen, fullscreenHooks } from './ui/fullscreen'
import { initKeyboard, toggleFpsMode, isAiming, cancelAim, isFpsMode, cam, keys, actionHooks, wantsPointerLock, lockPointer } from './input/keyboard'
import { props } from './props'
import { initTouch } from './input/touch'
import { initTouchAim } from './input/touchAim'
import { initGamepad } from './input/gamepad'
import { initLoop, startLoop } from './loop'
import { switchEnvironment, envState } from './environment'
import { registerProp, propFor } from './props'
import { Weapon } from './weapon'
import { Arsenal } from './weapon/arsenal'
import { damageables, onHit } from './weapon/damage'
import { initTps, tpsApi } from './tps'
import { vehicleHooks } from './tps/vehicleSim'
import { multiplayerHost } from './net/enabled'
import { MAPS, initMaps, switchMap, leaveMap, currentMap, onMapChange, mapCommand, mapDebug, loadMapDef } from './maps'
import { readCustomMap } from './maps/custom'
import { menuEl } from './ui/menu'
import { hintText, onSettingsChange } from './input/settings'
import { initWeather } from './env'

// --- Player state ---
const player = {
  position: new THREE.Vector3(0, 0, 0),
  velocity: new THREE.Vector3(),
  facingYaw: 0,  // direction character faces (only changes with movement/both-mouse)
  height: CHARACTER_HEIGHT,
  speed: PLAYER_SPEED,
  sprintMultiplier: SPRINT_MULTIPLIER,
  crouchHeight: CROUCH_HEIGHT,
  standHeight: CHARACTER_HEIGHT,
  jumpForce: JUMP_FORCE,
  gravity: GRAVITY,
  isGrounded: true,
  isCrouching: false,
  isSprinting: false,
  isProne: false,
  proneHeight: PRONE_HEIGHT,
}

// the desktop hint line follows the key settings (the same text as index.html until a key is changed)
onSettingsChange(() => { document.getElementById('instructions')!.textContent = hintText() })

// --- Interactions ---
const interactions = new InteractionManager()

// --- Character (animated model) ---
const character = new Character()

// --- Interaction state ---
const interactionState = {
  isSitting: false,
  isRiding: false,
  ridingItem: null as Interactable | null,
}

// Interaction animations (lazy-loaded on first use)
const interactionAnims: Record<string, AnimationDef> = {
  sit: { command: '/sit', file: 'sit.glb', loop: true },
  rifleHold: { command: '/riflehold', file: 'rifle-hold.glb', loop: true },
  rifleAim: { command: '/rifleaim', file: 'rifle-aim.glb', loop: true },
}

// --- Emote panel ---
async function triggerEmote(emote: Emote) {
  if (interactionState.isSitting || interactionState.isRiding) {
    addChatMessage('* Stand up first (press G)', 'system-msg')
    return
  }
  await character.loadEmote(emote) // lazy-load on first use (no-op if already loaded)
  character.playEmote(emote)
  addChatMessage(`* Daniel ${emote.name.toLowerCase()}s`, 'emote-msg')
  emotePanel.classList.add('hidden')
}

async function handleInteraction() {
  // Horses standing in the arena: G rides (the rifle is holstered as on the summoned one), G again gets off
  if (tpsApi.stable?.ridden && tpsApi.mount.mounted) { tpsApi.mount.dismount('* Dismounted'); return }
  const near = interactions.nearestItem
  if (near?.config.type === 'mount' && !interactionState.isSitting && !interactionState.isRiding) {
    tpsApi.stable.ride(near)
    return
  }

  const item = interactions.activeItem

  // Already interacting → stop
  if (item) {
    // Always reset item and character state
    item.isActive = false
    interactions.activeItem = null
    character.stopEmote()
    void character.setUpperBody(null)

    if (interactionState.isSitting) {
      interactionState.isSitting = false
      player.position.x += 1
      player.position.y = 0
      addChatMessage('* Stood up', 'system-msg')
    } else if (interactionState.isRiding && interactionState.ridingItem?.model) {
      interactionState.isRiding = false
      interactionState.ridingItem.model.position.set(player.position.x + 1, 0, player.position.z)
      interactionState.ridingItem.model.rotation.set(0, 0, 0)
      refreshCollidableFor(interactionState.ridingItem.model)
      interactionState.ridingItem = null
      player.position.y = 0
      addChatMessage('* Stopped riding', 'system-msg')
    } else if (item.config.type === 'hold' && item.model) {
      // Detach from bone, drop in front of player
      const dropDir = new THREE.Vector3(Math.sin(player.facingYaw), 0, Math.cos(player.facingYaw))
      const dropPos = player.position.clone().add(dropDir.multiplyScalar(item.config.carry ? 0.8 : DROP_DISTANCE))
      item.detach(scene, dropPos)
      const body = propFor(item)
      if (body) {
        // a prop is dropped from hand height and lands by itself
        item.model.position.y = 0.9
        body.vel.set(0, 0, 0)
      } else refreshCollidableFor(item.model)
      if (isAiming()) cancelAim()
      addChatMessage(`* Dropped ${item.config.name}`, 'system-msg')
    }
    return
  }

  // Not interacting → pick up nearest
  const nearest = interactions.nearestItem
  if (!nearest || !nearest.model) return

  if (nearest.config.type === 'sit') {
    // Move player to chair position, raise Y so character sits ON the seat
    // Chair seat is ~0.45m high. crouchIdle lowers hips ~0.35m from standing.
    // Setting player.position.y = 0.35 puts feet above ground so hips land on seat.
    if (nearest.model) {
      const chairPos = nearest.model.position.clone()
      player.position.set(chairPos.x, nearest.config.sitOffsetY ?? 0, chairPos.z)
      player.velocity.set(0, 0, 0)
      player.facingYaw = nearest.model.rotation.y // face chair direction
    }
    // Set all state BEFORE the await so a second G press during loading
    // takes the stand-up path instead of re-entering pickup (double-sit)
    interactionState.isSitting = true
    nearest.isActive = true
    interactions.activeItem = nearest
    await character.loadEmote(interactionAnims.sit)
    if (interactionState.isSitting) { // player may have stood up during the await
      character.playEmote(interactionAnims.sit)
      character.lockedEmote = true // don't cancel on camera movement
      addChatMessage(`* Sitting on ${nearest.config.name}`, 'system-msg')
    }

  } else if (nearest.config.type === 'ride') {
    // Keep skateboard in scene (not parented) - update position each frame
    interactionState.isRiding = true
    interactionState.ridingItem = nearest
    nearest.isActive = true
    interactions.activeItem = nearest
    player.position.y = nearest.config.rideHeight ?? 0 // stand on board
    addChatMessage(`* Riding ${nearest.config.name}!`, 'system-msg')

  } else if (nearest.config.type === 'hold') {
    // Attach to RightHand bone (confirmed exists via Playwright test)
    if (character.model && nearest.model) {
      nearest.model.quaternion.identity()
      nearest.attachToBone(character.model, nearest.config.attachBone || 'RightHand')
      if (!nearest.isActive) {
        // Bone found but attachToBone didn't set isActive - force it
        nearest.isActive = true
      }
    }
    interactions.activeItem = nearest
    // a small prop is just carried in the hand; the rifle gets its hold pose
    if (nearest.config.carry) {
      addChatMessage(`* Picked up ${nearest.config.name} (click to throw, G to drop)`, 'system-msg')
      return
    }
    // hold pose on the upper body only: he still walks and runs with his own legs
    await character.setUpperBody(interactionAnims.rifleHold)
    addChatMessage(`* Picked up ${nearest.config.name}`, 'system-msg')
  }
}

/** Throw the carried prop forward (where the camera looks in first person) */
function throwHeld() {
  const item = interactions.activeItem
  if (!item?.config.carry || !item.model) return
  const hand = new THREE.Vector3()
  item.model.getWorldPosition(hand)
  const dir = new THREE.Vector3()
  camera.getWorldDirection(dir)
  if (!isFpsMode()) dir.set(Math.sin(player.facingYaw), 0.35, Math.cos(player.facingYaw)).normalize()
  item.detach(scene, hand)
  item.model.position.copy(hand)
  const body = propFor(item)
  if (body) body.vel.copy(dir.multiplyScalar(8)).add(new THREE.Vector3(player.velocity.x, 1.5, player.velocity.z))
  item.isActive = false
  interactions.activeItem = null
  addChatMessage(`* Threw ${item.config.name}`, 'system-msg')
}

// --- Rifle: hold pose, viewmodel, shooting, shooting range ---
const weapon = new Weapon({ character, interactions, player })

/** Weapons 2: the rifle into his hands as G would (for drawing another weapon with empty hands) */
async function equipCarrier(): Promise<boolean> {
  const rifle = interactions.items.find((it) => it.config.type === 'hold' && !it.config.carry)
  if (!rifle?.model || !character.model || interactions.activeItem || interactionState.isSitting || interactionState.isRiding) return false
  rifle.model.quaternion.identity()
  rifle.attachToBone(character.model, rifle.config.attachBone || 'RightHand')
  rifle.isActive = true
  interactions.activeItem = rifle
  await character.setUpperBody(interactionAnims.rifleHold)
  return true
}

// --- Weapons 2: slots 1–7, hands, physics by material, health, pickups, fall damage, HUD ---
const arsenal = new Arsenal({
  weapon, character, interactions, player,
  equip: equipCarrier,
  say: (m) => addChatMessage(m, 'system-msg'),
  onHurt: () => tpsApi.damage(),
  // fall damage: a horse, a vehicle or a chair takes the landing (a vehicle's hard landing hurts the vehicle)
  carried: () => interactionState.isRiding || interactionState.isSitting || tpsApi.mount.mounted || !!tpsApi.vehicles.world.driven,
})
weapon.arsenal = arsenal
actionHooks.nextWeapon = () => arsenal.cycle(1)
actionHooks.prevWeapon = () => arsenal.cycle(-1)
weapon.react = (obj, dir, strength) => arsenal.physics.hit(obj, dir, strength)
// Vehicles 2 (src/tps/vehicleSim.ts): their blasts and the hurt they do go through the arsenal
vehicleHooks.explosion = (at, r) => arsenal.fx.explosion(at, r)
vehicleHooks.shake = (k) => arsenal.shake(k)
vehicleHooks.splash = (at, r, knock) => arsenal.physics.splash(at, r, knock)
vehicleHooks.hurt = (amount, from) => arsenal.health.damage(amount, from)

// --- Wire up modules (keydown order matters: keyboard → emote panel → chat → menu) ---
// Touch: tapping the "Tap to pick up / drop" prompt does what G does
{
  const pr = document.getElementById('interact-prompt')
  pr?.addEventListener('pointerdown', (e) => { if (pr.classList.contains('hidden')) return; e.preventDefault(); e.stopPropagation(); void handleInteraction() })
}
initKeyboard({ player, character, interactions, interactionAnims, handleInteraction, throwHeld, shoot: () => weapon.shoot(), reload: () => weapon.reload() })
initFullscreen()
// fullscreen is for playing: take the mouse too (first person, aiming, the shoulder range)
fullscreenHooks.entered = () => { if (wantsPointerLock()) void lockPointer() }
initTouch()
initTouchAim()
initGamepad()
initEmotePanel({ triggerEmote })
initChat({ character, player, triggerEmote, toggleFpsMode })
// --- Maps (src/maps, MAPS.md): /map <id>, the Esc menu, ?map=<id>; the server's choice in multiplayer ---
initMaps({
  player, character, interactions, state: interactionState, arsenal,
  stable: () => tpsApi.stable, mount: () => tpsApi.mount, release: handleInteraction,
  say: (m) => addChatMessage(m, 'system-msg'), multiplayer: !!multiplayerHost(),
})
addChatCommand(mapCommand)
// environments are the playground's skins: picking one goes back to the playground first
initMenu({
  switchEnvironment: (env) => { leaveMap(); switchEnvironment(env) },
  maps: { list: MAPS, current: currentMap, switchTo: (id) => void switchMap(id), onChange: onMapChange },
  game: {
    canRespawn: () => !arsenal.health.server,
    respawn: () => {
      // a spawn of this map (his team's on a team map), full health and ammo, camera behind him
      const s = arsenal.health.respawnNow()
      if (!s) return
      arsenal.refillAmmo()
      weapon.ammo = weapon.mag
      arsenal.applyLoadout()
      if (character.model) character.model.rotation.y = s.yaw
      cam.yaw = s.yaw + Math.PI
      addChatMessage('* Respawned', 'system-msg')
    },
    bots: () => bots().then((b) => (b.available ? b.list.length : null)),
    addBot: () => bots().then((b) => b.command('add')),
    clearBots: () => bots().then((b) => b.command('clear')),
    botLevel: () => bots().then((b) => b.level),
    nextBotLevel: () => bots().then((b) => b.setLevel(b.nextLevel())),
    allWeapons: () => arsenal.loadoutAll,
    setAllWeapons: (on) => arsenal.setLoadoutAll(on),
  },
})
// Time of day and weather (src/env): Esc menu buttons, ?env=night+rain, /weather; local to this player
initWeather({ menuEl, onMapChange, addChatCommand, say: (m) => addChatMessage(m, 'system-msg') })
// Third-person layer: sprint/slide/mantle, mount, camera rig (after the weapon: it gates shots)
initTps({ player, character, interactions, state: interactionState, weapon, say: (m) => addChatMessage(m, 'system-msg') })

// --- Load character + interactables ---
const loadingEl = document.createElement('div')
loadingEl.id = 'loading'
loadingEl.textContent = 'Loading model...'
document.body.appendChild(loadingEl)

// Load rigged model with Meshy animations
const gameLoaded = character.load(scene, {
  idle: '/models/animations/idle.glb',
  walk: '/models/animations/walk.glb',
  run: '/models/animations/run.glb',
  jump: '/models/animations/jump.glb',
  crouchIdle: '/models/animations/crouch-idle.glb',
  crouchWalk: '/models/animations/crouch-walk.glb',
  prone: '/models/animations/sleeping.glb',
}).then(async () => {
  loadingEl.textContent = 'Placing objects...'

  // Place interactable objects in scene (data-driven — see src/data/interactables.ts)
  const interactableItems = INTERACTABLES.map(({ config }) => new Interactable(config))

  await Promise.all(
    interactableItems.map((item, i) => item.load(scene, INTERACTABLES[i].spawnPosition))
  )

  for (const item of interactableItems) {
    interactions.add(item)

    // Register for collision — skipped while in use, refreshed when dropped/dismounted.
    // Small props are loose bodies instead: the player kicks them rather than bumping into them.
    if (item.model) {
      item.model.userData.skipWhenActive = item
      if (item.config.carry) registerProp(item, !!item.config.rolls)
      else registerCollidable(item.model)
    }
  }

  const rifle = interactableItems.find((it) => it.config.type === 'hold' && !it.config.carry)
  if (rifle) weapon.init(rifle)
  if (rifle) arsenal.init(rifle)

  // Weapons 2: loose things a shot knocks about (heavier ones move less)
  const MASS = [3, 4, 1, 1, 1.5] // cube, pillar, octahedron, icosahedron, torus knot
  sceneObjects.forEach((o, i) => arsenal.physics.add(o, MASS[i] ?? 1.5))
  for (const it of interactableItems) {
    if (!it.model) continue
    if (it.config.name === 'Chair') arsenal.physics.add(it.model, 2.2, it)
    if (it.config.name === 'Skateboard') arsenal.physics.add(it.model, 1.2, it)
  }
  // riderless horses flinch when hit, and at a blast nearby
  arsenal.physics.addReactor((obj) => tpsApi.stable.flinch(obj), (at, r) => tpsApi.stable.startle(at, r))

  // Log bone names for debugging attachments
  if (character.model) {
    const bones: string[] = []
    character.model.traverse((child: THREE.Object3D) => {
      if ((child as THREE.Bone).isBone) bones.push(child.name)
    })
    console.log('Character bones:', bones.join(', '))
  }

  loadingEl.remove()
  console.log('Character + objects loaded!')

  // ?map=arena1 starts on a map (offline; multiplayer follows the server)
  const startMap = new URLSearchParams(location.search).get('map')
  if (startMap === 'custom' && !multiplayerHost()) {
    // ?map=custom: the map editor's draft ("Play this map", src/maps/custom.ts)
    const def = readCustomMap()
    if (def) await loadMapDef(def)
    else addChatMessage('* No editor map to play (open /editor.html and press Play)', 'system-msg')
  } else if (startMap && !multiplayerHost()) await switchMap(startMap)
}).catch((err) => {
  loadingEl.textContent = 'Failed to load model'
  console.error(err)
})

// --- Multiplayer: opt-in (VITE_PARTY_HOST or ?mp=1, see NET.md); loaded only when on ---
const partyHost = multiplayerHost()
if (partyHost) {
  void import('./net/game').then((mp) => mp.initMultiplayer({
    host: partyHost, loaded: gameLoaded, player, character, interactions, interactionState, weapon, handleInteraction,
  }))
}

// --- Bots for testing (offline): /bot add, /bot remove, /bots N, /bots easy|normal|hard, B adds one (src/bots, loaded on first use) ---
let botsMod: Promise<typeof import('./bots')> | null = null
const bots = () => (botsMod ??= import('./bots')).then((m) => m.getBots({ character, interactions, player, weapon, arsenal, loaded: gameLoaded, say: (t) => addChatMessage(t, 'system-msg') }))
addChatCommand((text) => {
  const m = text.toLowerCase().trim().match(/^\/(bots?)(?:\s+(add|remove|clear|easy|normal|hard|\d+))?$/)
  if (!m) return false
  void bots().then((b) => b.command(m[2] ?? (m[1] === 'bots' ? 'list' : 'add')))
  return true
})
document.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyB' || e.repeat || isChatActive()) return
  void bots().then((b) => b.command('add'))
})
// Tab held = scoreboard (offline: him and the bots; online src/net/game.ts shows the server's)
const tabScore = (on: boolean) => (e: KeyboardEvent) => {
  if (e.code !== 'Tab' || e.repeat || (on && isChatActive())) return
  void bots().then((b) => b.showScore(on))
}
document.addEventListener('keydown', tabScore(true))
document.addEventListener('keyup', tabScore(false))

// --- Test hook (?test=1): read-only access for the screenshot/QA scripts ---
if (new URLSearchParams(location.search).has('test')) {
  ;(window as unknown as { __game: unknown }).__game = { THREE, scene, camera, player, character, interactions, interactionState, handleInteraction, throwHeld, cam, keys, props, toggleFpsMode, weapon, tps: tpsApi, arsenal, bots, renderer, maps: { switchMap, currentMap, loadDef: loadMapDef, debug: mapDebug }, damage: { damageables, onHit } }
}

// --- Start the game loop ---
initLoop({ player, character, interactions, state: interactionState, env: envState, weapon })
startLoop()

// --- Resize ---
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
})
