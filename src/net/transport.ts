/**
 * Transport: one WebSocket to the PartyKit room, reconnecting with backoff.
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

/** A dev server on this machine or the local/Tailscale network: plain ws/http */
export function isLocalHost(host: string) {
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|192\.168\.|10\.|100\.)/.test(host)
}

/** PartyKit room URL: ws(s)://<host>/parties/main/<room>?_pk=<id> */
export function partyUrl(host: string, room: string, id: string) {
  const proto = isLocalHost(host) ? 'ws' : 'wss'
  return `${proto}://${host}/parties/main/${encodeURIComponent(room)}?_pk=${encodeURIComponent(id)}`
}

export function connectTransport(url: string, on: TransportEvents, opts: { maxRetries?: number } = {}): Transport {
  const maxRetries = opts.maxRetries ?? 8
  let ws: WebSocket | null = null
  let retries = 0
  let closedByUs = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const open = () => {
    ws = new WebSocket(url)
    // a server that never answers: give up on this attempt after 5 s
    const connectTimeout = setTimeout(() => { if (ws && ws.readyState === WebSocket.CONNECTING) ws.close() }, 5000)
    ws.onopen = () => {
      clearTimeout(connectTimeout)
      retries = 0
      on.open()
    }
    ws.onmessage = (e) => { if (typeof e.data === 'string') on.message(e.data) }
    ws.onclose = () => {
      clearTimeout(connectTimeout)
      if (closedByUs) return
      const willRetry = retries < maxRetries
      on.close(willRetry)
      if (!willRetry) return
      const delay = Math.min(10000, 500 * 1.6 ** retries++) * (0.8 + Math.random() * 0.4)
      timer = setTimeout(open, delay)
    }
  }
  open()

  return {
    send(data) {
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(data)
    },
    close() {
      closedByUs = true
      if (timer) clearTimeout(timer)
      ws?.close()
    },
    get connected() {
      return !!ws && ws.readyState === WebSocket.OPEN
    },
  }
}
