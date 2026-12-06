/**
 * PartyKit adapter for the arena (rules live in party/arena.ts).
 * One public room, "arena": wss://<host>/parties/main/arena
 *
 *   npx partykit dev      → localhost:1999
 *   npx partykit deploy   → daniellauding-arena.<user>.partykit.dev
 */
import type { Connection, Room, ServerOptions } from './party-types.ts'
import { Arena } from './arena.ts'
import { SNAPSHOT_HZ, type ServerMsg, type TopEntry } from '../src/net/protocol.ts'

const TOP_KEY = 'top'

export default class ArenaServer {
  // not hibernating: the room keeps a game clock (setInterval) while anyone is connected
  readonly options: ServerOptions = { hibernate: false }
  readonly room: Room
  private arena: Arena
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(room: Room) {
    this.room = room
    this.arena = new Arena({
      send: (id, msg) => this.room.getConnection(id)?.send(JSON.stringify(msg)),
      broadcast: (msg: ServerMsg, except?: string[]) => this.room.broadcast(JSON.stringify(msg), except),
      close: (id) => { try { this.room.getConnection(id)?.close() } catch { /* already gone */ } },
      loadTop: async () => (await this.room.storage.get<TopEntry[]>(TOP_KEY)) ?? [],
      saveTop: (top) => this.room.storage.put(TOP_KEY, top),
    })
  }

  async onStart() {
    await this.arena.init()
  }

  onConnect(conn: Connection) {
    this.arena.connect(conn.id, Date.now())
    if (!this.timer) this.timer = setInterval(() => this.tick(), 1000 / SNAPSHOT_HZ)
  }

  onMessage(message: string | ArrayBuffer, sender: Connection) {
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

  /** GET https://<host>/parties/main/arena → who's on and the top list (for a future site widget) */
  async onRequest() {
    const players = [...this.arena.players.values()].filter((p) => p.joined).map((p) => ({ name: p.info.name, frags: p.info.frags }))
    return new Response(JSON.stringify({ online: players.length, players, top: this.arena.top }), {
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    })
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
