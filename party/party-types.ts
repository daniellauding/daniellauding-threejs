/**
 * The few PartyKit server types party/server.ts uses (a subset of `partykit/server`),
 * so the repo needs no partykit package to type-check: `npx partykit dev|deploy`
 * brings its own. Keep in step with https://docs.partykit.io/reference/partyserver-api/
 */
export interface Connection {
  id: string
  send(message: string): void
  close(code?: number, reason?: string): void
}

export interface Storage {
  get<T = unknown>(key: string): Promise<T | undefined>
  put<T>(key: string, value: T): Promise<void>
}

export interface Room {
  id: string
  storage: Storage
  broadcast(msg: string, without?: string[]): void
  getConnection(id: string): Connection | undefined
}

export interface ServerOptions {
  hibernate?: boolean
}
