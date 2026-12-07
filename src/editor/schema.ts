import { MAP_FORMAT, MAP_VERSION, MAP_MAX_SIZE, mapMaxWidth, type MapDef } from '../maps/format'
import { PALETTE } from '../maps/palette'
import { CATALOGUE, SURFACE_LIST, SKY_LIST } from './catalogue'

/**
 * A compact description of the map format for an AI, made from the format's
 * constants and the editor's catalogue (so it follows the kit), plus the
 * design rules from MAPS.md. Sent with the AI panel's requests and used by
 * "Copy AI prompt".
 */

export function schemaSummary(): string {
  const pieces = CATALOGUE.filter((e) => e.piece).map((e) => `  ${JSON.stringify({ ...e.piece, at: [0, 0] })}`)
  return [
    `MAP FORMAT "${MAP_FORMAT}" v${MAP_VERSION} (JSON). Metres. Seen from above, north up: x grows east, z grows south, y is up. [0,0] is the map's middle.`,
    `Angles are degrees clockwise from north (0 faces north, 90 east). dir 'n'|'e'|'s'|'w' = rot 0/90/180/270.`,
    `Top level: format, version, id (a-z 0-9 -), name, description?, size [w,d] (d <= ${MAP_MAX_SIZE[1]}; w <= ${mapMaxWidth(MAP_MAX_SIZE[1])} at that depth, up to ${mapMaxWidth(24)} at d 24; 40x40 is a good default), atmosphere {sky, fog?, sun?}, palette? {key:'#rrggbb'},`,
    `  ground {surface, outside: surface|'hills'|'none'}, tiles? {cell (default 2), legend {char: surface}, rows [strings north->south, chars west->east, '.' = ground]},`,
    `  pieces [], spawns [{team 'a'|'b'|'ffa', at [x,z], y?, yaw}], pickups? [{kind 'weapon'|'ammo'|'health', weapon? 'mg'|'rl'|'gr'|'sn', at, y?, amount?, respawn?}],`,
    `  horses? [{at, yaw?}], water? [{rect [x0,z0,x1,z1], top, bottom?}], kill? [{rect, y0, y1}], zones? [{name, rect}].`,
    `Surfaces: ${SURFACE_LIST.join(' ')}. Skies: ${SKY_LIST.join(' ')}. Colours: a palette key (${Object.keys(PALETTE).join(' ')}) or '#rrggbb'.`,
    `Every piece: type, at [x,z] (middle of its footprint), optional y (base height), rot or dir, color, id. Collision comes with the piece. Piece types with typical params:`,
    ...pieces,
    `Notes: block size [w,h,d] is the escape hatch for any box. wall runs along local x (len, height 3, thick 0.3, variant plain|window|door|half). ramp/stairs size [width, run], height, dir = up toward; keep ramps <= 30 deg (height/run <= 0.58).`,
    `platform size [w,d], height, under solid|legs|open. jump-pad to [x,y,z] is the landing spot in map metres. trap kind spikes|fire. ladder height, dir = the face it climbs. tunnel/bridge run along local x.`,
    `Gameplay: you step up 0.4 m, jump ~1.5 m. Every height must be reachable (ramp, stairs, ladder, jump pad). Leave 2.5 m headroom, 3 m lanes. Break spawn-to-spawn sightlines every ~12 m.`,
    `Two-team maps: team B north (z < 0), team A south, mirrored north<->south; shared things on z = 0. Strongest weapon in the most exposed spot; put y on pickups standing on raised floors.`,
  ].join('\n')
}

export const AI_SYSTEM_HINT = `You edit maps for a small low-poly third-person shooter. Answer with JSON only.`

/** The text "Copy AI prompt" puts on the clipboard: instructions, the format and the current map */
export function aiPrompt(def: MapDef, request = ''): string {
  return [
    `I am editing a map for my three.js game (gubbe). Please ${request ? `do this: ${request}` : 'extend or improve it (tell me what you would change first if unsure)'}.`,
    `Reply with the complete updated map as one JSON object in a \`\`\`json block, same format, valid for validateMap(). Keep ids that exist; give new important pieces an id.`,
    '',
    schemaSummary(),
    '',
    'Current map:',
    '```json',
    JSON.stringify(def, null, 1),
    '```',
  ].join('\n')
}
