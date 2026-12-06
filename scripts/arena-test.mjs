// Unit tests for the arena rules (party/arena.ts): no PartyKit, no browser.
//   node scripts/arena-test.mjs        (Node 22.18+: runs the .ts directly)
import { Arena } from '../party/arena.ts'
import { PROTOCOL_VERSION, RAIL_COOLDOWN_MS, RESPAWN_MS, TIMEOUT_MS, cleanText, parseClientMsg } from '../src/net/protocol.ts'

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

function setup() {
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
  const arena = new Arena(io)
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

console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
