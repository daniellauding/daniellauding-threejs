import type { Piece, Dir, PickupSpot, Team, XZ } from '../format'

/**
 * Two-team maps are mirrored north ↔ south: write team B's half (north, z < 0)
 * once and get team A's (south) from it. The result is plain map data.
 */

const FLIP: Record<Dir, Dir> = { n: 's', s: 'n', e: 'e', w: 'w' }
const z = (p: XZ): XZ => [p[0], -p[1]]

export function mirrorPiece(p: Piece): Piece {
  const q = { ...p, at: z(p.at) } as Piece & Record<string, unknown>
  // pieces with a front (lamps, vehicles without a dir) turn round; symmetric ones keep rot
  const front = p.type === 'model' ? p.fallback?.type : p.type
  if (p.rot !== undefined || front === 'lamp' || (front === 'vehicle' && !('dir' in p && p.dir))) q.rot = 180 - (p.rot ?? 0)
  if ('dir' in p && p.dir) q.dir = FLIP[p.dir]
  if (p.type === 'shack') {
    if (p.door) q.door = FLIP[p.door]
    if (p.windows) q.windows = p.windows.map((d) => FLIP[d])
  }
  if (p.type === 'jump-pad') q.to = [p.to[0], p.to[1], -p.to[2]]
  if (p.id) q.id = p.id.replace(/-b\b/, '-a')
  if (p.color === 'teamB') q.color = 'teamA'
  return q as Piece
}

export const mirrorPieces = (list: Piece[]) => [...list, ...list.map(mirrorPiece)]
export const mirrorPickups = (list: PickupSpot[]) => [...list, ...list.map((p) => ({ ...p, at: z(p.at) }))]
export const mirrorSpawns = (list: Array<{ team: Team; at: XZ; y?: number; yaw: number }>) =>
  [...list, ...list.map((s) => ({ ...s, team: (s.team === 'b' ? 'a' : s.team) as Team, at: z(s.at), yaw: 180 - s.yaw }))]
