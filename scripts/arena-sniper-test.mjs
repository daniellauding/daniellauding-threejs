// Unit tests for the server's sniper rifle, pistol, knife and fall damage (party/arena.ts, features 4):
// no server, no browser.   node scripts/arena-sniper-test.mjs   (Node 22.18+: runs the .ts directly)
import { Arena } from '../party/arena.ts'
import {
  PROTOCOL_VERSION, PROTOCOL_FEATURES, FEATURE_SNIPER, SN_COOLDOWN_MS, SN_RANGE, PI_COOLDOWN_MS, PI_MAG, KN_COOLDOWN_MS, FI_COOLDOWN_MS, parseClientMsg,
} from '../src/net/protocol.ts'

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

function setup() {
  const sent = []
  const io = {
    send: (id, msg) => sent.push([id, msg]),
    broadcast: (msg, except = []) => sent.push(['*', msg, except]),
    close: () => {},
    loadTop: async () => [],
    saveTop: async () => {},
  }
  const arena = new Arena(io, {})
  let now = 1000
  const join = (id, name) => {
    arena.connect(id, now)
    arena.message(id, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, character: 'daniel', spectator: false, f: PROTOCOL_FEATURES }), now)
  }
  const place = (id, p, extra = {}) => { const pl = arena.players.get(id); pl.snap = { p: [...p], v: [0, 0, 0], y: 0, pt: 0, a: 'idle', w: 1, m: '', ...extra }; pl.snapAt = now; pl.hold = null }
  const msg = (id, m) => arena.message(id, JSON.stringify(m), now)
  const hp = (id) => arena.players.get(id).info.hp
  return { arena, sent, join, place, msg, hp, advance: (ms) => { now += ms }, of: (t) => sent.filter(([, m]) => m.t === t).map(([, m]) => m) }
}

check('features: the sniper level is the current one', PROTOCOL_FEATURES >= FEATURE_SNIPER && FEATURE_SNIPER === 4)
check('parse: fire sn/pi/kn with head/back only where they mean something', (() => {
  const a = parseClientMsg(JSON.stringify({ t: 'fire', w: 'sn', o: [0, 0, 0], e: [1, 0, 0], head: true, back: true }))
  const b = parseClientMsg(JSON.stringify({ t: 'fire', w: 'kn', o: [0, 0, 0], e: [1, 0, 0], head: true, back: true }))
  const c = parseClientMsg(JSON.stringify({ t: 'fire', w: 'xx', o: [0, 0, 0], e: [1, 0, 0] }))
  return a.head === true && a.back === undefined && b.back === true && b.head === undefined && c === null
})())
check('parse: fall hp is clamped to 0..100', parseClientMsg(JSON.stringify({ t: 'fall', hp: 5000 })).hp === 100 && parseClientMsg(JSON.stringify({ t: 'fall', hp: -3 })).hp === 0)

// ---- sniper: body 80, head 150 (frag), range 250, bolt rate
{
  const s = setup()
  s.join('a', 'Alice'); s.join('b', 'Bob')
  s.place('a', [0, 0, 0]); s.place('b', [0, 0, -40])
  s.msg('a', { t: 'fire', w: 'sn', o: [0, 1.5, 0], e: [0, 1.1, -40], hit: 'b' })
  check('sniper body hit: 80', s.hp('b') === 20, s.hp('b'))
  s.msg('a', { t: 'fire', w: 'sn', o: [0, 1.5, 0], e: [0, 1.1, -40], hit: 'b' })
  check('sniper: a second round inside the bolt time is dropped', s.hp('b') === 20)
  s.advance(SN_COOLDOWN_MS)
  s.msg('a', { t: 'fire', w: 'sn', o: [0, 1.5, 0], e: [0, 1.6, -40], hit: 'b', head: true })
  check('sniper head hit: a frag ("sn" in the kill message)', s.hp('b') === 0 && s.of('kill').some((k) => k.weapon === 'sn' && k.killer === 'a'), s.of('kill'))
  check('sniper rounds are relayed as fire w:sn', s.of('fire').filter((f) => f.w === 'sn').length === 2)
}
{
  const s = setup()
  s.join('a', 'Alice'); s.join('b', 'Bob')
  s.place('a', [0, 0, 0]); s.place('b', [0, 0, -40])
  s.msg('a', { t: 'fire', w: 'sn', o: [0, 1.5, 0], e: [0, 0.4, -40], hit: 'b', head: true })
  check('sniper: a head claim on a shot through the shins is a body hit', s.hp('b') === 20, s.hp('b'))
}
{
  const s = setup()
  s.join('a', 'Alice'); s.join('b', 'Bob'); s.join('c', 'Cid')
  s.place('a', [0, 0, 0]); s.place('b', [0, 0, -200]); s.place('c', [0, 0, -300])
  s.msg('a', { t: 'fire', w: 'sn', o: [0, 1.5, 0], e: [0, 1.1, -200], hit: 'b' })
  check('sniper reaches 200 m (railgun: 120)', s.hp('b') === 20, s.hp('b'))
  s.advance(SN_COOLDOWN_MS)
  s.msg('a', { t: 'fire', w: 'sn', o: [0, 1.5, 0], e: [0, 1.1, -300], hit: 'c' })
  check(`sniper: not beyond ${SN_RANGE} m`, s.hp('c') === 100)
}

// ---- pistol: 20 a round, 12 in the magazine, its own rate and 60 m
{
  const s = setup()
  s.join('a', 'Alice'); s.join('b', 'Bob')
  s.place('a', [0, 0, 0]); s.place('b', [0, 0, -20])
  for (let i = 0; i < 3; i++) { s.msg('a', { t: 'fire', w: 'pi', o: [0, 1.5, 0], e: [0, 1.1, -20], hit: 'b' }); s.advance(PI_COOLDOWN_MS) }
  check('pistol: 3 rounds = 60 damage', s.hp('b') === 40, s.hp('b'))
  s.msg('a', { t: 'fire', w: 'pi', o: [0, 1.5, 0], e: [0, 1.1, -20], hit: 'b' }); s.msg('a', { t: 'fire', w: 'pi', o: [0, 1.5, 0], e: [0, 1.1, -20], hit: 'b' })
  check('pistol: two at once count as one', s.hp('b') === 20, s.hp('b'))
  s.place('b', [0, 0, -80]); s.advance(PI_COOLDOWN_MS)
  s.msg('a', { t: 'fire', w: 'pi', o: [0, 1.5, 0], e: [0, 1.1, -80], hit: 'b' })
  check('pistol: not at 80 m (range 60)', s.hp('b') === 20)
  check('pistol: magazine of 12', PI_MAG === 12)
}

// ---- knife: 50 from the front, a frag from behind, only within reach
{
  const s = setup()
  s.join('a', 'Alice'); s.join('b', 'Bob')
  // b faces +Z (y = 0); a stands in front of it (z + 1.5)
  s.place('a', [0, 0, 1.5]); s.place('b', [0, 0, 0], { y: 0 })
  s.msg('a', { t: 'fire', w: 'kn', o: [0, 1.2, 1.5], e: [0, 1.1, 0], hit: 'b', back: true })
  check('knife from the front: 50 (a back claim from the front does not count)', s.hp('b') === 50, s.hp('b'))
  s.advance(KN_COOLDOWN_MS)
  s.place('a', [0, 0, -1.5])
  s.msg('a', { t: 'fire', w: 'kn', o: [0, 1.2, -1.5], e: [0, 1.1, 0], hit: 'b', back: true })
  check('knife in the back: a frag ("kn")', s.hp('b') === 0 && s.of('kill').some((k) => k.weapon === 'kn'), s.of('kill'))
}
{
  const s = setup()
  s.join('a', 'Alice'); s.join('b', 'Bob')
  s.place('a', [0, 0, 8]); s.place('b', [0, 0, 0])
  s.msg('a', { t: 'fire', w: 'kn', o: [0, 1.2, 8], e: [0, 1.1, 0], hit: 'b' })
  check('knife: not from 8 m away', s.hp('b') === 100)
}

// ---- fists: 25 a punch, never a backstab, a short reach, their own cooldown
{
  const s = setup()
  s.join('a', 'Alice'); s.join('b', 'Bob')
  s.place('a', [0, 0, -1.2]); s.place('b', [0, 0, 0], { y: 0 })
  s.msg('a', { t: 'fire', w: 'fi', o: [0, 1.2, -1.2], e: [0, 1.1, 0], hit: 'b', back: true })
  check('fists: 25 a punch, from behind too (no backstab)', s.hp('b') === 75, s.hp('b'))
  s.msg('a', { t: 'fire', w: 'fi', o: [0, 1.2, -1.2], e: [0, 1.1, 0], hit: 'b' })
  check('fists: not again inside the cooldown', s.hp('b') === 75, s.hp('b'))
  s.advance(FI_COOLDOWN_MS)
  for (let i = 0; i < 3; i++) { s.msg('a', { t: 'fire', w: 'fi', o: [0, 1.2, -1.2], e: [0, 1.1, 0], hit: 'b' }); s.advance(FI_COOLDOWN_MS) }
  check('fists: four punches are a frag ("fi")', s.hp('b') === 0 && s.of('kill').some((k) => k.weapon === 'fi'), s.of('kill'))
}
{
  const s = setup()
  s.join('a', 'Alice'); s.join('b', 'Bob')
  s.place('a', [0, 0, 5]); s.place('b', [0, 0, 0])
  s.msg('a', { t: 'fire', w: 'fi', o: [0, 1.2, 5], e: [0, 1.1, 0], hit: 'b' })
  check('fists: not from 5 m away', s.hp('b') === 100)
}

// ---- falls: the client's number, capped, rate-limited, a death without a frag
{
  const s = setup()
  s.join('a', 'Alice')
  s.place('a', [0, 0, 0])
  s.msg('a', { t: 'fall', hp: 44 })
  check('fall: 44 off the tower', s.hp('a') === 56, s.hp('a'))
  s.msg('a', { t: 'fall', hp: 44 })
  check('fall: a second report at once is dropped', s.hp('a') === 56)
  s.advance(500)
  s.msg('a', { t: 'fall', hp: 999 })
  const a = s.arena.players.get('a').info
  check('fall: a lethal one is a death without a frag (kill weapon "fall")', a.hp === 0 && !a.alive && a.deaths === 1 && a.frags === 0 && s.of('kill').some((k) => k.weapon === 'fall' && k.victim === 'a'))
}

console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
