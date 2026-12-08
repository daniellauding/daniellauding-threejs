# Maps

Data-driven maps built from a modular low-poly kit, made in code, with a few small CC0 models on top
(see "CC0 kits"). The playground stays the default and is untouched until you switch.

| Map | id | What it is |
|---|---|---|
| Playground | `playground` | The open sandbox: props, shooting range, horses, environments (Esc menu) |
| Arena 1 | `arena1` | Compact mirrored 2-team arena, 40 × 40 m, for 1v1 / 2v2: a team map, with an underground passage |
| Outpost | `outpost` | Outdoor sample, 48 × 48 m: road, compound, lookout tower, vehicles, cistern, trees; free for all |
| Longshot | `longshot` | Long 2-team sniper map, 120 × 24 m east–west: towers with firing slits, a valley, a mid hut, a high ridge route, a wet ditch with an underpass; a team map (`scripts/longshot-qa.mjs`) |
| Sommardal | `sommardal` | Large summer valley, 200 × 200 m, on terrain: a river (bridge, ford, railway bridge), a village with a lookout tower, a railway and station, two sniper hills with hunting stands, jeeps and quads; a team map (`scripts/sommardal-qa.mjs`, see "Large maps and terrain") |

Make or change one in the **map editor** (`/editor.html`, see "Editor" below): top-down grid, 3D preview,
catalogue (kit pieces and CC0 models), levels for maps with an underground, Play, an optional AI panel.

## Switching

- Chat: `/map` lists the maps, `/map arena1`, `/map outpost`, `/map longshot`, `/map sommardal`, `/map playground`.
- Esc menu: the Maps group (the current one is marked).
- URL: `?map=arena1` starts there (offline).
- Picking an environment (Beach, Forest…) in the menu goes back to the playground first: environments are the playground's skins.
- Multiplayer: the room's map comes from the server (see "Multiplayer" below). `/map` and the Esc menu
  ask the server: alone in the room (or as host/admin) it switches at once, otherwise it starts a vote.

## Multiplayer

The arena server reads the same map files (`party/maps.ts` imports `src/maps/data/*` and
`src/maps/shared.ts`, no three.js), so its spawns, bounds and teams can never drift from what the client builds.

- **The room's map.** `welcome.map` says which map the room is on; clients load it before they spawn
  (the server holds their position at the spawn until they arrive). Default: the playground, as before.
- **The server's maps** are listed in `SERVER_MAPS` (`party/maps.ts`): playground, arena1, outpost, longshot, sommardal.
  A new map file needs a line there too (one import, one `fromDef`), or the server does not know it.
- **Rotation** (opt-in, Worker vars; NET.md): `MAP_ROTATION=arena1,outpost,longshot` runs the maps in turn. A round
  lasts `MAP_ROUND_S` (600) or until `MAP_ROUND_FRAGS` (off); then the scoreboard stays up `MAP_END_S` (10 s,
  nobody gets hurt), everyone's frags go into the top list, the room moves to the next map (`map` message),
  frags start at 0 and everyone respawns on the new map.
- **Spawns and bounds** per map: respawns use the map's spawns (the team's own on team maps, farthest from
  the other team); positions are kept in the map's square and down to its underground floor.
- **Teams.** A map is `mode: 'teams'` or `'ffa'` (default: teams when it has both `a` and `b` spawns).
  On team maps players are put on the smaller team when they join, and spread over both by frags when
  the map changes; nobody hurts their own team (your own splash still does). Players are drawn in their
  team's colour (Orange = `teamA`, Blue = `teamB`), name tags too; the corner and the scoreboard show
  the teams' totals. Free-for-all maps go back to everyone's own look.
- **Pickups** are the map's (client-side, as on the playground).
- **Switching maps by hand** (servers with features ≥ 3): `/map <id>` or the Esc menu's Maps.
  Alone in the room it switches at once. With others it starts a 20 s vote ("Ben wants Arena 1 · /yes or
  /no", also Yes/No in a small toast): it passes on a simple majority of those who voted (the caller counts
  as yes, not voting does not count, it ends early once everyone voted); the result goes in the chat. One
  vote at a time; a player may start one per 60 s.
- **Host and admins.** The first one into an empty room hosts it (a crown on the name tag, in the corner
  and on the scoreboard); when the host leaves, the oldest player left hosts. `/admin <secret>` makes you
  an admin when it matches the Worker secret `ARENA_ADMIN_SECRET` (unset: only the host has the powers).
  Host and admins: `/map <id>` at once (no vote), `/kick <name>`, `/rotation on|off` (on with no
  `MAP_ROTATION`: every map in turn). All checked on the server.
- **An empty room** goes back to its first map and its rotation setting.

## Bots on maps

Offline only (`/bot add`, `/bots N`, B). On a map the bots play the map:

- they spawn on its spawns (their team's on team maps: the first bot is on the other team, then yours, …)
  and wear the team colour; nobody hurts their own side;
- they walk a navigation graph built from the map's own collision boxes (`src/bots/nav.ts`, ≈ 50 ms
  once per map): a 1 m grid of standing spots (floors, box tops, stairs, ramps, the underground floor),
  joined where a body can walk between them under the player's rules (step ≤ 0.4 m, nothing taller in
  the way, 1.75 m headroom), plus ladders (both ways), jump pads (along their arc) and drops; A* over it.
  Spots on traps, in kill volumes and deep water are left out, and only spots reachable from the spawns
  and back are used, so they never wander into a dead end;
- they wander by callout zone (every named place gets visits), go for health when hurt and for the
  machinegun, see you (and each other) only with nothing solid in between, strafe and shoot as before (easy);
- stuck (no headway for a second) → a new path; three times → back onto the nearest spot (counted in
  `bots.stats.unsticks`, which the QA expects to stay 0).

On the playground they behave exactly as before.

## Below ground (format v2)

`underground` digs rooms into the map: rectangles at `depth` (default 3.2 m) below the ground. Rooms that
touch join into one space (walls only round the outside, a floor slab under all of it). A room is roofed
(the ground stays over it: a passage, a cellar) unless it is `open`: then the ground has a hole (a stair
well, a pit). Stairs and ramps in open rooms go down with `y: -depth`.

```ts
underground: {
  depth: 3.2,
  rooms: [
    { id: 'well-b', rect: [6, -10, 10, -6], open: true },   // a hole in the ground, stairs inside
    { id: 'underpass', rect: [6.5, -6, 9.5, 6] },            // roofed passage
    { id: 'well-a', rect: [6, 6, 10, 10], open: true },
  ],
  lights: [{ at: [8, -2.5] }, { at: [8, 2.5] }],           // ≤ 4 real point lights
  // surface (floor), wall (colour), shade (0…1, default 0.55)
},
```

- Everything below ground is drawn darker (`shade`), the ceilings cast the sun's shadow, lamps are real
  point lights (no shadows). Arena 1: ≈ 82 vs 143 mean brightness in the QA's view.
- Open rooms must sit on the 2 m grid (the ground and the tiles are cut by whole cells); `validateMap` says so.
- Collision is plain map boxes (floor slab, walls, ceiling), so the camera's spring arm, the aim ray,
  mantling and grenades just work. The places that assumed "the floor is y = 0" ask `mapHooks.floorAt`
  (the loop's ground, the camera's floor clamp, the aim plane, grenades, rockets, scorch marks, the
  grenade arc, bots); with no underground it is null and nothing changes.
- The playground's hidden ground plane no longer catches shots while a map is loaded (the map's own
  floor does, holes included).
- Arena 1: a stair well in each field (x 6…10, open from the base side, railings round the rest), a
  roofed passage under the east ramp between them, two lamps and a health pack halfway.
- Multiplayer: the server lets players down to the map's lowest floor (`yMin` in `party/maps.ts`).

## Large maps and terrain (format v2, opt-in)

Sommardal is the first map that uses these; every other map is unchanged (none of the fields
are set, so nothing about them is built or checked).

- **`extent: 'large'`**: the map sits at its own spot, `MAP_ANCHOR_LARGE_XYZ` (240 m south of the
  world's middle, `shared.ts`, `mapAnchor(def)`), clear of the playground's circle, so the circle
  does not limit it: up to 240 × 240 m (`MAP_LARGE_MAX_SIZE`). While it is loaded the loop does
  not pull the player back into `WORLD_RADIUS` (`mapHooks.unbounded`; the map keeps him in its
  box, the server in `worldBounds`), the sky dome moves with it, and the sun's shadow covers
  60 m round the player and follows him (a 200 m shadow box would be blurry and clipped).
- **`terrain`**: the ground is a height field instead of the flat y = 0 square. Plain data
  (`format.ts`, `Terrain`): `base`, `noise` (rolling ground), `hills` (round, with a flat `top`),
  `flats` (level pads: a village, bases, bridge ends), `rivers` (a channel along a path, `depth`
  or per-point `depths` for a ford, water at `water`, banks over `bank` m), `roads` (gravel or
  `kind: 'rail'`, draped on the ground, they stop at the water), `rim` (the ground rises outside
  the box; a river leaves through a gap), `rings` (painted control-point rings), `margin`.
  - Heights come from `terrainHeight()` and are sampled on the mesh's grid (`terrainGrid()`,
    `cell` 2 m); `at(x, z)` follows the mesh's own triangles, so the feet, the bots, the camera,
    the crosshair (`mapHooks.groundHit`) and what you see agree. The server gets the same
    heights for spawns and its lowest floor.
  - **Pieces, spawns, pickups, horses and vehicles without `y` stand on the ground** at their
    `at`. With `y` it is the height in map metres as everywhere else; a map file can ask
    `terrainGrid({ terrain, size }).at(x, z)` for things that stand on something on the ground
    (Sommardal's railings on the tower deck).
  - Walking: down a slope he stays on the ground (snapped like stairs) unless a box top holds
    him (a bridge deck). Water works as before (the river's own volumes); shots stop on hills.
  - Not together with `underground` yet (`validateMap` says so).
- **`vehicles`**: `[{ at, yaw, kind: 'jeep' | 'quad' }]`, like `horses`: walk up, G to drive
  (G, X, fire or crouch to get out, beside the driver's door). They use the mount
  (`src/tps/mount.ts`) with their own `RideProfile` (`src/tps/vehicle.ts`: speed 26 / 22 m/s,
  grip, turning, seat height); the body tilts with the ground and the wheels turn. Against map
  boxes the driver is 1 m wide. Left on their own away from their spot they go back there after
  60 s (a respawn).
  - **Vehicles 2** (`src/tps/vehicleSim.ts`): off a ramp, a crest or a rock at speed they fly
    (the ground's climb rate, 14 m/s² down); keys pressed in the air tilt them (W/S pitch,
    A/D roll; one held since take-off does not). They land on springs (the body dips, the
    camera shakes); faster than 13 m/s down costs hit points, and landing more than ~50° off
    level sideways (~70° nose/tail) rolls them over: the driver tumbles out, it rights itself
    after 4 s, or G next to it does it at once. Hit points: jeep 300, quad 150. Every weapon's
    own damage (rail 100, machinegun 8, sniper 80, pistol 20, knife 50), rockets and grenades
    (their splash × 1.5), crashes (losing > 7 m/s at once)
    and hard landings hurt them; under half they smoke, under a quarter they burn (the HUD's
    bar goes amber, then red, and the chat says get out) and burn down in ~4 s, then blow up:
    7 m blast, 70 to the driver (thrown out), up to 90 to someone standing near, damage to
    vehicles near. The burnt-out wreck stays 60 s, then a new one stands at its spot. Got out
    at speed, a vehicle rolls on and stops; the map's edge holds them in the air and on the
    ground (running into it is not a crash).
  - The weapons' side: each vehicle is a damageable (src/weapon/damage.ts) while it is in
    `vehicleWorld.local` / `remote`, so every ray hit (rail, MG, sniper, pistol, knife) reaches
    it through `emitHit` like any other damageable, and `onHit` listeners hear it. `vehicleHits`
    in vehicleSim.ts adds `collect` in `Weapon.collectHitList` (the driven one and other
    players'), `splash(at, radius, damage)` in `Arsenal.explode` (own and others' blasts; the
    damageable ignores splash events, so nothing counts twice) and `remoteShot(end, damage)`
    for other players' rounds with their weapon's damage (src/net/game.ts). A new hitscan weapon
    that ends in `emitHit` needs nothing more.
  - Multiplayer (no protocol change): the snapshot's mount tag says `Jeep` / `Quad` with
    ` smoke` / ` fire`, and `Jeep wreck` for 1.5 s after it blew up; others draw that vehicle
    under the driver (smoke, flames, the blast and a wreck that stays 60 s). The driver's own
    client owns its hit points: others' rounds and stabs that land on it (relayed `shot` /
    `fire`) and their rockets (`boom`) hurt it there.
- **`border`**: a red line on the ground round the playable box. **`backdrop`**: mountains far
  outside (one merged mesh, no collision, not in the fog: tinted toward the haze instead).
- **`tree` kind `palm`**: a leaning trunk and a crown of fronds.
- Performance: the ground is 9 chunks (one mesh each), and on a large map every material is
  split into 100 m tiles, so the camera and the shadow pass skip what is out of view and a shot
  only tests the tiles it passes. Woods are the kit's own trees (≈ 60 triangles, merged per
  material and tile): the CC0 model trees are 10–25 times that, so they are kept for a few trees
  by the village. Rocks, bushes, logs and sandbags are CC0 models (one InstancedMesh each).
  No point lights. Sommardal: ≈ 125k triangles, 121–144 draw calls in play, ≈ 50 meshes of map;
  in the QA's swiftshader browser it draws as fast as Longshot (see `scripts/sommardal-qa.mjs`).
- Editor: Sommardal is in the built-in list, builds in the 3D preview (terrain, roads, water,
  mountains) and keeps its new fields through edits, Save and Copy as TS; a large map's size may
  go up to 240 × 240 in Properties. Not yet: the top-down grid does not draw the heights, and
  `terrain`, `vehicles`, `border` and `backdrop` are edited in the map file (or the saved JSON).

### Sommardal

`src/maps/data/sommardal.ts`, 200 × 200 m, team A south, team B north.

| Place | What |
|---|---|
| Bas A / Bas B | tents, sandbags, a flag, two jeeps and a quad each; six spawns |
| Ån, Bron, Vadet, Järnvägsbron | the river west → east north of the village; the road bridge at mid, a knee-deep ford in the west, the railway bridge in the east |
| Byn, Tornet | red wooden houses round a green with a ring (the middle point), a barn, a 7 m lookout tower with a ladder |
| Stationen | the railway south of the village: station, platform, freight wagons (cover), a level crossing |
| Ängen / Bruket | A's and B's near points: a meadow with hay and stone walls, a sawmill with log piles; rings, a horse each |
| Kullen / Utsikten | A's and B's sniper hills (15 m): rocks along the brow, a hunting stand 4 m up with a ladder; the village, the tower and the bridge are 70–100 m away, within the railgun's 120 m; the other team's spawn is not |
| Klippan / Stenhällen | rocky knolls on either side of the river |
| Hopp (`jump-a`, `jump-b`, `jump-station`, `jump-east`) | kicker ramps for the vehicles (1.6 m over 6 m) with open ground beyond: beside the road out of base A (north), towards Bruket from base B (east), a rock slab west of the station (west), one east of the village (north); a jeep at speed flies ~25–30 m |

QA: `node scripts/sommardal-qa.mjs` (env `SCENE_URL`, `OUT`, `FPS_SECONDS`): loads it, spawns on
the ground, walks the terrain, the crosshair on a hillside, up Kullen and its stand, the stand's
sightlines, the tower's ladder, the bridge, the ford, swimming, a jeep and a quad driven along the
roads, four bots for 40 s (graph, a path over the river, never stuck), draw calls, fps against
Longshot in the same browser, the editor, and back to the playground. Screenshots in
`qa/sommardal/` (overview from the air, plan, the village at eye level, the view from the stand,
the jeep).

## Time of day and weather (opt-in)

Independent of the map (`src/env`): a **time** (Auto, Day, Dusk, Night, Day–night cycle) and a
**weather** (Auto, Clear, Rain, Storm, Winter, Snowfall) that combine, e.g. night + rain.

- **Picking:** the Esc menu's two buttons (`Time: …`, `Weather: …`; click cycles, shift-click goes
  back; remembered in localStorage `gubbe-env`), `?env=night`, `?env=night+rain` (for that visit,
  not saved), `/weather night rain`, `/weather auto`.
- **Auto** = the map's own: its `env` field if it has one, otherwise its sky as before and clear
  weather. Nothing loads or changes until something else is picked, so the default look is the
  published one.
- **A map's `env`** (any format version, optional): `env: 'night'`, `'snow'`, `'dusk+rain'` — what
  players on Auto see. `validateMap` checks the words. Visual only; the server ignores it.
- **What each does:** Day/Dusk/Night use the map skies' presets (`SKIES` noon/dusk/night) for fog,
  sky, sun, ambient and hemisphere light (the sun keeps its direction, so shadows still fit).
  Night adds stars on the dome and a soft vignette. Rain/storm/snowfall grey and darken what the
  time gives, close the fog in (a large map's mountains go into it) and add drops or flakes; the
  ground gets wet (darker, glossier tops) or snowy (white on surfaces facing up, a light frost on
  the rest); storm sways the kit's leaves and flashes lightning (ambient, hemisphere and sky light
  up for a moment; weaker and single with reduced motion). Winter and snowfall freeze the map's
  water to still ice. Cycle runs a whole day and night in 12 minutes.
- **Cost:** no new lights. Drops are one `Points` draw call in a box round the camera, moved on the
  GPU (a third as many on touch devices); stars one more. The snow/wet patch is a few lines in the
  map materials' shaders, installed the first time it is needed, a no-op at zero.
- **Multiplayer:** local to each player. A map's `env` is the same for everyone on it.
- **QA:** `node scripts/env-themes.test.mjs` (parsing, Auto over a map's env) and
  `SCENE_URL=… [BASE_URL=<the published build>] node scripts/weather-qa.mjs` (every theme on
  Sommardal and Arena 1, menu, saving, `?env=`, a map's env, lightning, ice, touch, fps; screenshots
  in `qa/weather/`).

## How it fits in

```
src/maps/
  format.ts     the format (types, limits) and validateMap()
  palette.ts    palette, surfaces, shared materials, canvas textures, water shader, sky presets
  kit.ts        every piece: its triangles, its collision boxes, its volumes (pads, traps, ladders)
  build.ts      MapDef → one merged mesh per material + plain lists for the runtime
  runtime.ts    load/unload, per-frame physics (boxes, water, pads, ladders, traps, bounds)
  hooks.ts      the hooks the game reads (loop step, shot hit list, server map, floorAt, active map)
  index.ts      registry, /map, menu, ?map= (the kit loads on first use)
  shared.ts     no three.js: anchor, mode, world spawns/bounds, the underground's floorAt (server too)
  underground.ts  v2: rooms below ground → floor, walls, ceilings, lamps; holes; darker below
  terrain.ts    v2: the terrain's ground chunks, roads, rails, river water, rings, edge line, mountains
  data/         arena1.ts, outpost.ts, longshot.ts, sommardal.ts, mirror.ts (north ↔ south mirroring for 2-team maps)
party/maps.ts   the server's view of the maps (spawns, bounds, mode, lowest floor)
src/bots/nav.ts the bots' navigation graph on a map
```

- A map sits at a fixed spot in the world (`MAP_ANCHOR`, 62 m south of the playground's middle) so it
  never overlaps the playground's props, range, pickups or horses, and stays inside `WORLD_RADIUS`
  (95 m, the server's bound too). So the size limit is per axis (`MAP_MAX_SIZE`, `mapMaxWidth` in
  `format.ts`): at most 50 m deep (z), so its edge toward the playground stays 37 m from the world's
  middle (the playground's props are hidden while a map is on, but still solid); and as wide (x) as the
  circle allows at that depth, with players kept 0.4 m inside the edge: 78.9 m at 50 deep, 98 m at 40,
  120.9 m at 24 (Longshot, 120 × 24), ≈ 145 m for a thin strip. `validateMap` checks both.
- Loading hides the playground (visual only), pauses its pickups, adds the map's pickups and horses,
  sets the sky, fog, sun and ambient light, moves the shadow camera over the map and spawns you on a
  team spawn. Unloading puts back exactly what was there.
- Collision: every piece brings axis-aligned boxes. They go into the same `collidables` list as the
  playground's objects (so the camera spring arm, the aim ray, mantling and grenades just work), marked
  `aabb`. The loop's round push-out skips them; `runtime.ts` resolves them as boxes, swept in 12 cm
  steps so a 0.3 m wall holds even at 10 fps: stand on tops, step up 0.4 m without jumping, stick to
  stairs going down, slide along walls, stop under ceilings. Ramps are invisible 12 cm steps under the slope.
- Shots: the merged meshes (not leaves, water or flames) join the weapons' hit list, so walls stop
  bullets and windows let them through.
- Draw calls: one mesh per material (≈ 6–8) plus water and fire, plus one InstancedMesh per CC0 model
  and colour set. Arena 1 measures 57–83 draw calls in play (budget 150), ≈ 33k triangles of map
  (16k before the models); Outpost ≈ 66 calls, ≈ 54k triangles (49 and 12k before). The playground is 53.
  Models download once: Arena 1 37 kB, Outpost 127 kB.

## The format (v1, v2)

Plain data: a TS object (`satisfies MapDef`) or JSON with the same shape. **v2** only adds two optional
fields, `mode` (`'ffa' | 'teams'`) and `underground` (above); a map that uses them says `version: 2`,
every v1 map stays valid as it is (`MAP_VERSION` is still 1, `MAP_VERSION_LATEST` is 2).

**Coordinates.** Metres. Seen from above with **north up**: `x` grows east, `z` grows south, `y` is up.
`[0, 0]` is the middle of the map. Angles are **degrees, clockwise from north** (0 faces north, 90 east).
`dir` (`'n' | 'e' | 's' | 'w'`) is the same as `rot` 0/90/180/270.

```ts
{
  format: 'gubbe-map', version: 1,
  id: 'my-map',                 // a–z 0–9 -, what /map takes
  name: 'My Map',
  size: [40, 40],               // playable box [x, z]: z ≤ 50, x ≤ mapMaxWidth(z); players are kept inside
  atmosphere: { sky: 'noon' },  // noon | dusk | overcast | night | playground; optional fog, sun [x,y,z]
  palette: { teamA: '#e0773d' },// optional colour overrides
  ground: { surface: 'sand', outside: 'hills' },  // outside: a surface, 'hills' or 'none'
  tiles: { cell: 2, legend: { c: 'concrete' }, rows: ['cc..', ...] },  // optional floor art
  pieces: [ ... ],
  spawns: [{ team: 'a', at: [0, 17], yaw: 0 }],    // team a | b | ffa; yaw = facing
  pickups: [{ kind: 'weapon', weapon: 'rl', at: [0, 0], y: 3.1 }],
  horses: [{ at: [14, 14], yaw: 220 }],
  water: [{ rect: [-2, -8, 2, 8], top: 0.3 }],     // rect = x0, z0, x1, z1
  kill: [{ rect: [...], y0: 0, y1: 1 }],           // extra kill volumes
  zones: [{ name: 'Mid', rect: [-5, -4, 5, 4] }],  // callouts (first match wins)
}
```

**Surfaces:** `grass concrete sand grate dirt wood tiles asphalt rock snow`.
**Colours:** a palette key (`concrete concreteDark wood woodDark metal rust roof trunk leaf leafDark teamA teamB accent glow fire vehicle glass sandbag …`) or `'#rrggbb'`.

**Tiles.** One character per cell, rows north → south, columns west → east, centred on the map.
`'.'` or space keeps the ground. 20 columns × 2 m cells = 40 m.

### Pieces

Every piece: `type`, `at: [x, z]` (middle of its footprint), optional `y` (base height), `rot` or `dir`,
`color`, `id` (a stable name for prompts and QA). Collision comes with the piece.

| type | params (defaults) | collides | notes |
|---|---|---|---|
| `block` | `size: [w, h, d]`, `surface` | box | escape hatch for anything boxy (outer walls, curbs) |
| `floor` | `size: [w, d]`, `surface` | slab if `y > 0` | at y 0 a flat tile; raised it is a 0.2 m slab |
| `wall` | `len 2`, `height 3`, `thick 0.3`, `variant plain/window/door/half`, `surface` | yes, holes stay open | runs along local x; window 1.2 × 1 m at 1 m; door 1.4 × 2.4 m; half = 1.1 m cover |
| `ramp` | `size: [w, run]`, `height`, `dir` (up toward) | stepped | keep ≤ 30° (height/run ≤ 0.58) |
| `stairs` | `size: [w, run]`, `height`, `dir` | per step | steps ≈ 0.22 m |
| `pillar` | `height 3`, `size 0.6`, `round` | yes | |
| `platform` | `size: [w, d]`, `height`, `under solid/legs/open`, `surface` | yes | top is walkable; legs = walk under it |
| `bridge` | `len`, `width 3`, `height`, `surface wood` | deck + rails | along local x |
| `railing` | `len 2`, `height 1` | thin | |
| `crate` | `size 1.2` | yes | stack with `y` |
| `barrel` | `explosive` | yes | explosive is only a look for now |
| `sandbags` | `len 2` | 0.9 m | crouch cover |
| `roof` | `size`, `kind gable/flat/shed`, `rise 1.2` | stepped | walkable |
| `tunnel` | `len`, `width 4`, `height 2.6` | walls + top | box culvert along local x; top is walkable |
| `shack` | `size`, `height 2.6`, `door s`, `windows []` | walls (door/windows open) | gable roof |
| `tree` | `kind pine/round/dead`, `height` | trunk only | leaves do not stop shots |
| `rock` | `size 1.6`, `seed` | yes | seeded, so it looks the same every load |
| `bush` | `size 1.2` | no | visual cover only |
| `vehicle` | `kind jeep/truck`, `dir` (nose) | body | static prop |
| `jump-pad` | `to: [x, y, z]` (map metres) | 0.16 m plate | throws you on an arc to `to`, clears the higher end by 2.5 m |
| `trap` | `kind spikes/fire`, `size [2, 2]`, `cycle [on, off]` | no | spikes kill; fire burns 120 hp/s while on |
| `ladder` | `height`, `dir` (climb toward) | no | put it on the face of what it climbs; push toward it to climb, back to go down |
| `lamp` | `height 3.2` | post | glowing head, no real light |
| `model` | `model` (id in `src/maps/assets/catalog.ts`), `scale`, `fallback` (a kit piece without `at`), `collide box/none` | the fallback's, else the model's box | a CC0 model; see "CC0 kits" below |

### Behaviour worth knowing

- You step up 0.4 m without jumping; a jump clears ~1.5 m; mantling climbs chest-high ledges.
- Water slows you to 55 %; deeper than 1.25 m you float and can jump out. Shallow strips are fine for wading.
- Offline, death (trap, kill volume, falling below −20 m) respawns you on a random map spawn after 2 s.
  In multiplayer the server owns health: a trap sends you to a spawn instead.
- Pickup defaults: weapon mg 40 / rl 6 / gr 4, ammo 50 / 5 / 3, health 25, respawn 15 s.

## How an AI should write a map

1. **Start from the brief and a sketch.** Decide the size (≤ 50 deep; up to ≈ 79 m wide at 50 deep, 121 m at 24), where each team starts, and
   3–5 named places (zones). Write those first; they are what a person will point at ("the hut",
   "mid deck"). Give pieces people will talk about an `id`.
2. **Block out with big pieces before props:** outer walls (`block`), floors/tiles, platforms,
   ramps/stairs, tunnels, buildings. Then cover (crates, sandbags, half walls), then decoration.
3. **Two teams: write one half and mirror it** (`data/mirror.ts`: z → −z, n ↔ s, teamB → teamA).
   Put shared things (mid, a hut on the middle line) on z = 0 so both teams reach them alike.
4. **Every height must be reachable:** a ramp, stairs, a ladder, a jump pad, or a ≤ 0.4 m step. Ramps
   ≤ 30°. Leave 2.5 m+ of headroom under anything you walk beneath, and 3 m+ wide lanes.
5. **Sightlines:** no lane should see from spawn to spawn. Break long lines with a wall, a building
   or a raised deck every ~12 m; windows give controlled peeks.
6. **Pickups:** the strongest weapon in the most exposed spot (mid); health where it costs a detour;
   mirrored items for mirrored maps; put `y` on pickups that stand on raised floors.
7. **Check it:** `validateMap()` runs on load (a console warning lists problems: things outside the map,
   unknown tile characters, a missing weapon on ammo). Try a draft without touching code: open the game
   with `?test=1` and run `await __game.maps.loadDef(<your JSON>)` in the console. Then add it to `MAPS`,
   run `node scripts/maps-qa.mjs` and look at `qa/maps/<id>-top.png` (plan view) and the four angles.

Minimal example (a 20 × 20 duel box; it loads with `loadDef` as is):

```json
{
  "format": "gubbe-map", "version": 1, "id": "duel", "name": "Duel",
  "size": [20, 20],
  "atmosphere": { "sky": "overcast" },
  "ground": { "surface": "concrete", "outside": "hills" },
  "pieces": [
    { "type": "block", "at": [0, -9.7], "size": [20, 4, 0.6] },
    { "type": "block", "at": [0, 9.7], "size": [20, 4, 0.6] },
    { "type": "block", "at": [-9.7, 0], "size": [0.6, 4, 20] },
    { "type": "block", "at": [9.7, 0], "size": [0.6, 4, 20] },
    { "id": "mid", "type": "platform", "at": [0, 0], "size": [4, 4], "height": 1.6 },
    { "type": "stairs", "at": [0, 3.5], "size": [2, 3], "height": 1.6, "dir": "n" },
    { "type": "jump-pad", "at": [0, -6], "to": [0, 1.6, -1] },
    { "type": "wall", "at": [-5, 0], "len": 4, "variant": "window", "rot": 90 },
    { "type": "wall", "at": [5, 0], "len": 4, "variant": "half", "rot": 90 },
    { "type": "crate", "at": [-6, -6] },
    { "type": "crate", "at": [6, 6] }
  ],
  "spawns": [
    { "team": "a", "at": [0, 8], "yaw": 0 },
    { "team": "b", "at": [0, -8], "yaw": 180 }
  ],
  "pickups": [
    { "kind": "weapon", "weapon": "rl", "at": [0, 0], "y": 1.6 },
    { "kind": "health", "at": [-7, 7] },
    { "kind": "health", "at": [7, -7] }
  ]
}
```

To add it to the game: put it in `src/maps/data/` (as `.ts` exporting `MapDef`, or JSON imported there)
and add a line to `MAPS` in `src/maps/index.ts`.

## QA

`npm run dev`, then `node scripts/maps-qa.mjs` (all maps), `node scripts/longshot-qa.mjs` (Longshot: spawns, sightline, routes, size check) (env `SCENE_URL`, `OUT`; `PARTY=localhost:8787` adds a
multiplayer check). `node scripts/maps-mp-qa.mjs` covers the underground (walk down, through, up; floor,
camera, aim, shots and grenades below ground; darker), bots on Arena 1 and Outpost (60 s of game time each,
stepped at 30 Hz: never stuck, inside the map, pads/ladders/pickups, team sides, team-aware fighting) and,
with `PARTY_ROT=<wrangler dev with MAP_ROTATION=arena1,outpost MAP_ROUND_S=90 MAP_END_S=4>`, two clients:
same map, opposite teams, team colours, spawns inside the map, a hit underground, the end-of-round
scoreboard and the move to the next map for both. Screenshots go to `qa/maps-mp/`. It loads each map (Arena 1 through the chat command), checks spawn, walking, a wall,
a window, stairs, the ramp, the ladder, the jump pad, water (slower, not trapping; swimming and climbing
out in Outpost), spikes → respawn, fire, pickups on raised floors, the truck, draw calls (< 150), the
Esc menu, and that the playground comes back exactly as it was. Screenshots go to `qa/maps/`
(spawn, catwalk, deck, tunnel, tower, four angles and a top-down plan per map).

## Editor

`/editor.html` (dev: `npm run dev`, then http://localhost:5173/editor.html). A separate page: the game
does not load any of it. The Esc menu shows a **Map editor** link on localhost/LAN, with `?editor`, or once
the editor has been opened in that browser (opt-in, so the published menu does not change for players).

```
editor.html            the page (Vite entry next to index.html and me.html)
src/editor/
  main.ts              shell: toolbar, catalogue, tabs, shortcuts, load/save, boot
  doc.ts               the map being edited, selection, undo/redo (JSON snapshots), autosave
  model.ts             refs into the MapDef lists, footprints measured from the kit, rotate, mirror
  topview.ts           the top-down grid: draw, select/move/box-select, paint tiles, place
  preview3d.ts         3D preview with the game's buildMap(), sky presets, tone mapping, orbit camera
  catalogue.ts         placeable pieces (+ variants) and markers, new-map template, tile letters
  thumbs.ts            catalogue thumbnails rendered from the real kit
  props.ts             properties form per piece type (plus any other field it carries, e.g. a model's `fallback`)
  validate.ts          validateMap() + editor checks
  diff.ts, patch.ts    AI answers: patch/full → whole map, diff for the preview
  ai.ts, schema.ts     AI panel, the compact format summary, the copy-prompt text
  io.ts                JSON download/upload, Copy as TS, Play
netlify/functions/map-ai.ts   the AI endpoint (server side)
src/maps/custom.ts            ?map=custom: the game reads the editor's draft
```

**Maps.** Load built-in (Arena 1, Outpost, Longshot, and any map added to `MAPS`; the playground is not a map file),
**New** (name, size within the format's limit (above), sky, ground, outside, team colours; starts with outer walls and a spawn
per team), **Open…** a JSON file. Every change is autosaved to localStorage and restored next time.

**Views.** Top-down grid (north up, 2 m lines, the x = 0 / z = 0 mirror lines dashed), a 3D preview built by
the game's own builder, or both (`1` 2D, `2` split, `3` 3D). Layers: tiles, pieces, markers, zones.

**Tools.**

| key | what |
|---|---|
| `V` | select / move. Click picks the top piece (markers first); drag moves, Shift-click adds, drag on empty space box-selects |
| `B` | paint floor tiles (palette of surfaces, eraser, brush 1–3); right-click or Alt erases. Makes the tile layer if the map has none |
| catalogue | click a piece or marker, then click the map (stays in place mode; `Esc` stops). Volumes (water, kill, zone): drag a rectangle |
| `R` / `Shift+R` | rotate 90° (several: about their middle). `[` `]` 15°. Any angle: type `rot` in Properties |
| `M` | mirror: north ↔ south, east ↔ west or both, of the selection (or the whole map if nothing is selected); adds copies, swaps teams and team colours on them, skips things on the axis |
| `G` | grid snap on/off (step 0.25–2 m); hold `Alt` while placing or dragging for free placement |
| `Del`, `Ctrl+D` | delete, duplicate |
| `Ctrl+Z`, `Ctrl+Y` | undo, redo (everything, AI changes included) |
| arrows | nudge one step (`Shift`: 4) · `Ctrl+A` all · `F` fit · `Space`/middle/right drag pans · wheel zooms · `?` all shortcuts |

A selected jump pad shows its landing spot; drag the spot to aim it. Properties edits every field of
the selected thing (map settings when nothing is selected).

**Levels.** Shown on maps with an underground (format v2, e.g. Arena 1): *All levels*, *Ground*, *Below
ground (−depth)*. The format has no level field: a thing is below ground when its base `y` is at least half
the depth down (the well stairs and the passage's health pack say `y: -3.2`); water by its top, kill
volumes by their top; zones show on every level. Picking a level dims the rest and only lets you select
what is on it; new things placed on *Below ground* get `y = -depth` (water and kill volumes move down
by the depth). The rooms are drawn on the grid: open rooms (wells, holes in the ground) solid outline,
roofed rooms (passages) dashed; on *Below ground* they are the light floor and the ground round them is dark.
Rooms themselves are edited in Properties (map settings, `underground`) for now.

**Models.** The catalogue lists every CC0 model (`… · model`, under Cover, Props and Nature) as a `model`
piece over the kit piece it stands in for (`withModel`), so collision is the kit piece's; Properties
picks the model, `scale`, `collide`. The 3D preview builds with the kit piece first and rebuilds once the
model has downloaded.

**Problems** tab: `validateMap()` (errors, the same check the game runs) plus editor warnings: missing or
uneven team spawns, overlapping spawns, spawns/pickups inside something solid, spawns/pickups floating
(nothing to stand on: unreachable), pieces over the edge, jump pads landing outside, duplicate ids.
Click a problem to select it.

**Save.** *Save JSON* (`Ctrl+S`) downloads `<id>.json`. *Copy as TS* gives a `src/maps/data/<id>.ts`
module; paste it there and add the line its comment shows to `MAPS`. *▶ Play* stores the map under
`gubbe-map:custom` in localStorage and opens `/?map=custom`, which loads it with `loadMapDef` (offline;
the same hook as `__game.maps.loadDef`, but it works without `?test`).

### AI

The **AI** tab takes a plain request ("add more cover in mid", "mirror and balance", "make a 2v2 desert
arena with an underground route"). The editor posts the map, a compact format summary (made from
`format.ts` and the catalogue, `schema.ts`) and the request to `/.netlify/functions/map-ai`. Claude
(`claude-sonnet-5-5`, low effort, JSON only) answers with a patch or a whole map; the function applies
it, runs `validateMap()`, retries once with the errors if it is invalid, and returns a whole map. The
editor shows it as a diff in both views (green added, amber moved/changed, red removed) with
**Accept** / **Reject**; Accept is one undo step.

Until the server is set up the tab says *"AI är inte påslagen än"* and the fallback works the same way:
**Copy AI prompt** (instructions + format + the map as JSON) → ask Claude anywhere → paste the answer
into the box → **Preview pasted JSON** → Accept.

Turning it on (Netlify → Site configuration → Environment variables):

- `ANTHROPIC_API_KEY`: the key. Only the function reads it; it never reaches the browser.
- `MAP_AI_SECRET`: any long random string. The editor asks for it once (it then lives in that browser's
  localStorage) and sends it as `x-map-ai-secret`. Without it the function stays off (503); set
  `MAP_AI_PUBLIC=1` instead only if anyone may use it (the rate limit is then the only guard).
- optional `MAP_AI_MODEL` to try another model.

Guards: POST only, 300 kB body, 10 requests per IP per hour (in memory per function instance: a speed
bump, not a quota), 55 s budget (Netlify's synchronous limit is 60 s). Big "new map" requests can hit
that limit; ask for smaller changes or a map in steps. Local: `ai=<url>` in the editor URL or
`localStorage['gubbe-editor:ai-endpoint']` points the panel at another endpoint (`netlify dev`).

### QA

- `npm run dev`, then `node scripts/editor-qa.mjs` (env `EDITOR_URL`, `OUT`): loads Arena 1, paints,
  places a crate and a spawn, rotates, nudges, mirrors, undo/redo, problems (overlapping spawns),
  Save → Open round trip, Copy as TS, the AI panel (not configured → fallback; pasted answer → diff →
  Accept → undo), the levels on Arena 1's underground (placing below ground, selecting only that level,
  no selector on Outpost), the model pieces (listed, placed with their fallback), Play (the game loads the draft, the player stands on its spawn),
  the phone view. Screenshots in `qa/editor/`.
- `node scripts/map-ai-test.mjs`: the function bundled with esbuild and a mocked API (no key, no real
  call): 405/503/401/413/400, patch and full answers, the retry, upstream 429, cut-off answers, the
  per-IP limit, public mode.

### Editor rough edges

- Footprints in the top view come from the kit's real geometry, but stacked things (a deck over a
  tunnel) overlap; click picks the highest. Toggle layers or use the 3D view.
- Mirroring adds copies; it does not clear the other side first. Build one half, then mirror it (as
  `data/mirror.ts` does for Arena 1).
- Changing a map's size does not resize its tile layer (Clear tiles and repaint).
- The free-angle rotate is a number field (no rotate handle in the view).
- The AI rate limit is per function instance (Netlify may run several); for a hard cap use the secret.

## Rough edges

- Traps do nothing to health in multiplayer (the server owns hp); they send you to a spawn (your team's).
- Pickups are client-side in multiplayer: everyone sees their own (the server does not track them).
- Clients from before maps (features < 2) are not moved when the room rotates: they get a line in the
  chat and their positions are kept in the new map's square. Rotation is off unless the Worker has `MAP_ROTATION`.
- Bots: offline only; they pick up health and the machinegun (not rockets or grenades: they cannot fire
  them); they ride pads and ladders on rails (no physics there); one depth for the whole underground.
- The underground has one depth per map; no rooms under rooms.
- Ladders are a simple volume (no climbing animation: he walks in place).
- Explosive barrels are only a look.
- Vehicles: parked ones are per client like the horses (not synced: others see the one you
  drive under you, and the parked copy still at its spot); the driver's client owns its hit
  points; an exploding vehicle hurts players only offline (online the server owns hp); the
  driver collides as a 1 m round body, not the jeep's box; the rider sits upright while the body
  tilts in the air; no passenger seat, bots do not drive or shoot vehicles. Older clients see no
  mount under a driver (the tag is no longer `Horse`). Rings are painted only
  (no capture rules yet). The railgun's 120 m (`RAIL_RANGE`) is the longest shot.
- A turned piece collides as its axis-aligned bounds, so long turned decks (bridges) would be
  much wider than they look: keep them on the axes, or build them from short pieces (the wagons).

## CC0 kits and generated models

**In use** (all CC0; sources and licences in `public/models/kit/LICENSES.md`, ≈ 150 kB for all 14):
Kenney *Car Kit* (`suv`, `delivery`), Quaternius *Ultimate Nature* (`pine`, `pine-b`, `tree-round`,
`tree-dead`, `rock-moss`, `rock-b`, `bush`, `bush-berries`, `log`) and *Toon Shooter Game Kit*
(`barrel`, `sandbags`, `sandbags-short`).

- A map uses one with a `model` piece. In map data, wrap the kit piece it stands in for:
  `withModel('pine', { type: 'tree', at: [3, 4], height: 6 })` (from `src/maps/assets/catalog.ts`).
  The kit piece becomes the `fallback`: its collision, volumes and seeded randomness are always
  built, so gameplay and sightlines are the same with or without the model; only its triangles are
  dropped when the model is there. If a model does not load (or `?models=0`), the kit piece shows.
- The catalog says per model: scale (fixed, or fitted to the fallback: tree height, rock size,
  sandbag length, block size), which way it faces, which materials are foliage (shots pass, as with
  the kit's leaves), and recolour rules onto the map palette (by material name, or by
  hue/saturation/lightness for Kenney's colour-atlas cars). `color` on the piece recolours the
  model's main part (a jeep's body).
- Loading: `runtime.load` waits for the map's models first (cached per URL, at most 8 s, then the
  fallback). Each model and colour set is one `InstancedMesh` (solid and foliage apart), flat-shaded
  vertex colours, shadows on.
- Adding one: download it, add it to `SOURCES` in `src/maps/assets/convert.mjs` and run it (the
  header says how), add an entry to `MODELS`, and a row to `LICENSES.md`. CC0 only.


The procedural kit is enough for blocking out and reads well at this style. Where bought-in art would
clearly be better:

- **Kenney** (CC0): *Modular Space Kit*, *City Kit (Commercial / Suburban)*, *Nature Kit*, *Car Kit*.
  Best for vehicles (the procedural jeep/truck are the weakest pieces), detailed props (signs, fences,
  street furniture) and nature variety.
- **Quaternius** (CC0): *Ultimate Modular Ruins / Sci-Fi*, *Stylized Nature MegaKit*, *Ultimate Guns*.
  Good wall/floor sets with trims and doors, and trees with better silhouettes.
- **Meshy / generated models**: hero props only (a statue, a wreck, a team banner), one per map, decimated.

How they would plug in: a `model` piece (`{ type: 'model', url, scale, collide: 'box' | 'none' }`) loaded
once with `GLTFLoader` (+ meshopt, as the character is). Repeated models become one `InstancedMesh` per
mesh; one-offs are merged into the material buckets after `applyMatrix4`. Collision stays a box from the
model's bounds (or a list of boxes in the piece). Keep the shared palette by mapping the kits' materials
to `palette.ts` colours, so bought and procedural pieces sit together. Ship only the few models a map
uses (≈ 20–100 kB each with meshopt), never whole packs.
