// Checks the single-file bundle the way a self-contained page uses it:
// bundle pasted into an inline <script type="module">, GLBs as base64 in the page,
// a strict CSP (no network at all: connect-src 'none'), opened from file://.
// Fails on any network request, CSP violation, page error or missing texture.
//
//   npm run build:embed && node scripts/me-embed-test.mjs → test-output/embed/*.png
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const ROOT = path.resolve(new URL('..', import.meta.url).pathname)
const OUT = path.join(ROOT, 'test-output/embed')
fs.mkdirSync(OUT, { recursive: true })

const bundle = fs.readFileSync(path.join(ROOT, 'dist-embed/me-embed.js'), 'utf8')
const b64 = (f) => fs.readFileSync(path.join(ROOT, 'public/models/me', f)).toString('base64')
// Same shape as a claude.ai artifact: scripts only inline (+ jsdelivr), nothing fetched
const CSP = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; worker-src 'none'"

function page(mode, css) {
  return `<!doctype html><html lang="sv"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;background:#f6f3fc;color:#2a2140;font:16px system-ui} main{padding:24px 16px 400px} #me{${css}}</style></head>
<body><main><h1>Embed test (${mode})</h1><p>Bundle inline, GLB som base64, CSP utan nätverk.</p></main><div id="me"></div>
<script type="application/json" id="glb">${JSON.stringify({ me: b64('me.glb'), desk: b64('desk.glb'), chair: b64('chair.glb') })}</script>
<script type="module">
${bundle.replace(/<\/script/gi, '<\\/script')}
const raw = JSON.parse(document.getElementById('glb').textContent)
const buf = (s) => { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a.buffer }
const assets = { me: buf(raw.me), desk: buf(raw.desk), chair: buf(raw.chair) }
window.MeEmbed.mountMe(document.getElementById('me'), { assets, mode: '${mode}', greet: false, debug: true, keys: 'global' })
  .then((h) => { window.__me = h; document.body.dataset.ready = '1' })
  .catch((e) => { document.body.dataset.ready = 'error'; document.body.dataset.err = String(e && e.stack || e) })
</script></body></html>`
}

const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
let fails = 0
const check = (name, ok, info) => {
  if (!ok) fails++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`)
}

for (const [mode, vp, css, touch] of [
  ['hero', { width: 1280, height: 800 }, 'height:640px', false],
  ['strip', { width: 1280, height: 800 }, 'position:fixed;left:0;right:0;bottom:0;height:140px', false],
  ['mobile', { width: 390, height: 844 }, 'height:560px', true],
]) {
  const file = path.join(OUT, `${mode}.html`)
  fs.writeFileSync(file, page(mode, css))
  const ctx = await browser.newContext({ viewport: vp, hasTouch: touch, isMobile: touch })
  const p = await ctx.newPage()
  const requests = []
  const errors = []
  p.on('request', (r) => { if (!r.url().startsWith('file:')) requests.push(r.url().slice(0, 80)) })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|violat/i.test(m.text())) errors.push(m.text().slice(0, 160)) })
  await p.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation', e.violatedDirective, e.blockedURI)))
  await p.goto(pathToFileURL(file).href)
  await p.waitForFunction(() => document.body.dataset.ready, null, { timeout: 90000 })
  const ready = await p.evaluate(() => [document.body.dataset.ready, document.body.dataset.err])
  check(`${mode}: mounted from bytes`, ready[0] === '1', ready[1])
  if (ready[0] !== '1') { await ctx.close(); continue }
  await p.evaluate(() => { const d = window.__me.debug; d.pause(); d.step(1.2) })
  const tex = await p.evaluate(() => {
    const out = []
    window.__me.me.avatar.model.traverse((o) => { const map = o.material && o.material.map; if (map) out.push(!!(map.image && (map.image.width || map.image.videoWidth))) })
    return out
  })
  check(`${mode}: textures decoded (${tex.length})`, tex.length > 0 && tex.every(Boolean), tex)
  check(`${mode}: no network requests`, requests.length === 0, requests)
  check(`${mode}: no errors / CSP violations`, errors.length === 0, errors)
  await p.screenshot({ path: path.join(OUT, `${mode}.png`) })
  await ctx.close()
}

await browser.close()
console.log(fails ? `\n${fails} failed` : '\nall ok → ' + OUT)
process.exit(fails ? 1 : 0)
