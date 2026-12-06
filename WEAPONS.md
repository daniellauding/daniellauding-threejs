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

## Weapons

| Slot | Weapon | Ammo | Notes |
|---|---|---|---|
| 1 | Railgun | 10 / ∞ | unchanged (100 damage, beam) |
| 2 | Machinegun | 40 + 80 (max 200) | hitscan, 11/s, 8 damage, spread blooms with fire and movement, tighter in ADS |
| 3 | Rocket launcher | 4 + 8 (max 24) | 30 m/s projectile, 4 m splash (90), knockback 16 m/s: rocket jumps |
| 4 | Grenades | 5 (max 10) | thrown along the view + lift, bounce, 2 s fuse, 3.6 m splash (80) |

Your own splash hurts you × 0.35. Shots and projectiles go from the muzzle to the world
point under the crosshair.

## Controls

- 1–4 weapon, Q last weapon, R reload, left mouse fire (hold for the machinegun), right
  mouse ADS (slower look), B add a bot.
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
