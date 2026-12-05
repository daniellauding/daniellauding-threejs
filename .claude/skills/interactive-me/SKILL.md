---
name: interactive-me
description: Work on Daniel's interactive 3D character ("gubben") in src/me – add Meshy animations to the rig, merge and optimise GLBs, add a new state or interactable object, run the headless test scene. Use when asked to add a move/clip, a new prop, fix a pose glitch, or embed the character in another page.
---

# Interactive me (src/me)

Vanilla TS + three r184. Everything lives in `src/me/`, mounted with:

```ts
import { mountMe } from './me'
const h = await mountMe(el, { keys: 'focus', scrollOnWalk: false, hints: true, lang: 'sv' })
// h.me = controller, h.destroy()
```

Dev page: `npm run dev` → `http://localhost:5173/me.html` (`?scroll=1` = inside a scrolling page, `?test=1` = debug API on `window.__me`, no greeting).

## Map

| File | Owns |
|---|---|
| `clips.ts` | logical clip keys → GLB names, root-motion stripping |
| `avatar.ts` | model, mixer, `play()` (fades out **all** other actions), bone helpers, hips sampling |
| `states.ts` | `StateName`, `ALLOWED` transition table, one `StateDef` per state |
| `me.ts` | controller: pos/vel/yaw, `go()`, movement, chair/shelf/throw logic, procedural layers |
| `world.ts` | desk corner, height field, `ScreenPainter` (screensaver in the desk texture) |
| `chair.ts` | chair object: push, spin, wobble, auto-detected facing + seat height |
| `camera.ts`, `input.ts`, `grab.ts`, `hints.ts` | orbit rig, keys, drag/throw, shortcut line |
| `tuning.ts` | speeds, clip speeds, chair numbers |

Rules that keep it glitch-free:
- Exactly one state. Add a state = add it to `StateName`, `ALLOWED` (both directions you need) and `STATES`. `go()` refuses anything not in the table and logs `[me] refused`.
- A state picks its clip in `enter()`; never call `avatar.play` from outside a state.
- Locomotion clips must be in place (`IN_PLACE` in `clips.ts`). Speeds in `tuning.ts`: `CLIP_SPEED` is the clip's natural ground speed; playback rate = real speed / clip speed.
- Seated states set `seated: true` and call `followChair(clip)` / `setSeatAnchor(w)`; the anchor pins Hips x/z to `chair.seatPoint()` after the mixer runs.

## Add an animation from Meshy

Never generate new models without asking Daniel (credits). Animations on the existing rig are fine when he asked for them.

Key: `~/.claude.json` → `mcpServers.meshy.env` (read it at runtime; **never write the key into a file or commit**).

1. Find action ids:
   `GET https://api.meshy.ai/openapi/v1/animations/library?search=<word>` (Bearer key) → `action_id`, `name`.
   Known useful: 478 Bar Hang Idle, 446/447 Hang and Climb Left/Right, 476 Hang and Push with Foot.
2. Animate the rig (max 10 `action_ids` per request):
   `POST https://api.meshy.ai/openapi/v1/animations` with
   `{ "rig_task_id": "01a24697-ef34-75f8-ad4e-fe8c152417c8", "action_ids": [478] }`
   Poll `GET /openapi/v1/animations/<task id>` until `status` is `SUCCEEDED`; download `result.animation_glb_url` (→ `b.glb`).
3. Merge the new clips onto the current skeleton by node name (copy of the scratchpad `merge.mjs`):

```js
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const a = await io.read('me.glb'), b = await io.read('b.glb')
const nodes = new Map(a.getRoot().listNodes().map((n) => [n.getName(), n]))
for (const an of b.getRoot().listAnimations()) {
  const na = a.createAnimation(an.getName())
  for (const ch of an.listChannels()) {
    const s = ch.getSampler(), tn = nodes.get(ch.getTargetNode().getName())
    if (!tn) continue
    const inp = a.createAccessor().setArray(s.getInput().getArray().slice()).setType(s.getInput().getType())
    const out = a.createAccessor().setArray(s.getOutput().getArray().slice()).setType(s.getOutput().getType())
    const ns = a.createAnimationSampler().setInput(inp).setOutput(out).setInterpolation(s.getInterpolation())
    na.addSampler(ns).addChannel(a.createAnimationChannel().setTargetNode(tn).setTargetPath(ch.getTargetPath()).setSampler(ns))
  }
}
const buf = a.getRoot().listBuffers()[0]
for (const acc of a.getRoot().listAccessors()) acc.setBuffer(buf)
await io.write('me-merged.glb', a)
```

   Deps: `npm i -D @gltf-transform/core @gltf-transform/extensions meshoptimizer` in a scratch folder (not the app).
4. Optimise: `npx @gltf-transform/cli optimize me-merged.glb public/models/me/me.glb --compress meshopt --texture-compress webp`
5. Wire it: add a key in `CLIP` (`clips.ts`), add to `IN_PLACE` if it is a moving loop, use it in a state's `enter()`.
6. Check the frames: `node scripts/me-strip.mjs <clipKey> 10` → `test-output/strip-<clip>.png` (good for picking a frozen frame; e.g. Regular_Jump stretches the hoodie mid-air, so jumps use Jump_Run).

## Add an object / interactable

1. Load its GLB in `index.ts` next to desk/chair (`loader.loadAsync(base + 'x.glb')`), meshopt-compressed like above.
2. Give it a class like `Chair`: own `group`, its own update, and a way to block movement. Standing/blocking uses the height field – either rasterise it into `DeskCorner` (static props) or check it in `moveBody` (moving props).
3. Interaction = a state (or a key in an existing state's `key()` handler) plus an `ALLOWED` entry. Proximity checks go in `Me` (`nearX()`), and the hint line in `hints.ts` (only show keys that work right now).

## Test scene

```
npm run dev                 # port 5173
npm run test:me             # or ME_URL=http://localhost:<port>/me.html?test=1 node scripts/me-test.mjs
node scripts/me-sheet.mjs   # contact sheets test-output/me/sheet-*.png (front | side | back)
```

Playwright: `playwright-core` from `/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules`, headless shell `~/Library/Caches/ms-playwright/chromium_headless_shell-1248/...` with `--use-gl=swiftshader --enable-unsafe-swiftshader` (override with `PLAYWRIGHT_CORE`, `CHROME`). `ONLY=09-hanging` limits screenshots.

The debug API (`?test=1`): `pause/step(s)/view(yaw,pitch,dist,target)/place/placeChair/chairHome/press/release/metrics/screenOf/hints`. Add a scenario for every new state and **look at the sheets** – through the chair, beside the chair, sliding feet, sudden spins. Checks that must stay green: weights sum ≈ 1 after each transition, `seatErr` < 3 cm while seated, U-turn < 0.35 rad/frame.
