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
// ?page=1: the portfolio-like hero (text left, scene right, letters to push, text that pans)
const page = q.has('page')
if (page) {
  document.body.classList.add('page')
  if (q.get('page') === 'full') document.body.classList.add('full')
  document.querySelector('.demo-hero')!.appendChild(document.getElementById('me')!)
}

mountMe(document.getElementById('me')!, {
  mode,
  headroom: Number(q.get('headroom') ?? 0),
  wander: !test || q.has('wander'),
  keys: 'global',
  wheelZoom: scroll ? 'modifier' : 'always',
  scrollOnWalk: scroll || q.get('page') === 'full',
  greet: !test,
  debug: test,
  lang: q.get('lang') === 'en' ? 'en' : 'sv',
  pushText: page ? [...document.querySelectorAll('.hero-text h1, .hero-text p')] : undefined,
  panEls: page ? [document.querySelector('.hero-text')!] : undefined,
  frame: q.get('page') === 'full' ? { deskX: 0.8, startX: 0.64 } : undefined,
  sections: q.get('page') === 'full' ? [...document.querySelectorAll('.sect')] : undefined,
  onLights: (on) => document.body.classList.toggle('dark', !on),
  onZoom: (on) => document.body.classList.toggle('zoomed', on),
  onComputer: () => {
    document.body.dataset.computer = String(Number(document.body.dataset.computer ?? 0) + 1)
  },
}).then((h) => {
  ;(window as unknown as { __me: typeof h }).__me = h
  document.body.dataset.ready = '1'
})
