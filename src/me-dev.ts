import { mountMe } from './me'

// Dev/test page for the mountable character.
//   /me.html            full-screen, keys anywhere
//   /me.html?scroll=1   scene inside a scrolling page, scrollOnWalk on
//   /me.html?test=1     debug API on window.__me, no greeting (used by scripts/me-test.mjs)
//   /me.html?mode=strip|mobile   the other two modes (&headroom=80 for the strip)
import type { SceneMode } from './me'
const q = new URLSearchParams(location.search)
const scroll = q.has('scroll')
const test = q.has('test')
const mode = (q.get('mode') ?? 'hero') as SceneMode
if (scroll) document.body.classList.add('scroll')
document.body.classList.add(mode)

mountMe(document.getElementById('me')!, {
  mode,
  headroom: Number(q.get('headroom') ?? 0),
  wander: !test || q.has('wander'),
  keys: 'global',
  wheelZoom: scroll ? 'modifier' : 'always',
  scrollOnWalk: scroll,
  greet: !test,
  debug: test,
  lang: q.get('lang') === 'en' ? 'en' : 'sv',
}).then((h) => {
  ;(window as unknown as { __me: typeof h }).__me = h
  document.body.dataset.ready = '1'
})
