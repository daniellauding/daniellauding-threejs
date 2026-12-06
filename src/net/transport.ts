import PartySocket from 'partysocket'

/**
 * Transport: one WebSocket (partysocket) to the arena room, reconnecting with backoff.
 * Knows nothing about the game; swap this file to move to another host
 * (a dedicated server, Steam relay, WebRTC) without touching the protocol.
 */

export interface Transport {
  send(data: string): void
  close(): void
  readonly connected: boolean
}

export interface TransportEvents {
  open(): void
  message(data: string): void
  /** willRetry: false once we have given up */
  close(willRetry: boolean): void
}

export interface TransportTarget {
  host: string
  room: string
  /** connection id (the server's `_pk`): stable per tab, so a reconnect is the same player */
  id: string
}

/** A dev server on this machine or the local/Tailscale network: plain ws/http */
export function isLocalHost(host: string) {
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|192\.168\.|10\.|100\.)/.test(host)
}

/** ws(s)://<host>/parties/main/<room>?_pk=<id>, reconnecting like the old hand-rolled socket */
export function connectTransport(target: TransportTarget, on: TransportEvents, opts: { maxRetries?: number } = {}): Transport {
  const maxRetries = opts.maxRetries ?? 8
  let retries = 0
  let closedByUs = false
  const socket = new PartySocket({
    host: target.host,
    room: target.room,
    id: target.id,
    protocol: isLocalHost(target.host) ? 'ws' : 'wss',
    // a server that never answers: give up on this attempt after 5 s
    connectionTimeout: 5000,
    minReconnectionDelay: 400 + Math.random() * 200,
    reconnectionDelayGrowFactor: 1.6,
    maxReconnectionDelay: 10000,
    // never replay what was sent while offline (a burst of stale snapshots would trip the rate limit)
    maxEnqueuedMessages: 0,
  })
  socket.addEventListener('open', () => {
    retries = 0
    on.open()
  })
  socket.addEventListener('message', (e) => { if (typeof e.data === 'string') on.message(e.data) })
  socket.addEventListener('close', () => {
    if (closedByUs) return
    const willRetry = retries++ < maxRetries
    if (!willRetry) { closedByUs = true; socket.close() }
    on.close(willRetry)
  })

  return {
    send(data) {
      if (socket.readyState === WebSocket.OPEN) socket.send(data)
    },
    close() {
      closedByUs = true
      socket.close()
    },
    get connected() {
      return socket.readyState === WebSocket.OPEN
    },
  }
}
