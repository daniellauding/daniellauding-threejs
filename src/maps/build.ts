import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { type MapDef, type PickupSpot, type Team, type Rect, validateMap } from './format'
import { Kit, buildPiece, reseed, rnd, type PadVol, type TrapVol, type LadderVol } from './kit'
import { SURFACES, materials, mapPalette, waterMaterial, type MatKey } from './palette'
import { buildUnderground, cutHoles, shadeUnderground } from './underground'
import { below, type Below } from './shared.ts'
import { buildModelMeshes } from './assets/models'

/**
 * MapDef → a group of merged meshes (one per material) and plain lists the
 * runtime steps through: collision boxes, volumes, spawns, pickups.
 */

export interface BuiltMap {
  def: MapDef
  group: THREE.Group
  colliders: THREE.Box3[]
  /** Meshes shots can hit */
  hitMeshes: THREE.Object3D[]
  pads: PadVol[]
  traps: TrapVol[]
  ladders: LadderVol[]
  water: Array<{ box: THREE.Box3; top: number }>
  waterMat: THREE.ShaderMaterial | null
  kill: THREE.Box3[]
  spawns: Array<{ p: THREE.Vector3; yaw: number; team: Team }>
  pickups: Array<PickupSpot & { pos: THREE.Vector3 }>
  horses: Array<{ p: THREE.Vector3; yaw: number }>
  zones: Array<{ name: string; box: THREE.Box3 }>
  /** Where players are kept (world xz) */
  bounds: THREE.Box3
  /** v2: the level below ground (null: the floor is y = 0 everywhere) */
  below: Below | null
  centre: THREE.Vector3
  stats: { triangles: number; meshes: number; colliders: number }
  dispose(): void
}

const deg = (d: number) => (d * Math.PI) / 180

export function buildMap(def: MapDef, anchor: THREE.Vector3): BuiltMap {
  const problems = validateMap(def)
  if (problems.length) console.warn(`Map ${def.id}:`, problems)
  reseed(def.id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7))
  const toWorld = new THREE.Matrix4().makeTranslation(anchor.x, anchor.y, anchor.z)
  const w = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).add(anchor)
  const rectBox = (r: Rect, y0: number, y1: number) => new THREE.Box3(
    w(Math.min(r[0], r[2]), y0, Math.min(r[1], r[3])), w(Math.max(r[0], r[2]), y1, Math.max(r[1], r[3])))
  const pal = mapPalette(def)
  const kit = new Kit(toWorld, pal)
  const [W, D] = def.size
  // v2 underground: the ground (and tiles, and the terrain under the map) get holes over open rooms
  const ug = below(def)
  const holed: Array<[THREE.BufferGeometry, boolean]> = []

  // --- ground: the floor of the playable square, 2 m cells (a faint checker from the jitter)
  const g = SURFACES[def.ground.surface]
  kit.begin(0, 0, 0, 0)
  const groundGeo = kit.add(g.mat, new THREE.PlaneGeometry(W, D, Math.max(1, Math.round(W / 2)), Math.max(1, Math.round(D / 2))).rotateX(-Math.PI / 2), kit.color(undefined, g.color), undefined, { floor: true, jitter: 0.035 })
  holed.push([groundGeo, false])

  // --- outside: hills or a flat surface to the horizon (players never get there)
  const outside = def.ground.outside ?? 'hills'
  if (outside !== 'none') {
    const size = 260
    const plane = new THREE.PlaneGeometry(size, size, 52, 52).rotateX(-Math.PI / 2)
    const pos = plane.getAttribute('position') as THREE.BufferAttribute
    const hills = outside === 'hills'
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i)
      const out = Math.max(Math.abs(x) - W / 2, Math.abs(z) - D / 2)
      let y = -0.06
      if (hills && out > 1) {
        const n = Math.sin(x * 0.11) * Math.cos(z * 0.13) + 0.5 * Math.sin(x * 0.31 + z * 0.17) + 0.3 * Math.cos(z * 0.41 - x * 0.07)
        y = THREE.MathUtils.smoothstep(out, 2, 34) * (4 + 5 * n)
      }
      pos.setY(i, y)
    }
    const os = hills ? SURFACES.grass : SURFACES[outside as keyof typeof SURFACES]
    holed.push([kit.add(os.mat, plane, kit.color(undefined, os.color).multiplyScalar(0.9), undefined, { floor: true, jitter: 0.06 }), true])
  }

  // --- tiles drawn as text
  if (def.tiles) {
    const cell = def.tiles.cell ?? 2
    const rows = def.tiles.rows
    const cols = rows[0]?.length ?? 0
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const s = def.tiles!.legend[row[i]]
        if (!s) continue
        const x = (i - cols / 2 + 0.5) * cell
        const z = (j - rows.length / 2 + 0.5) * cell
        const sf = SURFACES[s]
        kit.begin(x, 0, z, 0)
        holed.push([kit.add(sf.mat, new THREE.PlaneGeometry(cell, cell).rotateX(-Math.PI / 2), kit.color(undefined, sf.color).multiplyScalar(0.95 + rnd() * 0.1), new THREE.Matrix4().makeTranslation(0, 0.012, 0), { floor: true, jitter: 0.02 }), false])
      }
    })
  }

  // --- pieces
  for (const p of def.pieces) buildPiece(kit, p, w)

  // --- v2: below ground (rooms, walls, ceilings, lamps), holes in the ground, darker down there
  const under = ug ? buildUnderground(kit, def) : null
  if (under) {
    for (const [geo, all] of holed) cutHoles(geo, anchor, under.below, all)
    shadeUnderground(kit.geos.values(), anchor.y, def.underground?.shade ?? 0.55)
  }

  // --- meshes: one per material (floors on their own: they only receive shadows)
  const mats = materials()
  const group = new THREE.Group()
  group.name = `map-${def.id}`
  const hitMeshes: THREE.Object3D[] = []
  let triangles = 0
  for (const [key, list] of kit.geos) {
    if (!list.length) continue
    const [mk, floor] = key.split(':') as [MatKey, string | undefined]
    const geo = mergeGeometries(list, false)
    for (const l of list) l.dispose()
    if (!geo) continue
    geo.computeBoundingSphere()
    const mesh = new THREE.Mesh(geo, mats[mk])
    mesh.name = `map-${key}`
    mesh.receiveShadow = true
    mesh.castShadow = !floor && mk !== 'fire'
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    triangles += geo.getAttribute('position').count / 3
    if (mk !== 'leaf' && mk !== 'fire' && mk !== 'glow') hitMeshes.push(mesh)
  }
  // bought-in models (src/maps/assets): one InstancedMesh per model and colour set
  triangles += buildModelMeshes(kit.models, pal, group, hitMeshes)
  // fire traps: their flames go out and come back, so each is its own mesh
  for (const t of kit.traps) {
    if (!t.flames.length) continue
    const geo = mergeGeometries(t.flames, false)
    for (const l of t.flames) l.dispose()
    if (!geo) continue
    t.mesh = new THREE.Mesh(geo, mats.fire)
    t.mesh.name = 'map-flames'
    group.add(t.mesh)
    triangles += geo.getAttribute('position').count / 3
  }

  for (const light of under?.lights ?? []) group.add(light)

  // --- water
  let waterMat: THREE.ShaderMaterial | null = null
  const water = (def.water ?? []).map((v) => {
    const box = rectBox(v.rect, v.bottom ?? -2, v.top)
    const size = box.getSize(new THREE.Vector3())
    const c = box.getCenter(new THREE.Vector3())
    waterMat ??= waterMaterial(pal.water)
    const geo = new THREE.PlaneGeometry(size.x, size.z, Math.max(1, Math.ceil(size.x)), Math.max(1, Math.ceil(size.z))).rotateX(-Math.PI / 2)
    const mesh = new THREE.Mesh(geo, waterMat)
    mesh.position.set(c.x, v.top, c.z)
    mesh.name = 'map-water'
    mesh.renderOrder = 2
    group.add(mesh)
    triangles += geo.getAttribute('position').count / 3
    return { box, top: v.top }
  })

  const kill = (def.kill ?? []).map((k) => rectBox(k.rect, k.y0, k.y1))
  const spawns = def.spawns.map((s) => ({ p: w(s.at[0], s.y ?? 0, s.at[1]), yaw: deg(s.yaw), team: s.team }))
  const pickups = (def.pickups ?? []).map((p) => ({ ...p, pos: w(p.at[0], p.y ?? 0, p.at[1]) }))
  const horses = (def.horses ?? []).map((h) => ({ p: w(h.at[0], 0, h.at[1]), yaw: deg(h.yaw ?? 0) }))
  const zones = (def.zones ?? []).map((z) => ({ name: z.name, box: rectBox(z.rect, -5, 50) }))
  const bounds = new THREE.Box3(w(-W / 2, -50, -D / 2), w(W / 2, 200, D / 2))

  return {
    def, group, colliders: kit.colliders, hitMeshes, pads: kit.pads, traps: kit.traps, ladders: kit.ladders,
    water, waterMat, kill, spawns, pickups, horses, zones, bounds, below: under?.below ?? null, centre: anchor.clone(),
    stats: { triangles: Math.round(triangles), meshes: group.children.length, colliders: kit.colliders.length },
    dispose() {
      group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose() })
      waterMat?.dispose()
    },
  }
}
