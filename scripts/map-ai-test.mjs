// Tests for netlify/functions/map-ai.ts without a key and without calling the real API:
// the function is bundled with esbuild (as Netlify does) and the Anthropic API is a mocked fetch.
//
//   node scripts/map-ai-test.mjs
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'map-ai-'))
const out = path.join(tmp, 'map-ai.mjs')
execFileSync(path.resolve('node_modules/.bin/esbuild'), ['netlify/functions/map-ai.ts', '--bundle', '--platform=node', '--format=esm', `--outfile=${out}`, '--log-level=warning'], { stdio: 'inherit' })
const { default: handler } = await import(pathToFileURL(out).href)

let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

const map = {
  format: 'gubbe-map', version: 1, id: 'duel', name: 'Duel', size: [20, 20],
  atmosphere: { sky: 'overcast' }, ground: { surface: 'concrete', outside: 'hills' },
  pieces: [{ type: 'crate', at: [-6, -6] }],
  spawns: [{ team: 'a', at: [0, 8], yaw: 0 }, { team: 'b', at: [0, -8], yaw: 180 }],
}
let ipN = 0
const post = (body, headers = {}, ip) => handler(new Request('http://x/.netlify/functions/map-ai', {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
}), { ip: ip ?? `10.0.0.${++ipN}` })
const read = async (res) => ({ status: res.status, body: await res.json() })

// --- the mocked Anthropic API: answers with a scripted text as an SSE stream
const calls = []
let script = []
const sse = (text, stop = 'end_turn') => {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
  return [
    ev('message_start', { message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } }),
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }),
    ev('content_block_stop', { index: 0 }),
    ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 40 } }),
    ev('message_stop', {}),
  ].join('')
}
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), headers: Object.fromEntries(new Headers(init?.headers).entries()), body: JSON.parse(init.body) })
  const next = script.shift() ?? { text: '{}' }
  if (next.status) return new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }), { status: next.status, headers: { 'content-type': 'application/json' } })
  return new Response(sse(next.text, next.stop), { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

const env = process.env
delete env.ANTHROPIC_API_KEY; delete env.MAP_AI_SECRET; delete env.MAP_AI_PUBLIC

// --- guards
check('GET is refused (405)', (await handler(new Request('http://x/', { method: 'GET' }), {})).status === 405)
let r = await read(await post({ request: 'x', map }))
check('no key → 503 "AI not configured"', r.status === 503 && r.body.code === 'not_configured', r)
env.ANTHROPIC_API_KEY = 'sk-test-not-real'
r = await read(await post({ request: 'x', map }))
check('a key but no secret (and not public) → still 503', r.status === 503, r)
env.MAP_AI_SECRET = 's3cret'
r = await read(await post({ request: 'x', map }, { 'x-map-ai-secret': 'wrong' }))
check('wrong secret → 401', r.status === 401 && r.body.code === 'secret', r)
r = await read(await post({ request: 'x', map }))
check('missing secret → 401', r.status === 401)
r = await read(await post('x'.repeat(310_000), { 'x-map-ai-secret': 's3cret' }))
check('body over 300 kB → 413', r.status === 413, r)
r = await read(await post('{nope', { 'x-map-ai-secret': 's3cret' }))
check('body not JSON → 400', r.status === 400, r)
r = await read(await post({ request: '', map }, { 'x-map-ai-secret': 's3cret' }))
check('empty request → 400', r.status === 400, r)
check('no API call for refused requests', calls.length === 0, calls.length)

// --- a patch answer: applied, validated, a whole map back
script = [{ text: JSON.stringify({ mode: 'patch', note: 'cover in mid', add: { pieces: [{ type: 'crate', at: [0, 0], id: 'mid-crate' }] }, update: { pieces: [{ index: 0, set: { rot: 45 } }] } }) }]
r = await read(await post({ request: 'add cover in mid', map, schema: 'FORMAT…' }, { 'x-map-ai-secret': 's3cret' }))
const call = calls.at(-1)
check('patch answer → 200 with the whole map', r.status === 200 && r.body.map.pieces.length === 2 && r.body.map.pieces[1].id === 'mid-crate' && r.body.map.pieces[0].rot === 45, r.body.map?.pieces)
check('note and attempts reported', r.body.note === 'cover in mid' && r.body.attempts === 1)
check('calls the Messages API with the key server-side only', call.url.includes('/v1/messages') && (call.headers['x-api-key'] ?? call.headers.authorization ?? '').includes('sk-test-not-real') && /server-side-fallback/.test(call.headers['anthropic-beta'] ?? '') && !JSON.stringify(r.body).includes('sk-test'), { url: call.url, headers: Object.keys(call.headers), beta: call.headers['anthropic-beta'] })
check('model claude-sonnet-5-5, streaming, JSON-only system prompt', call.body.model === 'claude-sonnet-5-5' && call.body.stream === true && /exactly one JSON object/.test(call.body.system), { model: call.body.model, max_tokens: call.body.max_tokens })
check('the map and the request go in the user message', call.body.messages[0].content.includes('"id":"duel"') && call.body.messages[0].content.includes('add cover in mid'))

// --- invalid JSON first, then a fixed answer: one retry with the reason
script = [{ text: 'Sure! Here is the map: {not json' }, { text: '```json\n' + JSON.stringify({ mode: 'full', note: 'new', map: { ...map, name: 'Duel 2' } }) + '\n```' }]
const before = calls.length
r = await read(await post({ request: 'rename it', map }, { 'x-map-ai-secret': 's3cret' }))
check('invalid JSON → one retry → 200', r.status === 200 && r.body.attempts === 2 && r.body.map.name === 'Duel 2' && calls.length === before + 2, r.body)
check('the retry tells the model what was wrong', /could not be used/.test(calls.at(-1).body.messages.at(-1).content))

// --- a map that fails validateMap twice: returned with its problems (the editor shows them)
const bad = { mode: 'patch', add: { pieces: [{ type: 'crate', at: [40, 40] }] } }
script = [{ text: JSON.stringify(bad) }, { text: JSON.stringify(bad) }]
r = await read(await post({ request: 'crate far away', map }, { 'x-map-ai-secret': 's3cret' }))
check('still invalid after the retry → 200 with problems listed', r.status === 200 && r.body.problems.length > 0, r.body.problems)

// --- upstream errors
script = [{ status: 429 }]
r = await read(await post({ request: 'x', map }, { 'x-map-ai-secret': 's3cret' }))
check('upstream 429 → 429 to the editor', r.status === 429, r)
script = [{ text: 'cut', stop: 'max_tokens' }, { text: 'still cut', stop: 'max_tokens' }]
r = await read(await post({ request: 'x', map }, { 'x-map-ai-secret': 's3cret' }))
check('cut-off answers → 502 with a reason', r.status === 502 && /cut off/.test(r.body.error), r)

// --- rate limit: 10 per IP per hour
script = Array.from({ length: 12 }, () => ({ text: JSON.stringify({ mode: 'patch' }) }))
const statuses = []
for (let i = 0; i < 11; i++) statuses.push((await post({ request: 'x', map }, { 'x-map-ai-secret': 's3cret' }, '192.0.2.7')).status)
check('11th request from one IP within the hour → 429', statuses.slice(0, 10).every((s) => s === 200) && statuses[10] === 429, statuses)

// --- public mode: no secret needed when MAP_AI_PUBLIC=1
delete env.MAP_AI_SECRET; env.MAP_AI_PUBLIC = '1'
script = [{ text: JSON.stringify({ mode: 'patch' }) }]
r = await read(await post({ request: 'x', map }))
check('MAP_AI_PUBLIC=1 runs without a secret (rate limit only)', r.status === 200, r.status)

fs.rmSync(tmp, { recursive: true, force: true })
console.log(fails ? `\n${fails} check(s) failed` : '\nall map-ai checks passed')
process.exit(fails ? 1 : 0)
