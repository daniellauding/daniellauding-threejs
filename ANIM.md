# Animation and movement state machine

How the player moves and animates since the third-person layer (`src/tps/`). The
WoW orbit camera, FPS mode, rifle, props, chair and skateboard are unchanged; this
sits on top of them.

## Frame order (`src/loop.ts`)

1. `pollGamepad()`
2. `tpsMove` (`src/tps/locomotion.ts`): input → velocity, stance, stamina, slide,
   jump buffer / coyote time, mantle, mount cast and mounted steering
3. gravity, integrate, `isGrounded = false`, then floor, world edge and box
   collisions set it again (skipped while mantling: the mantle moves him itself)
4. `tpsAnimate` → `Character.updateLocomotion` (base-layer weights)
5. `tpsFacing`, `character.setRotation`, `character.update` (mixer)
6. `tpsCamera` (`src/tps/camera.ts`): horse, camera rig, aim point
7. `tpsPose`: after the mixer, before the rifle IK: rider pose, slide pose,
   strafe legs, spine aim offset
8. `weapon.update`: rifle pose + arm IK (third person) or viewmodel (FPS)

## Movement phases (`motion.phase`)

```
            jump / walk off edge                 lands
  ground ───────────────────────────► air ───────────────► ground
    │  ▲                                │
    │  │ time ≥ 1.0 s, speed ≤ 5,       │ pushing into a ledge 0.4–1.5 m above the feet
    │  │ C again, or off an edge        ▼
    │  └──────── slide ◄──┐           mantle ──► ground (on the ledge top)
    │  C/Ctrl while       │              ▲
    │  sprinting ≥ 9 m/s ─┘              │ jump pressed with a ledge 0.4–1.9 m within 1 m
    └────────────────────────────────────┘
  X (1.2 s cast) ──► mounted ──► fire / crouch / X / damage ──► ground or air (velocity kept)
```

- **Sprint** (Shift, L3, triggers without the rifle, RUN button): needs movement
  input, not crouched/prone/aiming/mounted/sliding. Drains 0.25/s; at 0 he is
  exhausted until 0.3 is back; regen 0.35/s after 0.6 s. A shot attempt while
  sprinting is refused and holds the sprint off for 0.45 s.
- **Ground velocity** eases to the target at 14/s (air 4/s; for 0.8 s after a
  dismount 1.2/s so the horse's speed carries). No input in the air: momentum kept.
- **Jump**: a press is buffered 0.15 s (counted down after the check, so it survives
  into the landing frame); coyote time 0.12 s after leaving the ground.
- **Mantle**: rays at knee (0.35 m) and waist (0.9 m) along the input direction
  against the cached collision boxes; the box top must be 0.4–1.9 m above the feet
  (1.5 m from the air) with nothing over the landing spot up to head height. The
  position goes up first (ease-out over 60 % of the time), then forward
  (0.26 s + 0.12 s per metre).
- **Facing**: along the velocity (or the input when nearly still); arrow keys turn
  him as before; the horse's heading when mounted; the crosshair while aiming or
  for 1 s after a shot (`weapon.facesCamera()`); the camera yaw in FPS.

## Base layer: blended locomotion (`src/character.ts`)

Every full-body state is an entry with a weight that moves linearly to a target
(0 → 1 in 0.25 s). The mixer normalises overlapping weights.

| Situation | Targets |
|---|---|
| grounded, standing | `idle = 1−m`, `walk = m·(1−r)`, `run = m·r` |
| grounded, crouched | `crouchIdle = 1−m`, `crouchWalk = m` |
| air, mantle | `jump` (restarted each time it comes on) |
| prone | `prone` |
| slide | the sit clip (`emote:/sit`), leaned back in `tpsPose` |
| emote / chair / mount | the emote clip alone (`lockedEmote` on the chair and the mount) |

`m = smoothstep(0.4, 2.5, speed)`, `r = smoothstep(9, 14, speed)` while sprinting
(else 0). Clip pace follows speed: walk `speed/8`, run `speed/17.6`, crouch-walk
`speed/4` (clamped), so feet slide less at partial stick input.

`currentState` is the heaviest entry; the rifle's upper-body layer plays under the
locomotion states and rests under emotes, prone, slide and the mount.

## Upper body and aim offset (`src/tps/aim.ts`)

- **Aim point**: the screen-centre ray against the collision boxes and the floor
  (ignoring what lies between camera and player), 80 m otherwise. The raised rifle
  points at it; the shot itself still raycasts the meshes along the same ray, so
  the beam runs from the muzzle to the exact hit (no parallax).
- **Spine pitch**: the angle from the chest to the aim point (±0.65 rad), shared
  over `Spine02`, `Spine01`, `Spine`, scaled by how far the rifle is raised.
- **Strafe (no strafe clips)**: while facing the crosshair and moving, the hips turn
  toward the velocity (±1.1 rad) and `Spine02` turns back by the same amount, so
  the chest keeps the aim. Moving more than ~110° away from the facing counts as
  backwards: the legs face the other way and walk/run play reversed.

## Slide pose

The sit clip held still; after the mixer the hips lean back 0.75 rad, thighs come
forward/down, knees open, the chest comes up a little; the model drops 0.42 m.

## Mount (`src/tps/mount.ts`, `src/tps/horse.ts`)

- `none → casting` (X, D-down, MOUNT): 1.2 s cast bar; moving, jumping, a shot, X
  again or `damage()` interrupts it.
- `casting → mounted`: a box-built horse pops in under him; the sit clip plays as a
  locked emote; after the mixer the thighs swing down and apart round the barrel
  and both hands reach the reins with two-bone IK.
- Mounted steering: the heading turns toward the input at 3.2 rad/s standing,
  1.4 rad/s at top speed; speed accelerates 6 m/s² to 24 m/s, brakes 10 m/s²; a
  hard reverse reins in first. Jumping works; the rifle is holstered (hidden, no
  ADS, no shots).
- `mounted → none`: fire, crouch, X or `damage()`. Velocity is left as it was
  (mid-air too); ground grip stays low for 0.8 s so the momentum carries.
- Gait: legs swing on a phase advanced by speed (walk → gallop offsets), the body
  bobs, the neck nods; idle breathing when still.

## Camera (`src/tps/camera.ts`)

The orbit (drag, scroll 1.5–30 m, V, Tab, F, scroll-in = FPS) is unchanged. On top:
the right-shoulder offset (0.55 m) at orbit distances up to 6 m, fading out by
12 m (always on while the rifle is held, never in front view); spring arm against
the collision boxes (snaps in, eases out); ADS: FOV 60 → 42 (FPS 90 → 30) and arm
× 0.6 over 0.16 s; sprint +8° FOV, slide +6°; mounted +2.4 m back and +0.5 m up,
FPS eye on the saddle (2.3 m) moving with the gait. Third ↔ first person blends in
0.18 s (position, rotation, FOV); the near plane is 0.05 in FPS, 0.1 otherwise.

## Snapshot (`src/tps/snapshot.ts`)

`getSnapshot()` returns plain JSON: time, position, velocity, body yaw, aim
yaw/pitch, grounded, stance, phase, sprinting, stamina, anim state + weights,
mount phase/heading/speed, weapon held/ammo/reloading/aiming, view.
`applySnapshot()` sets the same on the local player. Both are on
`window.__game.tps` (with `?test=1`).
