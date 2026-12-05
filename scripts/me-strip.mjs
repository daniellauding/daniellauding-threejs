// Film strip of one clip: N evenly spaced frames, raw (no controller layers).
//   node scripts/me-strip.mjs <clipKey> [frames=8] [viewYawOffset=0] [out.png]
// Handy when picking a frame for a frozen pose (held, hanging) or checking a new Meshy clip.
import { createRequire } from 'node:module'
import os from 'node:os'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const url = process.env.ME_URL ?? 'http://localhost:5173/me.html?test=1'
const [clip, frames = '8', off = '0', out = `test-output/strip-${process.argv[2]}.png`] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 260, height: 360 } })
await page.goto(url)
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 60000 })
const n = +frames
const shots = []
for (let i = 0; i < n; i++) {
  const t = await page.evaluate(([clip, i, n, off]) => {
    const h = window.__me, d = h.debug, av = h.me.avatar
    d.pause()
    d.place(-2.2, 0.6, 0)
    av.root.position.set(-2.2, 0, 0.6)
    av.root.rotation.y = 0
    const dur = av.duration(clip)
    const t = (dur * i) / Math.max(1, n - 1) * 0.999
    av.play(clip, { fade: 0, at: t, freeze: true })
    av.mixer.update(0)
    d.view(+off, 0.15, 3.4, [-2.2, 0.9, 0.6])
    return t
  }, [clip, i, n, off])
  shots.push({ t, b64: (await page.screenshot()).toString('base64') })
}
const p2 = await browser.newPage({ viewport: { width: 260 * n, height: 380 } })
await p2.setContent(`<body style="margin:0;display:flex;font:11px system-ui">${shots.map((s) => `<div><img src="data:image/png;base64,${s.b64}" width=260><div style="text-align:center">${s.t.toFixed(2)} s</div></div>`).join('')}</body>`)
await p2.screenshot({ path: out })
await browser.close()
console.log(out)
