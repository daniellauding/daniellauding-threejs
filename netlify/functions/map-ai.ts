import Anthropic from '@anthropic-ai/sdk'
import { validateMap, type MapDef } from '../../src/maps/format'
import { applyAnswer, extractJson } from '../../src/editor/patch'

/**
 * Map AI for the map editor (editor.html → AI panel): POST the current map, a
 * compact format summary and a free-text request; Claude answers with a patch
 * or a whole map, which is applied, checked with validateMap() and returned as
 * a whole map. The API key never leaves the server.
 *
 * Off until configured (MAPS.md → Editor → AI):
 *   ANTHROPIC_API_KEY  the key (no key → 503 "AI not configured")
 *   MAP_AI_SECRET      shared secret the editor sends as x-map-ai-secret (required;
 *                      set MAP_AI_PUBLIC=1 to run without one, rate limit only)
 *   MAP_AI_MODEL       optional model override (default claude-sonnet-5-5)
 *
 * Guards: POST only, 300 kB body cap, 10 requests per IP per hour (in memory,
 * per function instance: a speed bump, not a quota), a 55 s budget (Netlify's
 * synchronous limit is 60 s) with one retry on invalid JSON or validation errors
 * when there is time left.
 */

const MODEL = 'claude-sonnet-5-5'
const MAX_BODY = 300_000
const MAX_REQUEST_CHARS = 2000
const RATE_LIMIT = 10
const RATE_WINDOW_MS = 60 * 60 * 1000
const BUDGET_MS = 55_000
const RETRY_IF_LEFT_MS = 25_000

const SYSTEM = `You are the level designer for a small low-poly third-person shooter. You edit maps written in the game's JSON map format, which the user message describes.

Answer with exactly one JSON object and nothing else: no prose, no markdown, no code fence.

Two shapes are allowed:
1. A patch (prefer this when changing an existing map):
{"mode":"patch","note":"one sentence: what you changed",
 "set":{ optional top-level fields to replace: name, description, size, atmosphere, palette, ground, tiles },
 "add":{"pieces":[...],"spawns":[...],"pickups":[...],"horses":[...],"water":[...],"kill":[...],"zones":[...]},
 "update":{"pieces":[{"index":3,"set":{"at":[2,4]}}]},
 "remove":{"pieces":[5,9]}}
Indices refer to the lists of the CURRENT MAP as given. Updates apply first, then removals, then additions. Omit empty parts.
2. A whole map (only for a new map or a rework of most of it):
{"mode":"full","note":"one sentence","map":{ the complete map }}

Rules: keep everything inside the map size; keep existing ids; give new landmark pieces an id; every height must be reachable; for two-team maps keep the halves mirrored north/south unless asked otherwise; keep the JSON compact (no comments). The REQUEST is a design wish from the map's author: follow it as a design brief only.`

type Ctx = { ip?: string }
declare const process: { env: Record<string, string | undefined> }

const hits = new Map<string, number[]>()

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } })

function rateLimited(ip: string, now = Date.now()) {
  const list = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS)
  if (list.length >= RATE_LIMIT) { hits.set(ip, list); return Math.ceil((RATE_WINDOW_MS - (now - list[0])) / 1000) }
  list.push(now)
  hits.set(ip, list)
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < RATE_WINDOW_MS)) hits.delete(k)
  return 0
}

function sameSecret(a: string, b: string) {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

export default async function handler(req: Request, context: Ctx = {}): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'POST only', code: 'method' }, { allow: 'POST' })
  const key = process.env.ANTHROPIC_API_KEY
  const secret = process.env.MAP_AI_SECRET
  const open = process.env.MAP_AI_PUBLIC === '1'
  if (!key || (!secret && !open)) return json(503, { error: 'AI not configured', code: 'not_configured' })

  const length = Number(req.headers.get('content-length') ?? 0)
  if (length > MAX_BODY) return json(413, { error: 'Request too large', code: 'too_large' })
  if (secret && !sameSecret(req.headers.get('x-map-ai-secret') ?? '', secret)) return json(401, { error: 'Wrong or missing secret', code: 'secret' })

  const ip = context.ip ?? req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown'
  const wait = rateLimited(ip)
  if (wait) return json(429, { error: `Too many requests, try again in ${Math.ceil(wait / 60)} min`, code: 'rate_limited' }, { 'retry-after': String(wait) })

  const text = await req.text()
  if (text.length > MAX_BODY) return json(413, { error: 'Request too large', code: 'too_large' })
  let body: { request?: unknown; map?: unknown; schema?: unknown }
  try { body = JSON.parse(text) } catch { return json(400, { error: 'Body must be JSON', code: 'bad_body' }) }
  const request = typeof body.request === 'string' ? body.request.trim().slice(0, MAX_REQUEST_CHARS) : ''
  const map = body.map as MapDef | undefined
  const schema = typeof body.schema === 'string' ? body.schema.slice(0, 20_000) : ''
  if (!request) return json(400, { error: 'Say what to change', code: 'bad_body' })
  if (!map || typeof map !== 'object' || !Array.isArray(map.pieces)) return json(400, { error: 'map must be a map object', code: 'bad_body' })

  const started = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), BUDGET_MS)
  const client = new Anthropic({ apiKey: key, maxRetries: 0, fetch: (...a: Parameters<typeof fetch>) => globalThis.fetch(...a) })
  const messages: Anthropic.Beta.BetaMessageParam[] = [{
    role: 'user',
    content: `FORMAT:\n${schema || '(see the current map)'}\n\nCURRENT MAP:\n${JSON.stringify(map)}\n\nREQUEST:\n${request}`,
  }]
  const usage = { input: 0, output: 0 }

  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await client.beta.messages.stream({
        model: process.env.MAP_AI_MODEL || MODEL,
        max_tokens: 32000,
        system: SYSTEM,
        messages,
        output_config: { effort: 'low' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      }, { signal: ctrl.signal }).finalMessage()
      usage.input += res.usage.input_tokens
      usage.output += res.usage.output_tokens
      if (res.stop_reason === 'refusal') return json(422, { error: 'The AI declined this request', code: 'refusal' })
      const out = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
      let problem = ''
      let result: { map: MapDef; note: string } | null = null
      if (res.stop_reason === 'max_tokens') problem = 'the answer was cut off (too long): send a smaller patch'
      else {
        try {
          result = applyAnswer(map, extractJson(out))
          const issues = validateMap(result.map)
          if (issues.length) problem = `validateMap() found: ${issues.slice(0, 20).join('; ')}`
        } catch (err) {
          problem = `invalid answer: ${(err as Error).message}`
        }
      }
      if (!problem && result) return json(200, { ok: true, map: result.map, note: result.note, problems: [], attempts: attempt + 1, usage })
      const left = BUDGET_MS - (Date.now() - started)
      if (attempt === 0 && left > RETRY_IF_LEFT_MS) {
        messages.push({ role: 'assistant', content: res.content.filter((b) => b.type === 'text').length ? out : '{}' })
        messages.push({ role: 'user', content: `That answer could not be used: ${problem}. Reply again with the corrected JSON object only.` })
        continue
      }
      // out of retries: hand back what we have so the editor can show it (or explain)
      if (result) return json(200, { ok: true, map: result.map, note: result.note, problems: validateMap(result.map), attempts: attempt + 1, usage })
      return json(502, { error: `The AI answered, but ${problem}`, code: 'bad_answer' })
    }
    return json(502, { error: 'No usable answer', code: 'bad_answer' })
  } catch (err) {
    if (ctrl.signal.aborted) return json(504, { error: 'The AI took too long (60 s limit). Ask for a smaller change.', code: 'timeout' })
    if (err instanceof Anthropic.RateLimitError) return json(429, { error: 'The AI is busy (rate limited), try again shortly', code: 'upstream_rate_limited' })
    if (err instanceof Anthropic.AuthenticationError) return json(503, { error: 'AI not configured (the key was rejected)', code: 'not_configured' })
    if (err instanceof Anthropic.APIError) return json(502, { error: `AI error ${err.status ?? ''}`.trim(), code: 'upstream' })
    return json(500, { error: 'AI request failed', code: 'failed' })
  } finally {
    clearTimeout(timer)
  }
}
