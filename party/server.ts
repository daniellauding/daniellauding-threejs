/**
 * PartyServer adapter for the arena (rules live in party/arena.ts): a Cloudflare
 * Worker with one SQLite-backed Durable Object per room. One public room, "arena":
 *   wss://<host>/parties/main/arena   (binding "Main" → party "main", as on PartyKit)
 *
 *   npx wrangler dev --ip 0.0.0.0 --port 8787   → localhost:8787 (state in .wrangler/)
 *   npx wrangler deploy                          → daniellauding-arena.<subdomain>.workers.dev
 */
import { routePartykitRequest, Server, type Connection } from 'partyserver'
import { Arena, configFromEnv } from './arena.ts'
import { SNAPSHOT_HZ, type ServerMsg, type TopEntry } from '../src/net/protocol.ts'

interface Env {
  Main: DurableObjectNamespace<ArenaServer>
  /** Map rotation (optional, NET.md): "arena1,outpost"; unset = the playground, as before */
  MAP_ROTATION?: string
  /** Round length in seconds (default 600) */
  MAP_ROUND_S?: string
  /** End a round at this many frags (player, or team on team maps; default off) */
  MAP_ROUND_FRAGS?: string
  /** End-of-round scoreboard in seconds (default 10) */
  MAP_END_S?: string
  /** `/admin <secret>` (a wrangler secret; unset: only the room's host has admin powers) */
  ARENA_ADMIN_SECRET?: string
}

const TOP_KEY = 'top'
const ROOM = 'arena'

/**
 * Pages that may open the arena: the live site (and its deploy previews), local dev,
 * the Mac over Tailscale, and a phone on the home network (192.168.*, 10.*) as in NET.md.
 */
const ALLOWED_ORIGIN = /^(https:\/\/([a-z0-9-]+--)?daniellauding-threejs\.netlify\.app|https?:\/\/(localhost|127\.0\.0\.1|100\.99\.52\.126|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(:\d{1,5})?)$/

export class ArenaServer extends Server<Env> {
  // not hibernating: the room keeps a game clock (setInterval) while anyone is connected
  static options = { hibernate: false }
  private arena = new Arena({
    send: (id, msg) => this.getConnection(id)?.send(JSON.stringify(msg)),
    broadcast: (msg: ServerMsg, except?: string[]) => this.broadcast(JSON.stringify(msg), except),
    close: (id) => { try { this.getConnection(id)?.close() } catch { /* already gone */ } },
    loadTop: async () => (await this.ctx.storage.get<TopEntry[]>(TOP_KEY)) ?? [],
    saveTop: (top) => this.ctx.storage.put(TOP_KEY, top),
  }, configFromEnv(this.env as unknown as Record<string, unknown>))
  private timer: ReturnType<typeof setInterval> | null = null

  async onStart() {
    await this.arena.init()
  }

  onConnect(conn: Connection) {
    this.arena.connect(conn.id, Date.now())
    if (!this.timer) this.timer = setInterval(() => this.tick(), 1000 / SNAPSHOT_HZ)
  }

  onMessage(sender: Connection, message: string | ArrayBuffer | ArrayBufferView) {
    if (typeof message !== 'string') return
    this.arena.message(sender.id, message, Date.now())
  }

  onClose(conn: Connection) {
    this.arena.close(conn.id, 'left')
    this.stopIfEmpty()
  }

  onError(conn: Connection) {
    this.arena.close(conn.id, 'left')
    this.stopIfEmpty()
  }

  /** GET https://<host>/parties/main/arena → who's on and the top list (lobby counter, a future site widget) */
  async onRequest() {
    const players = [...this.arena.players.values()].filter((p) => p.joined).map((p) => ({ name: p.info.name, frags: p.info.frags }))
    const left = this.arena.roundLeft(Date.now())
    return Response.json({ online: players.length, players, top: this.arena.top, map: this.arena.map, mode: this.arena.mode, rotation: left !== undefined, ...(left !== undefined ? { left } : {}) })
  }

  private tick() {
    this.arena.tick(Date.now())
    this.stopIfEmpty()
  }

  private stopIfEmpty() {
    if (this.arena.players.size === 0 && this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}

function allowedOrigin(req: Request) {
  const origin = req.headers.get('origin')
  return origin && ALLOWED_ORIGIN.test(origin) ? origin : null
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = allowedOrigin(request)
    const res = await routePartykitRequest(request, env, {
      // the GET is public data; only the listed pages get to read it from a browser
      cors: origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, OPTIONS', Vary: 'Origin' } : false,
      // one room only, so nobody can spin up rooms (Durable Objects) by name
      onBeforeRequest: (_req, lobby) => (lobby.name === ROOM ? undefined : new Response('Not found', { status: 404 })),
      onBeforeConnect: (req, lobby) => {
        if (lobby.name !== ROOM) return new Response('Not found', { status: 404 })
        // browsers always send Origin on a WebSocket; refuse pages that are not ours
        if (req.headers.has('origin') && !allowedOrigin(req)) return new Response('Forbidden', { status: 403 })
      },
    })
    return res ?? new Response('Not found', { status: 404 })
  },
} satisfies ExportedHandler<Env>
