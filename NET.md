# Multiplayer (arena)

Quake-style railgun deathmatch on top of the playground. Off by default: the page is
unchanged until the build has `VITE_PARTY_HOST` (or the URL has `?mp=1`).

## Layers

| Layer | Files | Knows about |
|---|---|---|
| Transport | `src/net/transport.ts` | one WebSocket (partysocket), reconnect with backoff |
| Protocol | `src/net/protocol.ts` (shared with the server) | message shapes, version, limits, parsing |
| Game sync (client) | `src/net/game.ts`, `remote.ts`, `snapshot.ts`, `characters.ts` | lobby, snapshots, remote players, hits, chat, HUD |
| Rules (server) | `party/arena.ts` | hp, frags, respawns, sanity checks, top list (no host code in it) |
| Host adapter | `party/server.ts`, `wrangler.jsonc` | PartyServer Durable Object, room "arena", origin check |
| UI | `src/ui/lobby.ts`, `src/ui/mpHud.ts`, `src/ui/lobby.css` | lobby, scoreboard, kill feed, name tags |

Hooks into the existing game (all no-ops when multiplayer is off):
- `src/main.ts`: loads `src/net/game.ts` only when `multiplayerHost()` returns a host.
- `src/weapon/index.ts`: `weapon.shotHook` adds remote hit capsules to the railgun raycast and reports each shot.
- `src/ui/chat.ts`: `setChatSender()` sends plain chat lines to everyone; `/commands` stay local.
- `src/net/snapshot.ts` reads the local player (position, facingYaw, camera pitch, anim
  state, rifle, mount). Swap it for the controller's `getSnapshot()/applySnapshot()` when that lands.

## Protocol (v1, JSON text frames)

`PROTOCOL_VERSION` in `src/net/protocol.ts`. A client with another version gets
`{t:'error', code:'version'}` and is closed. Bump it on any breaking change.

Client → server

| t | fields | when |
|---|---|---|
| `hello` | `v, name, character, spectator` | on every (re)connect |
| `s` | `s: Snapshot` | 15 Hz while playing |
| `shot` | `o` muzzle, `e` end point, `hit?` target id | each railgun shot |
| `chat` | `text` (≤ 140) | Enter + text without `/` |
| `ping` | `c` client time, `rtt` last measured | every 2 s |
| `fire` | `w:'mg'`, `o`, `e`, `hit?` | each machinegun bullet (features ≥ 1) |
| `proj` | `w:'rl'\|'gr'`, `o` muzzle, `v` velocity | a rocket/grenade leaves the hand (features ≥ 1) |
| `boom` | `w`, `p` where it went off | the owner's rocket/grenade exploded (features ≥ 1) |

Server → client

| t | fields | when |
|---|---|---|
| `welcome` | `v, id, self, spawn, yaw, players, top` | after hello |
| `join` / `leave` | `player` / `id, reason` | others come and go (`reason`: left, timeout) |
| `state` | `time, list: [id, Snapshot][]` | 15 Hz, everyone's latest snapshot in one frame |
| `shot` | `id, o, e` | relayed to everyone but the shooter |
| `fire` / `proj` / `boom` | `id` + the client's fields | relayed to everyone but the shooter (draw tracers, flying projectiles, the blast; push yourself away from it) |
| `hp` / `kill` | `id, hp, by` / `killer, victim, weapon` (`rail`, `mg`, `rl`, `gr`; features 4: `sn`, `pi`, `kn`, `fall`) | a hit the server accepted |
| `respawn` | `id, p, yaw` | 2 s after a death, at the spawn point farthest from the living |
| `score` | `players: {id, frags, deaths, ping}[], top` | 1 Hz and right after a frag |
| `chat` / `sys` | `id, name, text` / `text` | chat, joins, leaves |
| `pong` / `error` | `c` / `code, msg` | |

Snapshot: `p` feet position, `v` velocity, `y` body yaw, `pt` aim pitch, `a` anim state
(`idle|walk|run|jump|crouchIdle|crouchWalk|prone|emote:/cmd`), `w` weapon (0 none, 1 held,
2 raised), `m` mount name (`Skateboard`, `Chair` or empty).

### Weapons 2 (additive, still v1)

`PROTOCOL_FEATURES` (now 4, see "Sniper", "Votes" and "Maps" below) goes in `hello.f` and comes back in `welcome.f`. Old clients
and servers ignore the new messages, so nothing breaks either way; a client only sends
`fire`/`proj`/`boom` when the server said `f ≥ 1` (otherwise the other weapons are local only).

- Machinegun `fire`: 8 damage, same origin/range/line checks as the railgun, ≥ 63 ms apart,
  magazine 40 refilled by a 1.26 s pause.
- `proj` registers a projectile (rockets ≥ 640 ms apart, grenades ≥ 560 ms, origin within 4 m
  of the shooter); a `boom` must match one of the shooter's from the last 6 s within its reach
  (rockets 126 m, grenades 45 m). The server then works out the splash itself from everyone's
  last snapshot (chest height): rockets 4 m / 90 damage, grenades 3.6 m / 80, falling off
  linearly; your own splash × 0.35. Dying from your own splash is a death without a frag.
- Knockback stays client-side (movement is the client's): each client pushes itself away
  from a `boom` it sees.

### Sniper, pistol, knife, falls (features 4, additive, still v1)

| t | dir | fields | when |
|---|---|---|---|
| `fire` | C→S | `w: 'sn'`, `o`, `e`, `hit?`, `head?` | a sniper round: bolt ≥ 1 s apart, magazine 5 (refilled by a 2.3 s pause), 250 m; 80, a head hit 150 when the line passes the head (1.6 m; crouched 1.0, prone 0.35) closer than the shins |
| `fire` | C→S | `w: 'pi'`, `o`, `e`, `hit?` | a pistol round: ≥ 119 ms apart, magazine 12 (1 s pause), 60 m, 20 |
| `fire` | C→S | `w: 'kn'`, `o`, `e`, `hit?`, `back?` | a stab: ≥ 400 ms apart; the two within 2.1 m + 1.2 m + lag; 50, or 200 when the victim's body yaw faces away from the attacker |
| `fall` | C→S | `hp` (0–100) | a landing that hurt (the client measures it, src/weapon/fall.ts); ≥ 400 ms apart; a death from it is a death without a frag |
| `fire` | S→C | `w: 'sn' \| 'pi' \| 'kn'` | relayed like the machinegun (a sniper slug and trail, a pistol tracer; a stab draws nothing) |
| `kill` | S→C | `weapon: 'sn' \| 'pi' \| 'kn' \| 'fall'` | kill feed SNIPER / PISTOL / KNIFE / FALL |

With an older server (f < 4) a sniper round goes as a railgun `shot` (100, 120 m); pistol and knife
hits and falls stay local. Remote players still show the railgun model in their hands (the snapshot
has no weapon id yet).

### Votes, host, admins (features 3, additive, still v1)

| t | dir | fields | when |
|---|---|---|---|
| `mapreq` | C→S | `map` | `/map <id>`, Esc menu: alone or host/admin → at once (a `map` + `respawn`s), else a vote |
| `vote` | C→S | `yes` | `/yes`, `/no`, the toast's buttons |
| `admin` | C→S | `secret` | `/admin <secret>` (one try per 3 s; compared without early exit) |
| `kick` | C→S | `name` | host/admin; the player gets `error` `kicked` and the client stops reconnecting |
| `rotation` | C→S | `on` | host/admin |
| `vote` | S→C | `phase` start/update/end, `id`, `by`, `map`, `ms`, `yes`, `no`, `voters`, `mine?`, `pass?` | a vote runs 20 s or until all voted; passes when yes > no |
| `room` | S→C | `host`, `admins[]`, `rotation`, `left?` | after welcome and on every change |

`PlayerInfo.host` / `.admin` flag them in `welcome` and `join`. Only clients with `f ≥ 3` get `vote`/`room`;
older ones get the vote as a chat line and cannot vote. Secret: `npx wrangler secret put ARENA_ADMIN_SECRET`
(locally `--var ARENA_ADMIN_SECRET:…`). An empty room resets to its first map and rotation setting.

### Maps (features 2, additive, still v1)

The room has a map (`src/maps`, MAPS.md "Multiplayer"); the server reads spawns, bounds, teams and how
deep the underground goes from the same map files (`party/maps.ts`).

| t | dir | fields | when |
|---|---|---|---|
| `welcome` | S→C | + `mode` (`ffa`/`teams`), `left` (ms until the map rotates; absent: it does not) | clients with `f ≥ 2` |
| `map` | S→C | `map`, `mode`, `teams?: [id, 'a'\|'b'][]`, `left` | the room moved on; `respawn`s on the new map follow at once |
| `round` | S→C | `phase: 'end'`, `ms`, `next`, `mode`, `score?: {a, b}` | a round ended: scoreboard for `ms`, no damage until the next map |
| `score` | S→C | players + `team` on team maps | as before |

`PlayerInfo.team` (`'a' | 'b'`) is set on team maps. Clients with `f < 2` get a `sys` line instead of
`map`/`round`. After a map change (and a join onto a map) the server keeps a player at the spawn it
gave until a snapshot arrives within 3 m of it (≤ 8 s): the client loads the map first and sends no
snapshots meanwhile. On team maps nobody hurts their own team; during the end of a round nobody gets hurt.

**Rotation** is off unless the Worker has these vars (`wrangler.jsonc` `vars`, or `--var` on `wrangler dev`):

| var | default | |
|---|---|---|
| `MAP_ROTATION` | (playground only) | map ids in turn, e.g. `arena1,outpost` |
| `MAP_ROUND_S` | 600 | round length |
| `MAP_ROUND_FRAGS` | off | end the round when a player (a team, on team maps) reaches this many |
| `MAP_END_S` | 10 | end-of-round scoreboard |

`GET /parties/main/arena` now also returns `map`, `mode`, `rotation` and `left`.

## Rules and rates

- Snapshots 15 Hz each way; remote players are drawn 100 ms in the past, interpolated
  (extrapolated up to 200 ms when a packet is late; a jump of > 6 m is a teleport).
- 100 hp, railgun 100 damage: one hit, one frag. Respawn after 2 s.
- The server checks a hit: shooter alive, fire rate (450 ms) and magazine (10, refilled by
  a 1.2 s pause), shot origin within 4 m of where the shooter is, range ≤ 120 m, and some
  part of the target (shins, chest, head) within 0.9 m of the shot line plus 0.25 s of the
  target's speed (lag).
- Movement is the client's, clamped: inside the world circle, no faster than sprint on a
  skateboard (44 m/s) between snapshots. A dead body stays where it fell.
- Rate limits: 60 messages/s per client (beyond 4× that the client is closed), chat
  one line per 0.6 s, names ≤ 16 and made unique (`Alice#2`), 24 players max.
- Timeout: 10 s without any message (the client pings every 2 s).
- Top list: best session per name, top 10 by frags, in room storage (written on leave and
  at most every 30 s). `GET https://<host>/parties/main/arena` returns who is on and the list.
- Collision between players is client-side: whoever walks into someone is stopped (slides
  around them); nobody standing still gets shoved.

## Controls (multiplayer)

- Hold `` ` `` or `P`: scoreboard (touch: tap the counter top left).
- Spectate: Space cycles free camera → each player.
- You spawn with the railgun in hand; G drops it as before. Pickups on the map give the
  other weapons (1–5; the pistol 6 and knife 7 are always yours; Q last); a respawn puts you back to the railgun, pistol and knife.
- Health in the bottom HUD is the server's number.

## Server (Cloudflare Worker + Durable Object)

Hosted PartyKit shut down on 23 Oct 2026, so the arena runs on
[PartyServer](https://docs.partykit.io/guides/migrate-to-partyserver/) in Daniel's own
Cloudflare account: `party/server.ts` is a Worker whose `ArenaServer` class is a
SQLite-backed Durable Object (works on the Workers free plan), configured in `wrangler.jsonc`.

- The binding is called `Main`, so the URL is the same as on PartyKit:
  `wss://<host>/parties/main/arena?_pk=<connection id>`. Only the room `arena` exists
  (any other name is a 404, so nobody can create rooms).
- The top list is in the Durable Object's storage (key `top`) and survives restarts and deploys.
- Pages allowed to connect (WebSocket `Origin`) and to read the GET with CORS:
  `https://daniellauding-threejs.netlify.app` (and `<id>--daniellauding-threejs.netlify.app`
  deploy previews), `localhost`/`127.0.0.1`, the Mac on Tailscale `100.99.52.126`, and
  home-network addresses (`192.168.*`, `10.*`). Others get 403. Edit `ALLOWED_ORIGIN` in
  `party/server.ts` to add one.
- Not hibernating: the room runs a 15 Hz clock while anyone is connected and stops it when empty.
- The client uses `partysocket` (`src/net/transport.ts`), loaded only with the multiplayer chunk.

## Run locally

```sh
npm run arena:dev                      # npx wrangler dev --ip 0.0.0.0 --port 8787 (state in .wrangler/)
npm run build && npx vite preview --host 0.0.0.0 --port 4797
open "http://localhost:4797/?mp=1"     # ?mp=1 without VITE_PARTY_HOST → <this host>:8787
```

From a phone on the same network or Tailscale, open `http://<mac-ip>:4797/?mp=1`: the
client then looks for the server on `<mac-ip>:8787`. `?party=<host:port>` picks another
server (local network addresses and `*.workers.dev` only).

Map rotation locally: `npx wrangler dev --port 8833 --var MAP_ROTATION:arena1,outpost --var MAP_ROUND_S:90 --var MAP_END_S:4`,
then `PARTY_ROT=localhost:8833 node scripts/maps-mp-qa.mjs` (add `PARTY_VOTE=<a wrangler dev with
--var ARENA_ADMIN_SECRET:qa-secret>` for the votes, host, admin and kick checks).

Tests: `node scripts/arena-test.mjs` (rules, no browser; with `PARTY=localhost:8787` it
also drives the real server on `wrangler dev`: CORS, origin check, join, chat, a frag,
the stored top list), `npm run arena:typecheck`, `node scripts/mp-qa.mjs` (two players +
a spectator in headless Chromium, `PARTY=localhost:8787`), `node scripts/mp-weapons2-qa.mjs`,
`node scripts/mp-regress.mjs` (the old features, before vs. after, multiplayer off/online/offline).

## Go live (needs Daniel)

1. Once: open https://dash.cloudflare.com → Workers & Pages, so the account gets its
   `<subdomain>.workers.dev` (the account has none yet; `wrangler deploy` also offers to make one).
2. `npx wrangler deploy` in the repo root (logged in: `npx wrangler whoami`). It prints the URL,
   `https://daniellauding-arena.<subdomain>.workers.dev`. Check it:
   `curl https://daniellauding-arena.<subdomain>.workers.dev/parties/main/arena` → `{"online":0,…}`.
3. Netlify → Site settings → Environment variables:
   `VITE_PARTY_HOST=daniellauding-arena.<subdomain>.workers.dev` (no `https://`).
4. Redeploy the site. The lobby now opens on load; `?mp=0` turns it off for one visit.

Until step 3 nothing changes on the live site. Logs: `npx wrangler tail daniellauding-arena`.
