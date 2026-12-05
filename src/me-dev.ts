import { mountMe } from './me'

// Dev/test page for the mountable character.
//   /me.html            full-screen, keys anywhere
//   /me.html?scroll=1   scene inside a scrolling page, scrollOnWalk on
//   /me.html?test=1     debug API on window.__me, no greeting (used by scripts/me-test.mjs)
const q = new URLSearchParams(location.search)
const scroll = q.has('scroll')
const test = q.has('test')
if (scroll) document.body.classList.add('scroll')

mountMe(document.getElementById('me')!, {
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
