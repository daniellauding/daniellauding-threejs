import * as THREE from 'three'

/**
 * Playable characters. Add one by adding an entry:
 *  - a colour variant of the base model: `tint` (hoodie and trousers recoloured in the shader)
 *  - a new model: `model` (a GLB rigged like the base, e.g. a Meshy export; the base
 *    model's animation clips are reused, so bone names must match)
 */
export interface CharacterDef {
  id: string
  label: string
  /** swatch colour in the lobby */
  swatch: string
  tint?: { hoodie: number; trousers: number }
  model?: string
}

export const CHARACTERS: CharacterDef[] = [
  { id: 'daniel', label: 'Daniel', swatch: '#c9c9cc' },
  { id: 'daniel-red', label: 'Red', swatch: '#d2463c', tint: { hoodie: 0xd2463c, trousers: 0x26262b } },
  { id: 'daniel-green', label: 'Olive', swatch: '#6f8a3a', tint: { hoodie: 0x6f8a3a, trousers: 0x5a4a32 } },
  { id: 'daniel-blue', label: 'Blue', swatch: '#3d7fd9', tint: { hoodie: 0x3d7fd9, trousers: 0x1d2a44 } },
]

/**
 * Team colours on team maps (src/maps palette teamA / teamB): everyone on a team
 * is drawn in its colour, whatever they picked. Not in the lobby's picker.
 */
export const TEAM_LOOKS: CharacterDef[] = [
  { id: 'team-a', label: 'Orange', swatch: '#e0773d', tint: { hoodie: 0xe0773d, trousers: 0x2b2622 } },
  { id: 'team-b', label: 'Blue', swatch: '#3d8fe0', tint: { hoodie: 0x3d8fe0, trousers: 0x1d2a44 } },
]

/** The look a player is drawn with: the team's on team maps, else their own pick */
export const lookFor = (character: string, team?: 'a' | 'b' | null) => (team ? `team-${team}` : character)

export function characterDef(id: string): CharacterDef {
  return CHARACTERS.find((c) => c.id === id) ?? TEAM_LOOKS.find((c) => c.id === id) ?? CHARACTERS[0]
}

/**
 * The base texture has a light grey hoodie and navy trousers; skin and hair are
 * warm and saturated. Recolour by colour class, so no second texture is needed:
 * light low-saturation texels take the hoodie colour, dark blue ones the trousers.
 * The same texture is the material's emissive map, so both get the same treatment.
 */
const TINT_GLSL = /* glsl */ `
uniform vec3 mpHoodie;
uniform vec3 mpTrousers;
vec3 mpTint(vec3 c) {
  // classify in (roughly) sRGB, where the thresholds read like the texture looks
  vec3 g = sqrt(max(c, vec3(0.0)));
  float mx = max(g.r, max(g.g, g.b));
  float mn = min(g.r, min(g.g, g.b));
  float sat = mx > 0.0 ? (mx - mn) / mx : 0.0;
  float glum = dot(g, vec3(0.299, 0.587, 0.114));
  float hoodie = (1.0 - smoothstep(0.10, 0.20, sat)) * smoothstep(0.45, 0.62, glum);
  float trousers = smoothstep(0.06, 0.14, g.b - max(g.r, g.g)) * (1.0 - smoothstep(0.35, 0.50, glum));
  // keep the texture's shading: scale the new colour by the texel's brightness
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  vec3 h = mpHoodie * min(lum / 0.7, 1.2);
  vec3 t = mpTrousers * min(lum / 0.025, 3.0);
  return mix(mix(c, h, hoodie), t, trousers);
}
`

/** A recoloured copy of a character material (one per variant, shared by everyone wearing it) */
export function tintedMaterial(base: THREE.Material, tint: NonNullable<CharacterDef['tint']>): THREE.Material {
  const m = base.clone()
  const hoodie = { value: new THREE.Color(tint.hoodie) }
  const trousers = { value: new THREE.Color(tint.trousers) }
  m.onBeforeCompile = (shader) => {
    shader.uniforms.mpHoodie = hoodie
    shader.uniforms.mpTrousers = trousers
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${TINT_GLSL}`)
      .replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb = mpTint(diffuseColor.rgb);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance = mpTint(totalEmissiveRadiance);')
  }
  // one shader program for every variant; the colours are uniforms
  m.customProgramCacheKey = () => 'mp-tint'
  return m
}
