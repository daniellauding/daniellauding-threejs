import type { MapDef, Surface } from '../maps/format'
import type { Entry } from './catalogue'
import type { Ref } from './model'
import type { MapDiff } from './diff'

export type Tool = 'select' | 'paint' | 'place'
export type ViewMode = '2d' | '3d' | 'split'

/** Editor UI state shared by the views and panels (not part of the map, not undone) */
export const ui = {
  tool: 'select' as Tool,
  placing: null as Entry | null,
  /** null = eraser (back to the ground) */
  paint: 'concrete' as Surface | null,
  brush: 1,
  snap: true,
  step: 0.5,
  view: 'split' as ViewMode,
  /** null = all levels (only shown when the map has levels) */
  level: null as number | null,
  layers: { tiles: true, zones: true, pieces: true, markers: true },
  /** An AI proposal being previewed: the views show `next` with the changes marked */
  diff: null as null | { next: MapDef; diff: MapDiff },
  hover: null as Ref | null,
  readOnly: false,
}

/** The map the views draw: the AI proposal while previewing one */
export const shown = (def: MapDef) => ui.diff?.next ?? def
