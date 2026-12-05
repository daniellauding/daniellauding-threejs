// Quick probe: open the test page, run a JS snippet against window.__me, save a screenshot.
// usage: node scripts/me-probe.mjs out.png "js expression using h (handle) and d (debug)"
import { createRequire } from 'node:module'
import os from 'node:os'
const require = createRequire(import.meta.url)
const PW = process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core'
const { chromium } = require(PW)
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const url = process.env.ME_URL ?? 'http://localhost:5188/me.html?test=1'
const [out, code = ''] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1100, height: 700 } })
page.on('console', (m) => { if (m.type() !== 'debug') console.log('[page]', m.text()) })
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.goto(url)
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 60000 })
const res = await page.evaluate(`(async () => { const h = window.__me, d = h.debug; d.pause(); ${code}; return d.metrics() })()`)
console.log(JSON.stringify(res, null, 1))
if (out) await page.screenshot({ path: out })
await browser.close()
