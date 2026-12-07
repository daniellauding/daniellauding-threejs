import type { MapDef } from '../maps/format'
import { list, type Ref } from './model'

/**
 * The map being edited, its selection and undo/redo. Every change goes through
 * commit() (or begin()/end() around a drag), which keeps a JSON snapshot, so
 * undo works the same for every tool, the AI's changes included.
 */

const AUTOSAVE_KEY = 'gubbe-editor:autosave'
const HISTORY_MAX = 200

export class Doc {
  def: MapDef
  sel: Ref[] = []
  private undoStack: string[] = []
  private redoStack: string[] = []
  private pending: string | null = null
  private listeners: Array<(why: string) => void> = []
  private saveTimer = 0

  constructor(def: MapDef) {
    this.def = def
  }

  on(fn: (why: string) => void) {
    this.listeners.push(fn)
  }

  emit(why: string) {
    for (const l of this.listeners) l(why)
  }

  /** One undoable change */
  commit(mutate: (d: MapDef) => void, why = 'edit') {
    const before = JSON.stringify(this.def)
    mutate(this.def)
    if (JSON.stringify(this.def) === before) return false
    this.push(before)
    this.changed(why)
    return true
  }

  /** A drag or a paint stroke: many small changes, one undo step */
  begin() {
    this.pending ??= JSON.stringify(this.def)
  }

  live(why = 'live') {
    this.emit(why)
  }

  end(why = 'edit') {
    const before = this.pending
    this.pending = null
    if (before === null) return
    if (before !== JSON.stringify(this.def)) {
      this.push(before)
      this.changed(why)
    }
  }

  /** Replace the whole map (load, new, AI accept); undoable */
  replace(def: MapDef, why = 'load') {
    this.push(JSON.stringify(this.def))
    this.def = def
    this.sel = []
    this.changed(why)
  }

  /** Start fresh without an undo step (first load) */
  reset(def: MapDef) {
    this.def = def
    this.sel = []
    this.undoStack = []
    this.redoStack = []
    this.changed('load')
  }

  get canUndo() { return this.undoStack.length > 0 }
  get canRedo() { return this.redoStack.length > 0 }

  undo() {
    const s = this.undoStack.pop()
    if (!s) return
    this.redoStack.push(JSON.stringify(this.def))
    this.def = JSON.parse(s)
    this.fixSel()
    this.changed('undo')
  }

  redo() {
    const s = this.redoStack.pop()
    if (!s) return
    this.undoStack.push(JSON.stringify(this.def))
    this.def = JSON.parse(s)
    this.fixSel()
    this.changed('redo')
  }

  select(refs: Ref[]) {
    this.sel = refs
    this.emit('select')
  }

  private push(snapshot: string) {
    this.undoStack.push(snapshot)
    if (this.undoStack.length > HISTORY_MAX) this.undoStack.shift()
    this.redoStack = []
  }

  private fixSel() {
    this.sel = this.sel.filter((r) => r.i < list(this.def, r.kind).length)
  }

  private changed(why: string) {
    this.emit(why)
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => saveAutosave(this.def), 300)
  }
}

export function saveAutosave(def: MapDef) {
  try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(def)) } catch { /* full or blocked: the editor still works */ }
}

export function readAutosave(): MapDef | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY)
    return raw ? (JSON.parse(raw) as MapDef) : null
  } catch {
    return null
  }
}
