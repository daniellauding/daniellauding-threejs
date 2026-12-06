/**
 * Is multiplayer on, and which arena host? Off unless the build sets
 * VITE_PARTY_HOST or the URL asks for it, so the page is unchanged by default.
 *   ?mp=1                   on, against VITE_PARTY_HOST, else a dev server on
 *                           this page's machine at port 8787 (npx wrangler dev)
 *   ?mp=0                   off, even when the build has a host
 *   ?party=localhost:8787   another server: local network or *.workers.dev only
 */
const ALLOWED_OVERRIDE = /^((localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|100\.\d+\.\d+\.\d+)(:\d{2,5})?|[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev)$/i

const DEV_PORT = 8787

export function multiplayerHost(): string | null {
  const q = new URLSearchParams(location.search)
  if (q.get('mp') === '0') return null
  const override = q.get('party')
  if (override && ALLOWED_OVERRIDE.test(override)) return override
  const env = (import.meta.env.VITE_PARTY_HOST as string | undefined)?.trim()
  if (env) return env
  return q.get('mp') === '1' ? `${location.hostname}:${DEV_PORT}` : null
}
