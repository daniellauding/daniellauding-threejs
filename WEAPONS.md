# Weapons 2

Quake-style arena layer on top of the railgun (`src/weapon/index.ts`, which works the
same as before whenever the railgun is out). Multiplayer details are in NET.md.

## Files

| File | What |
|---|---|
| `src/weapon/defs.ts` | the four weapons: magazine, ammo, rate, reload, damage, spread, splash |
| `src/weapon/arsenal.ts` | inventory, switching, firing slots 2–4, explosions, HUD/reticle, pickups, screen shake |
| `src/weapon/models.ts` | procedural low-poly models (rifle frame: barrel −X, grip ≈ (0.24, −0.08)) |
| `src/weapon/hands.ts` | first-person sleeves and hands on the viewmodel |
| `src/weapon/physics.ts` | reaction by material: breakable / knock (impulse, tumble, bounce, settle, glide home after ~10 s) / static |
| `src/weapon/projectiles.ts`, `fx.ts` | rockets, grenades; tracers, smoke, fireballs, scorch, throw arc |
| `src/weapon/health.ts`, `pickups.ts` | 100 hp + armour, offline death/respawn; medkits, ammo boxes, weapon pickups |
| `src/ui/quakeHud.ts` (+ `.css`) | bottom HUD: health, armour, slots; red vignette; centre line |
| `src/tps/stable.ts` | two horses standing in the arena (G to ride) |
| `src/bots/index.ts` | offline test bots (loaded on first use) |
| `src/weapon/scope.ts` (+ `.css`) | the sniper's scope: overlay, zoom steps, sway, hold breath |
| `src/weapon/sniperFx.ts` | the sniper round: a flying tracer slug and a fading vapour trail |
| `src/weapon/fall.ts` | fall damage (players and bots) |
| `src/weapon/damage.ts` | the shared hit hook: damageables (vehicles…) and onHit listeners |
| `src/input/aimHook.ts` | how a weapon changes aiming (ADS FOV, look speed); read by the camera rig and the look input |

## Weapons

| Slot | Weapon | Ammo | Notes |
|---|---|---|---|
| 1 | Railgun | 10 / ∞ | unchanged (100 damage, beam) |
| 2 | Machinegun | 40 + 80 (max 200) | hitscan, 11/s, 8 damage, spread blooms with fire and movement, tighter in ADS |
| 3 | Rocket launcher | 4 + 8 (max 24) | 30 m/s projectile, 4 m splash (90), knockback 16 m/s: rocket jumps |
| 4 | Grenades | 5 (max 10) | thrown along the view + lift, bounce, 2 s fuse, 3.6 m splash (80) |
| 5 | Sniper rifle | 5 + 5 (max 30) | maps only (arena1 ledges, Longshot towers, Sommardal stands + tower); bolt action 1.25 s, reload 2.6 s, 250 m hitscan, body 80, head 150 (frag); scope on ADS |
| 6 | Pistol | 12 / ∞ | always carried; semi-automatic (0.17 s), reload 1.1 s, 60 m, 20 a round; light ADS zoom (FOV 55, no scope) |
| 7 | Knife | – | always carried; a stab ~2.1 m (0.5 s), 50 from the front, from behind 200 (a frag) |

Your own splash hurts you × 0.35. Shots and projectiles go from the muzzle to the world
point under the crosshair.

## Controls

- 1–7 weapon, Q last weapon, R reload, left mouse fire (hold for the machinegun), right
  mouse ADS (slower look), B add a bot. With the sniper: ADS = the scope, scroll = zoom
  14° ↔ 7° (×8 / ×16), Shift = hold the breath (sprint is off while aiming anyway).
- Gamepad: D-pad right/left next/previous weapon (RB/RT fire as before).
- Touch: tap a weapon icon in the HUD; FIRE fires (hold for the machinegun).
- Chat: `/bot add`, `/bot remove`, `/bots 3`, `/bots` (count), `/bots 0`.

## How you get them

Offline you get the railgun by picking up the rifle (as before). Weapon pickups (blue ring)
give the others; picked up with a weapon out you switch to it, with empty hands 2–4 draw
it (the rifle comes along as the thing in your hands; walking over the spot it lay on gives
you the railgun). Medkits (red ring) +25, ammo boxes (yellow) per weapon. They come back
after 10–20 s. Offline death (own splash, bots): back at the start after 2 s.

## Hits by material

- breakable: crates (30 hp), bottles (1), boards (20) break; the railgun breaks anything
- knock: the five shapes, chair, skateboard, ball, cone, ring fly off along the shot, tumble,
  bounce and settle; left far from home they glide back after ~10 s
- static: floor, bench, posts take a scorch mark
- a riderless horse flinches (no knockback, no scorch)

## QA

`node scripts/weapons2-qa.mjs` (SCENE_URL as for the others) → `qa/w2/`.

## Sniper rifle, pistol, knife

**Sniper (5).** Picked up on maps (`PickupSpot.weapon: 'sn'`, ammo boxes too); the HUD slot only
shows once you have one, so the HUD elsewhere is as before. Hip fire is wide (2.6°); scoped and
still it is dead on. Each shot kicks the aim up, the bolt is worked (model and first-person hand),
the round flies as a bright slug with a vapour trail (`sniperFx.ts`). A hit above 1.42 m on a
player capsule is a head hit (150). No sound system exists yet, so no sound.

**Scope** (`scope.ts`): ADS with the sniper eases the FOV to 14° (scroll: 7°) through the camera
rig's own ADS ramp, then shows a black round vignette with a duplex reticle, the zoom and a breath
bar; the viewmodel and the crosshair hide. Look speed scales with the zoom. The sight sways in a
slow figure of eight: crouched × 0.55, prone × 0.25, moving up to × 3.5; Shift holds the breath for
4 s (× 0.12), then it is worse for 2.5 s.

**Aim hook** (`src/input/aimHook.ts`, the merge point for camera/aim work): `aimHook.fov` (the FOV
ADS eases to; null = the rig's own) and `aimHook.look` (extra look-speed factor). Read in one line
each: `src/tps/camera.ts` (FOV), `src/input/keyboard.ts` lookBy, `src/input/touch.ts`,
`src/input/gamepad.ts`. Written by the scope and the pistol's light zoom (arsenal.updatePistolZoom).

**Pistol (6) and knife (7)** are owned from the start (`WeaponDef.always`); they do not make the HUD
appear on their own. With empty hands 6/7 draw them (the rifle comes along as the holder, as with
2–4). Third person holds them out in front (`weapon.holdForward`, `weapon.foreAt`). The knife stabs
from the chest along the view; someone within reach and ~40° of the view counts even when the ray
misses; from behind (he faces away: `ShotHook.yawOf`) it is a frag. Bots: a sniper bot gets 10
rounds, then draws its pistol.

**Fall damage** (`fall.ts`): the drop is min(landing speed²/2g, highest point − landing), so jumps,
stairs, slides, mantling and ladders never hurt. Nothing under 4 m, 10 → 100 hp from 4 to 12 m,
from 14 m on a death of your own (no frag). Not in water, not riding (horse, vehicle, chair), not
right after getting off. Red vignette + shake; online the server takes `fall` (features 4). Bots
fall by the same rule.

## Hit hook for other things (`src/weapon/damage.ts`)

```ts
import { damageables, onHit } from './weapon/damage'
const off = damageables.add({
  root: jeep.group,              // a ray hit on it or anything under it counts
  hitMeshes: [jeep.body],        // optional: what rays test (default: root)
  alive: () => jeep.hp > 0,      // optional: false = no longer hit
  onHit: (e) => { jeep.hp -= e.damage },
})
const stop = onHit((e) => { /* every local hit: e.kind 'player' | 'target' | 'damageable' | 'world' */ })
```

`HitEvent`: `object, target (the damageable or null), damage, weapon, point, dir, head, splash, kind`.
Every hitscan weapon (railgun, machinegun, sniper, pistol) and the knife raycast damageables
(`Weapon.collectHitList`) and call `onHit`; your own rockets and grenades call it for each damageable
within the splash radius of its root (falling off with distance). Only local weapons call it; syncing
what a damageable does in multiplayer is its owner's job.

QA: `node scripts/sniper-qa.mjs` (SCENE_URL with `?test=1&mp=0`; `ONLY=arena|sommardal|phone`) and
`node scripts/arena-sniper-test.mjs` (server rules).
