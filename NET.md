# Multiplayer (arena)

Quake-style railgun deathmatch on top of the playground. Off by default: the page is
unchanged until the build has `VITE_PARTY_HOST` (or the URL has `?mp=1`).

## Layers

| Layer | Files | Knows about |
|---|---|---|
| Transport | `src/net/transport.ts` | one WebSocket, reconnect with backoff |
| Protocol | `src/net/protocol.ts` (shared with the server) | message shapes, version, limits, parsing |
| Game sync (client) | `src/net/game.ts`, `remote.ts`, `snapshot.ts`, `characters.ts` | lobby, snapshots, remote players, hits, chat, HUD |
| Rules (server) | `party/arena.ts` | hp, frags, respawns, sanity checks, top list (no PartyKit in it) |
| Host adapter | `party/server.ts`, `partykit.json` | PartyKit room "arena" |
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

Server → client

| t | fields | when |
|---|---|---|
| `welcome` | `v, id, self, spawn, yaw, players, top` | after hello |
| `join` / `leave` | `player` / `id, reason` | others come and go (`reason`: left, timeout) |
| `state` | `time, list: [id, Snapshot][]` | 15 Hz, everyone's latest snapshot in one frame |
| `shot` | `id, o, e` | relayed to everyone but the shooter |
| `hp` / `kill` | `id, hp, by` / `killer, victim, weapon` | a hit the server accepted |
| `respawn` | `id, p, yaw` | 2 s after a death, at the spawn point farthest from the living |
| `score` | `players: {id, frags, deaths, ping}[], top` | 1 Hz and right after a frag |
| `chat` / `sys` | `id, name, text` / `text` | chat, joins, leaves |
| `pong` / `error` | `c` / `code, msg` | |

Snapshot: `p` feet position, `v` velocity, `y` body yaw, `pt` aim pitch, `a` anim state
(`idle|walk|run|jump|crouchIdle|crouchWalk|prone|emote:/cmd`), `w` weapon (0 none, 1 held,
2 raised), `m` mount name (`Skateboard`, `Chair` or empty).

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
- You spawn with the railgun in hand; G drops it as before.

## Run locally

```sh
npx partykit dev --port 1999          # the arena server (state in .partykit/)
npm run build && npx vite preview --port 4797
open "http://localhost:4797/?mp=1"     # ?mp=1 without VITE_PARTY_HOST → <this host>:1999
```

From a phone on the same network or Tailscale, open `http://<mac-ip>:4797/?mp=1`: the
client then looks for the server on `<mac-ip>:1999`. `?party=<host:port>` picks another
server (local network addresses and `*.partykit.dev` only).

Tests: `node scripts/arena-test.mjs` (rules, no browser), `node scripts/mp-qa.mjs`
(two players + a spectator in headless Chromium), `node scripts/mp-regress.mjs`
(the old features, before vs. after, multiplayer off/online/offline).

## Go live (needs Daniel)

1. `npx partykit login` (GitHub login, once).
2. `npx partykit deploy` in the repo root. It prints the host, e.g.
   `daniellauding-arena.<github-user>.partykit.dev`. Check it: `curl https://<host>/parties/main/arena`.
3. Netlify → Site settings → Environment variables: `VITE_PARTY_HOST=<host>` (no `https://`).
4. Redeploy the site. The lobby now opens on load; `?mp=0` turns it off for one visit.

Until step 3 nothing changes on the live site.
