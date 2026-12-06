/**
 * Protocol client: says hello on every (re)connect, keeps a ping going and
 * hands parsed server messages to the game layer.
 */
import { connectTransport, type Transport } from './transport'
import { PROTOCOL_VERSION, PROTOCOL_FEATURES, parseServerMsg, type ClientMsg, type ServerMsg } from './protocol'

export interface NetClientOptions {
  host: string
  room: string
  name: string
  character: string
  spectator: boolean
  onMessage(msg: ServerMsg): void
  onStatus(status: 'connecting' | 'online' | 'reconnecting' | 'offline'): void
}

const PING_MS = 2000

/** A stable id per browser tab (the server uses it as the connection id, `_pk`) */
function connectionId() {
  try {
    const k = 'mp-conn-id'
    const have = sessionStorage.getItem(k)
    if (have) return have
    const id = randomId()
    sessionStorage.setItem(k, id)
    return id
  } catch {
    return randomId()
  }
}

/** crypto.randomUUID needs a secure page (https or localhost); a phone on http://<tailscale-ip> has only getRandomValues */
function randomId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

export class NetClient {
  readonly id = connectionId()
  rtt = 0
  private t: Transport
  private pingTimer: ReturnType<typeof setInterval> | null = null

  constructor(o: NetClientOptions) {
    o.onStatus('connecting')
    this.t = connectTransport({ host: o.host, room: o.room, id: this.id }, {
      open: () => {
        this.send({ t: 'hello', v: PROTOCOL_VERSION, name: o.name, character: o.character, spectator: o.spectator, f: PROTOCOL_FEATURES })
        this.ping()
        this.pingTimer ??= setInterval(() => this.ping(), PING_MS)
        o.onStatus('online')
      },
      message: (raw) => {
        const msg = parseServerMsg(raw)
        if (!msg) return
        if (msg.t === 'pong') { this.rtt = performance.now() - msg.c; return }
        o.onMessage(msg)
      },
      close: (willRetry) => o.onStatus(willRetry ? 'reconnecting' : 'offline'),
    })
  }

  get connected() {
    return this.t.connected
  }

  send(msg: ClientMsg) {
    this.t.send(JSON.stringify(msg))
  }

  close() {
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.t.close()
  }

  private ping() {
    this.send({ t: 'ping', c: performance.now(), rtt: Math.round(this.rtt) })
  }
}
