import type * as THREE from 'three'
import type { DeskCorner } from './world'

/** Axis-aligned play area on the floor (world xz) + ceiling for throws */
export interface Bounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  ceiling: number
}

export const GRAVITY = 17
export const BODY_RADIUS = 0.22
/** How high a step he can take without jumping */
export const STEP_UP = 0.3

/**
 * Move a standing/airborne body on the floor + desk height field.
 * Axis-separated so he slides along the desk/wall instead of sticking.
 * Returns the ground height under the final position.
 */
export function moveBody(
  pos: THREE.Vector3,
  dx: number,
  dz: number,
  desk: DeskCorner | null,
  bounds: Bounds,
): number {
  const h = (x: number, z: number) => (desk ? desk.heightUnder(x, z, BODY_RADIUS) : 0)
  const feet = pos.y
  if (dx && h(pos.x + dx, pos.z) <= feet + STEP_UP) pos.x += dx
  if (dz && h(pos.x, pos.z + dz) <= feet + STEP_UP) pos.z += dz
  pos.x = Math.min(bounds.maxX - BODY_RADIUS, Math.max(bounds.minX + BODY_RADIUS, pos.x))
  pos.z = Math.min(bounds.maxZ - BODY_RADIUS, Math.max(bounds.minZ + BODY_RADIUS, pos.z))
  return supportAt(pos.x, pos.z, desk)
}

/** What the feet stand on: highest point under a small foot circle (so he can stand at an edge) */
export function supportAt(x: number, z: number, desk: DeskCorner | null) {
  return desk ? desk.heightUnder(x, z, FOOT_RADIUS) : 0
}
export const FOOT_RADIUS = 0.1
