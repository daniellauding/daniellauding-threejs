# Maps

Data-driven maps built from a modular low-poly kit, made in code (no downloads).
The playground stays the default and is untouched until you switch.

| Map | id | What it is |
|---|---|---|
| Playground | `playground` | The open sandbox: props, shooting range, horses, environments (Esc menu) |
| Arena 1 | `arena1` | Compact mirrored 2-team arena, 40 × 40 m, for 1v1 / 2v2 (small FFA works) |
| Outpost | `outpost` | Outdoor sample, 48 × 48 m: road, compound, lookout tower, vehicles, cistern, trees |

## Switching

- Chat: `/map` lists the maps, `/map arena1`, `/map outpost`, `/map playground`.
- Esc menu: the Maps group (the current one is marked).
- URL: `?map=arena1` starts there (offline).
- Picking an environment (Beach, Forest…) in the menu goes back to the playground first: environments are the playground's skins.
- Multiplayer: the room's map comes from the server. `welcome` carries `map` (default `playground`;
  older servers leave it out, which means the same). `/map` is refused while connected. The server only
  carries the field for now (`Arena.map` in `party/arena.ts`); rotating maps later also needs per-map
  spawn points on the server (see "Rough edges").

## How it fits in

```
src/maps/
  format.ts     the format (types, limits) and validateMap()
  palette.ts    palette, surfaces, shared materials, canvas textures, water shader, sky presets
  kit.ts        every piece: its triangles, its collision boxes, its volumes (pads, traps, ladders)
  build.ts      MapDef → one merged mesh per material + plain lists for the runtime
  runtime.ts    load/unload, per-frame physics (boxes, water, pads, ladders, traps, bounds)
  hooks.ts      the three hooks the game reads (loop step, shot hit list, server map)
  index.ts      registry, /map, menu, ?map= (the kit loads on first use)
  data/         arena1.ts, outpost.ts, mirror.ts (north ↔ south mirroring for 2-team maps)
```

- A map sits at a fixed spot in the world (`MAP_ANCHOR`, 62 m south of the playground's middle) so it
  never overlaps the playground's props, range, pickups or horses, and stays inside `WORLD_RADIUS`
  (95 m, the server's bound too). That is why a map is at most 50 × 50 m.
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
- Draw calls: one mesh per material (≈ 6–8) plus water and fire. Arena 1 measures 55–78 draw calls in
  play (budget 150), ≈ 16k triangles of map; Outpost ≈ 49 calls, ≈ 12k triangles. The playground is 53.

## The format (v1)

Plain data: a TS object (`satisfies MapDef`) or JSON with the same shape.

**Coordinates.** Metres. Seen from above with **north up**: `x` grows east, `z` grows south, `y` is up.
`[0, 0]` is the middle of the map. Angles are **degrees, clockwise from north** (0 faces north, 90 east).
`dir` (`'n' | 'e' | 's' | 'w'`) is the same as `rot` 0/90/180/270.

```ts
{
  format: 'gubbe-map', version: 1,
  id: 'my-map',                 // a–z 0–9 -, what /map takes
  name: 'My Map',
  size: [40, 40],               // playable square, ≤ 50 × 50; players are kept inside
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

### Behaviour worth knowing

- You step up 0.4 m without jumping; a jump clears ~1.5 m; mantling climbs chest-high ledges.
- Water slows you to 55 %; deeper than 1.25 m you float and can jump out. Shallow strips are fine for wading.
- Offline, death (trap, kill volume, falling below −20 m) respawns you on a random map spawn after 2 s.
  In multiplayer the server owns health: a trap sends you to a spawn instead.
- Pickup defaults: weapon mg 40 / rl 6 / gr 4, ammo 50 / 5 / 3, health 25, respawn 15 s.

## How an AI should write a map

1. **Start from the brief and a sketch.** Decide the size (≤ 50 × 50), where each team starts, and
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

`npm run dev`, then `node scripts/maps-qa.mjs` (env `SCENE_URL`, `OUT`; `PARTY=localhost:8787` adds a
multiplayer check). It loads each map (Arena 1 through the chat command), checks spawn, walking, a wall,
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
  props.ts             properties form per piece type (plus any unknown field, e.g. a future `level`)
  validate.ts          validateMap() + editor checks
  diff.ts, patch.ts    AI answers: patch/full → whole map, diff for the preview
  ai.ts, schema.ts     AI panel, the compact format summary, the copy-prompt text
  io.ts                JSON download/upload, Copy as TS, Play
netlify/functions/map-ai.ts   the AI endpoint (server side)
src/maps/custom.ts            ?map=custom: the game reads the editor's draft
```

**Maps.** Load built-in (Arena 1, Outpost, and any map added to `MAPS`; the playground is not a map file),
**New** (name, size ≤ 50 × 50, sky, ground, outside, team colours; starts with outer walls and a spawn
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
the selected thing (map settings when nothing is selected). **Level:** the selector stays hidden until
items carry a numeric `level` (the underground work); then it filters the top view and new items get
that level.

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
  Accept → undo), the level selector, Play (the game loads the draft, the player stands on its spawn),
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

- Server: spawns and the world bound are still the playground's. Before the server picks another map
  it needs that map's spawn points (export them from the map data) and should send `map` before spawning.
- Traps do nothing to health in multiplayer (the server owns hp); they send you to a spawn.
- Offline bots stay on the playground (they know nothing of map boxes).
- No real underground yet: the floor is y = 0 everywhere and "below" is built as an underpass. Digging
  down needs a per-map floor height in the loop (and in grenades, aim and pickups, which assume y = 0).
- Ladders are a simple volume (no climbing animation: he walks in place).
- Explosive barrels are only a look.

## CC0 kits and generated models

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
