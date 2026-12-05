import type { Activity } from './me'
import type { Lang } from './hints'

type Pair = [sv: string, en: string]

/**
 * Speech lines per activity, so the bubble always matches what he visibly
 * does (and what the monitor shows). {case} = the case on the screen.
 * Empty list = he says nothing in that state.
 */
const LINES: Record<Activity, Pair[]> = {
  typing: [
    ['Skriver lite kod till {case}…', 'Writing some code for {case}…'],
    ['En ny komponent till {case}.', 'A new component for {case}.'],
    ['Nästan klart med {case}.', 'Almost done with {case}.'],
  ],
  testing: [
    ['Testar prototypen för {case}.', 'Testing the {case} prototype.'],
    ['Klickar igenom flödet i {case}.', 'Clicking through the {case} flow.'],
  ],
  thinking: [['Funderar på {case}…', 'Thinking about {case}…']],
  sleeping: [['Zzz…', 'Zzz…']],
  resting: [['Vilar lite.', 'Just resting a bit.']],
  coffee: [['Kaffe först.', 'Coffee first.'], ['Mm, kaffe.', 'Mm, coffee.']],
  dancing: [['Fredagskänsla!', 'Friday feeling!']],
  sitting: [],
  walking: [],
  playing: [],
  idle: [
    ['Hej! Jag är Daniel.', "Hi! I'm Daniel."],
    ['Produktdesigner och utvecklare.', 'Product designer and developer.'],
  ],
}

let turn = 0

/** A line that fits the activity, or null when he should stay quiet */
export function lineFor(activity: Activity, lang: Lang, caseName: string): string | null {
  const list = LINES[activity]
  if (!list.length) return null
  const pair = list[turn++ % list.length]
  return (lang === 'sv' ? pair[0] : pair[1]).replace('{case}', caseName)
}
