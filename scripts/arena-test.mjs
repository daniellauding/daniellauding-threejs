// Unit tests for the arena rules (party/arena.ts): no server, no browser (PARTY=host:port adds a live pass).
//   node scripts/arena-test.mjs        (Node 22.18+: runs the .ts directly)
import { Arena } from '../party/arena.ts'
import { PROTOCOL_FEATURES, PROTOCOL_VERSION, RAIL_COOLDOWN_MS, RESPAWN_MS, TIMEOUT_MS, cleanText, parseClientMsg } from '../src/net/protocol.ts'

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

function setup(config) {
  const sent = [] // [to, msg]  (to = '*' for broadcast)
  const closed = []
  let saved = null
  const io = {
    send: (id, msg) => sent.push([id, msg]),
    broadcast: (msg, except = []) => sent.push(['*', msg, except]),
    close: (id) => closed.push(id),
    loadTop: async () => [],
    saveTop: async (top) => { saved = top },
  }
  const arena = new Arena(io, config)
  let now = 1000
  const join = (id, name, extra = {}) => {
    arena.connect(id, now)
    arena.message(id, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, character: 'daniel', spectator: false, ...extra }), now)
    return sent.findLast(([to, m]) => to === id && m.t === 'welcome')?.[1]
  }
  // put a player somewhere without the speed clamp (as if they had walked there)
  const place = (id, p) => { const pl = arena.players.get(id); pl.snap.p = [...p]; pl.snapAt = now }
  const snap = (id, p, extra = {}) => arena.message(id, JSON.stringify({ t: 's', s: { p, v: [0, 0, 0], y: 0, pt: 0, a: 'idle', w: 1, m: '', ...extra } }), now)
  const shot = (id, o, e, hit) => arena.message(id, JSON.stringify({ t: 'shot', o, e, hit }), now)
  return {
    arena, sent, closed, join, snap, shot, place,
    get saved() { return saved },
    get now() { return now },
    advance(ms) { now += ms },
    of: (t) => sent.filter(([, m]) => m.t === t).map(([, m]) => m),
  }
}

// ---- joining
{
  const s = setup()
  const w = s.join('a', 'Alice')
  check('welcome carries id, own name, spawn', w && w.id === 'a' && w.self.name === 'Alice' && Array.isArray(w.spawn))
  const w2 = s.join('b', 'alice')
  check('duplicate names get a suffix', w2.self.name === 'alice#2', w2.self.name)
  s.arena.connect('old', s.now)
  s.arena.message('old', JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION + 1, name: 'X', character: 'daniel' }), s.now)
  check('wrong protocol version: error and close', s.of('error').some((m) => m.code === 'version') && s.closed.includes('old'))
  s.arena.connect('q', s.now)
  s.arena.message('q', JSON.stringify({ t: 'chat', text: 'hi' }), s.now)
  check('nothing before hello', !s.of('chat').length)
  const w3 = s.join('c', 'Mallory', { character: '<img src=x>' })
  check('unknown character id falls back to daniel', w3.self.character === 'daniel')
}

// ---- text
const dirty = ' a' + String.fromCharCode(0) + 'b' + String.fromCharCode(0x202e) + 'c\n\nd e '
check('cleanText strips control, bidi and newline characters, trims, caps', cleanText(dirty, 4) === 'abcd', cleanText(dirty, 4))
check('parse rejects junk', parseClientMsg('{nope') === null && parseClientMsg('x'.repeat(5000)) === null && parseClientMsg('{"t":"evil"}') === null)

// ---- movement sanity
{
  const s = setup()
  s.join('a', 'Alice')
  s.place('a', [0, 0, 0])
  s.advance(66)
  s.snap('a', [50, 0, 0]) // 50 m in 66 ms
  const p = s.arena.players.get('a').snap.p
  check('speed hack clamped to a legit step', p[0] > 0 && p[0] < 6, p)
  s.advance(66)
  s.snap('a', [500, 0, 0])
  check('position stays in the world', Math.hypot(...s.arena.players.get('a').snap.p) < 100)
}

// ---- railgun
{
  const s = setup()
  s.join('a', 'Alice')
  s.join('b', 'Bob')
  s.place('a', [0, 0, 10])
  s.place('b', [0, 0, 0])
  s.advance(100)
  // a miss well wide of Bob
  s.shot('a', [0, 1.4, 10], [8, 1.1, -20], 'b')
  check('hit claim far from the shot line: no damage', !s.of('kill').length)
  check('the beam is relayed to others, not the shooter', s.sent.some(([to, m, ex]) => to === '*' && m.t === 'shot' && ex.includes('a')))
  // too soon after the last shot
  s.advance(RAIL_COOLDOWN_MS / 3)
  s.shot('a', [0, 1.4, 10], [0, 1.1, -1], 'b')
  check('faster than the rail fires: ignored', !s.of('kill').length)
  // shot from far away from where the shooter is
  s.advance(RAIL_COOLDOWN_MS)
  s.shot('a', [0, 1.4, 3], [0, 1.1, -1], 'b')
  check('shot origin away from the shooter: ignored', !s.of('kill').length)
  // a real hit
  s.advance(RAIL_COOLDOWN_MS)
  s.shot('a', [0.2, 1.45, 9.6], [0, 1.1, 0.3], 'b')
  const kill = s.of('kill')[0]
  check('plausible hit: frag', kill && kill.killer === 'a' && kill.victim === 'b')
  const A = s.arena.players.get('a').info, B = s.arena.players.get('b').info
  check('frags and deaths counted', A.frags === 1 && B.deaths === 1 && !B.alive)
  // the dead don't shoot, and dead bodies stay put
  s.advance(RAIL_COOLDOWN_MS)
  s.snap('b', [5, 0, 5])
  check('dead body does not move', s.arena.players.get('b').snap.p[0] === 0)
  s.shot('b', [0, 1.4, 0], [0, 1.1, 9.7], 'a')
  check('dead players cannot frag', s.of('kill').length === 1)
  // respawn after RESPAWN_MS on a tick
  s.advance(RESPAWN_MS - RAIL_COOLDOWN_MS - 100) // the kill was RAIL_COOLDOWN_MS ago
  s.arena.tick(s.now)
  check('not respawned before 2 s', !s.of('respawn').length)
  s.advance(RAIL_COOLDOWN_MS + 200)
  s.arena.tick(s.now)
  const r = s.of('respawn')[0]
  check('respawned after 2 s at a spawn point', r && r.id === 'b' && B.alive && B.hp === 100 && Math.hypot(r.p[0], r.p[2]) > 5, r)
  // magazine: 10 shots then a pause
  const s2 = setup()
  s2.join('a', 'A'); s2.place('a', [0, 0, 0])
  let relayed = 0
  for (let i = 0; i < 12; i++) { s2.advance(RAIL_COOLDOWN_MS + 10); s2.shot('a', [0, 1.4, 0], [0, 1.4, -10]); }
  relayed = s2.of('shot').length
  check('11th and 12th shot without reloading are ignored', relayed === 10, relayed)
}

// ---- spectators, chat, rate limit, timeout, top list
{
  const s = setup()
  s.join('a', 'Alice')
  s.join('w', 'Watcher', { spectator: true })
  s.snap('w', [0, 0, 0])
  check('spectators send no body', !s.arena.players.get('w').snap)
  s.arena.message('a', JSON.stringify({ t: 'chat', text: 'hello' }), s.now)
  s.arena.message('a', JSON.stringify({ t: 'chat', text: 'spam' }), s.now)
  const chats = s.of('chat')
  check('chat relayed with the name, rate limited', chats.length === 1 && chats[0].name === 'Alice' && chats[0].text === 'hello')
  for (let i = 0; i < 400; i++) s.arena.message('a', '{"t":"ping","c":1}', s.now)
  check('flooding gets the client closed', s.closed.includes('a'))

  const t = setup()
  t.join('a', 'Alice'); t.join('b', 'Bob')
  t.place('a', [0, 0, 10]); t.place('b', [0, 0, 0])
  t.advance(500)
  t.shot('a', [0, 1.4, 9.6], [0, 1.1, 0.3], 'b')
  t.arena.close('a')
  check('leaving records the session in the top list', t.saved && t.saved[0].name === 'Alice' && t.saved[0].frags === 1, t.saved)
  // Alice again, a worse session: the list keeps her best one, once
  t.join('a2', 'Alice'); t.arena.close('a2')
  t.join('a3', 'Alice'); t.place('a3', [0, 0, 10]); t.advance(600); t.shot('a3', [0, 1.4, 9.6], [0, 1.1, 0.3], 'b')
  t.arena.close('a3')
  check('top list: one entry per name', t.saved.filter((e) => e.name === 'Alice').length === 1, t.saved)
  t.advance(TIMEOUT_MS + 1)
  t.arena.tick(t.now)
  check('silent players time out after 10 s', !t.arena.players.has('b') && t.of('leave').some((m) => m.id === 'b' && m.reason === 'timeout'))
}

// ---- the map size limit (format.ts): per axis, bounded by the world's circle at the map's anchor
{
  const { validateMap, mapMaxWidth } = await import('../src/maps/format.ts')
  const maps = await Promise.all(['arena1', 'outpost', 'longshot'].map((id) => import(`../src/maps/data/${id}.ts`).then((m) => m.default)))
  check('size: every map file validates clean (Longshot 120 × 24 included)', maps.every((m) => validateMap(m).length === 0), maps.map((m) => [m.id, validateMap(m)]))
  const sized = (size) => validateMap({ ...maps[0], size }).filter((w) => /^size/.test(w))
  check('size: 50 × 50 fits, 51 deep does not, 121 × 24 is too wide, 120 × 24 fits', !sized([50, 50]).length && sized([20, 51]).length === 1 && sized([121, 24]).length === 1 && !sized([120, 24]).length)
  check('size: the width shrinks with depth (circle)', mapMaxWidth(24) === 120.9 && mapMaxWidth(50) === 78.9 && mapMaxWidth(10) > mapMaxWidth(40))
}

// ---- maps on the server: Longshot (120 × 24, east-west, two teams) from its own map file
{
  const s = setup({ rotation: ['longshot'] })
  const wa = s.join('a', 'Ann', { f: PROTOCOL_FEATURES })
  const wb = s.join('b', 'Ben', { f: PROTOCOL_FEATURES })
  const side = (w) => (w.self.team === 'b' ? w.spawn[0] < -40 : w.spawn[0] > 40) // B west, A east
  const inBox = (p) => p[0] >= -60 && p[0] <= 60 && p[2] >= -74 && p[2] <= -50 && Math.hypot(p[0], p[2]) < 95
  check('longshot: the room is on it, a team map', wa.map === 'longshot' && wa.mode === 'teams', { map: wa.map, mode: wa.mode })
  check('longshot: two players on opposite teams', wa.self.team && wb.self.team && wa.self.team !== wb.self.team, [wa.self.team, wb.self.team])
  check('longshot: each spawns on their own team\'s side, inside the map and the world', side(wa) && side(wb) && inBox(wa.spawn) && inBox(wb.spawn), [wa.spawn, wb.spawn])
  s.advance(9000) // past the hold at the spawn while the map loads
  s.place('a', [59, 0, -70]); s.advance(66); s.snap('a', [63, 0, -70])
  const p = s.arena.players.get('a').snap.p
  check('longshot: positions are kept in its box', p[0] > 59 && p[0] <= 61, p)
}

// ---- the real server (party/server.ts on wrangler dev), only with PARTY=host:port
//   npx wrangler dev --port 8787 &   PARTY=localhost:8787 node scripts/arena-test.mjs
if (process.env.PARTY) await live(process.env.PARTY)

async function live(host) {
  const http = await import('node:http')
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const base = `http://${host}/parties/main`
  const info = async () => (await fetch(`${base}/arena`)).json()

  const before = await info()
  check('live: GET /parties/main/arena answers', typeof before.online === 'number' && Array.isArray(before.top), before)
  check('live: other rooms do not exist', (await fetch(`${base}/elsewhere`)).status === 404)
  const cors = await fetch(`${base}/arena`, { headers: { origin: 'https://daniellauding-threejs.netlify.app' } })
  check('live: the site may read it (CORS)', cors.headers.get('access-control-allow-origin') === 'https://daniellauding-threejs.netlify.app')
  const foreign = await fetch(`${base}/arena`, { headers: { origin: 'https://example.com' } })
  check('live: other sites get no CORS header', !foreign.headers.get('access-control-allow-origin'))
  const upgrade = (origin) => new Promise((resolve) => {
    const [hostname, port] = host.split(':')
    const req = http.request({ hostname, port, path: '/parties/main/arena?_pk=probe', headers: {
      origin, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
    } })
    req.on('upgrade', (_res, socket) => { socket.destroy(); resolve(101) })
    req.on('response', (res) => { res.resume(); resolve(res.statusCode) })
    req.on('error', () => resolve(0))
    req.end()
  })
  check('live: a socket from another site is refused', (await upgrade('https://example.com')) === 403)
  check('live: a socket from the site is accepted', (await upgrade('https://daniellauding-threejs.netlify.app')) === 101)

  const tag = Math.random().toString(36).slice(2, 7)
  const client = (id) => {
    const ws = new WebSocket(`ws://${host}/parties/main/arena?_pk=${id}`)
    const got = []
    ws.addEventListener('message', (e) => got.push(JSON.parse(e.data)))
    const opened = new Promise((r) => ws.addEventListener('open', r))
    const until = async (pred, ms = 4000) => {
      for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(20)) { const m = got.find(pred); if (m) return m }
      return null
    }
    return { ws, got, opened, until, send: (m) => ws.send(JSON.stringify(m)) }
  }
  const snapAt = (p) => ({ t: 's', s: { p, v: [0, 0, 0], y: 0, pt: 0, a: 'idle', w: 2, m: '' } })
  const a = client(`a-${tag}`), b = client(`b-${tag}`)
  await Promise.all([a.opened, b.opened])
  a.send({ t: 'hello', v: PROTOCOL_VERSION, name: `Ann${tag}`, character: 'daniel', spectator: false, f: 1 })
  const wa = await a.until((m) => m.t === 'welcome')
  check('live: welcome, connection id from _pk', wa && wa.id === `a-${tag}` && wa.f >= 1, wa && { id: wa.id, f: wa.f })
  b.send({ t: 'hello', v: PROTOCOL_VERSION, name: `Bo${tag}`, character: 'daniel', spectator: false, f: 1 })
  const wb = await b.until((m) => m.t === 'welcome')
  check('live: the other player sees the join', !!(await a.until((m) => m.t === 'join' && m.player.id === `b-${tag}`)))
  b.send({ t: 'chat', text: 'hej' })
  check('live: chat relayed with the name', !!(await a.until((m) => m.t === 'chat' && m.text === 'hej' && m.name === `Bo${tag}`)))
  b.send({ t: 'ping', c: 1, rtt: 0 })
  check('live: pong', !!(await b.until((m) => m.t === 'pong' && m.c === 1)))

  // walk B up to A (≤ 40 m/s, under the speed clamp), then a railgun frag
  const pa = wa.spawn, pb = [...wb.spawn]
  a.send(snapAt(pa)); b.send(snapAt(pb))
  for (let i = 0; i < 200; i++) {
    const dx = pa[0] - pb[0], dz = pa[2] - 5 - pb[2], d = Math.hypot(dx, dz)
    if (d < 0.5) break
    const step = Math.min(d, 3.5)
    pb[0] += (dx / d) * step; pb[2] += (dz / d) * step; pb[1] = pa[1]
    b.send(snapAt(pb)); a.send(snapAt(pa))
    await sleep(100)
  }
  check('live: state snapshots at 15 Hz', !!(await a.until((m) => m.t === 'state' && m.list.some(([id]) => id === `b-${tag}`))))
  await sleep(600)
  a.send({ t: 'shot', o: [pa[0], pa[1] + 1.4, pa[2] - 0.4], e: [pb[0], pb[1] + 1.1, pb[2] + 0.3], hit: `b-${tag}` })
  check('live: the server accepts the hit and scores a frag', !!(await a.until((m) => m.t === 'kill' && m.killer === `a-${tag}`)))

  a.ws.close()
  check('live: leaving is broadcast', !!(await b.until((m) => m.t === 'leave' && m.id === `a-${tag}`)))
  await sleep(300)
  const after = await info()
  check('live: the frag reached the top list (Durable Object storage)', after.top.some((e) => e.name === `Ann${tag}` && e.frags === 1), after.top)
  b.ws.close()
  await sleep(300)
  console.log(`live: top list now ${JSON.stringify(after.top.map((e) => `${e.name}:${e.frags}`))}`)
}

console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
