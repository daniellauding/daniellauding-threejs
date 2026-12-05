// Contact sheets of the test screenshots: one row per scenario (front | side | back).
//   node scripts/me-sheet.mjs [dir]  → <dir>/sheet-1.png, sheet-2.png …
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const dir = path.resolve(process.argv[2] ?? 'test-output/me')
const names = [...new Set(fs.readdirSync(dir).filter((f) => /-front\.png$/.test(f)).map((f) => f.replace(/-front\.png$/, '')))].sort()
const PER = 5
const browser = await chromium.launch({ executablePath: exe })
const page = await browser.newPage({ viewport: { width: 1380, height: 200 } })
for (let s = 0; s * PER < names.length; s++) {
  const rows = names.slice(s * PER, s * PER + PER)
  const img = (f) => `<img src="data:image/png;base64,${fs.readFileSync(path.join(dir, f)).toString('base64')}">`
  const html = `<body style="margin:0;font:13px system-ui;background:#fff">${rows
    .map((n) => `<div style="display:flex;align-items:center;gap:4px;padding:2px"><div style="width:110px">${n}</div>${['front', 'side', 'back'].map((v) => img(`${n}-${v}.png`)).join('')}</div>`)
    .join('')}<style>img{width:420px;height:auto;border:1px solid #eee}</style></body>`
  await page.setContent(html)
  await page.screenshot({ path: path.join(dir, `sheet-${s + 1}.png`), fullPage: true })
}
await browser.close()
console.log(`${Math.ceil(names.length / PER)} sheets in ${dir}`)
