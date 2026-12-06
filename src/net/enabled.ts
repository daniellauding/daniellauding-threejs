/**
 * Is multiplayer on, and which PartyKit host? Off unless the build sets
 * VITE_PARTY_HOST or the URL asks for it, so the page is unchanged by default.
 *   ?mp=1              on, against VITE_PARTY_HOST or the local dev server
 *   ?mp=0              off, even when the build has a host
 *   ?party=localhost:1999   another server (local or *.partykit.dev only)
 */
const LOCAL_DEV = 'localhost:1999'
const ALLOWED_OVERRIDE = /^(localhost|127\.0\.0\.1)(:\d{2,5})?$|^[a-z0-9-]+\.[a-z0-9-]+\.partykit\.dev$/i

export function multiplayerHost(): string | null {
  const q = new URLSearchParams(location.search)
  if (q.get('mp') === '0') return null
  const override = q.get('party')
  if (override && ALLOWED_OVERRIDE.test(override)) return override
  const env = (import.meta.env.VITE_PARTY_HOST as string | undefined)?.trim()
  if (env) return env
  return q.get('mp') === '1' ? LOCAL_DEV : null
}
