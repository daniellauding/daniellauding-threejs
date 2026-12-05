// One-off probe: where are keyboard and mouse on the desk (desk-local coords)?
import { createRequire } from 'node:module'
import os from 'node:os'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? '/Users/daniellauding/Work/instinctly/internal/scrape-instagram/node_modules/playwright-core')
const exe = process.env.CHROME ?? `${os.homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`
const b = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })
const p = await b.newPage()
await p.goto(process.env.ME_URL ?? 'http://localhost:5191/me.html?test=1')
await p.waitForFunction(() => document.body.dataset.ready === '1')
const r = await p.evaluate(() => {
  const T = window.__me.debug.three, desk = window.__me.me.desk
  const g = desk.group, box = desk.deskBox, top = desk.tableTop
  const ray = new T.Raycaster(), out = []
  for (let z = box.min.z; z < box.max.z; z += 0.02) {
    let row = ''
    for (let x = box.min.x; x < box.max.x; x += 0.02) {
      const o = new T.Vector3(x, 3, z).applyMatrix4(g.matrixWorld)
      ray.set(o, new T.Vector3(0, -1, 0))
      const h = ray.intersectObject(desk.deskModel, true)[0]
      const y = h ? g.worldToLocal(h.point.clone()).y - top : -1
      row += y < -0.01 ? ' ' : y < 0.008 ? '.' : y < 0.03 ? 'k' : y < 0.06 ? 'm' : '#'
    }
    out.push(z.toFixed(2) + ' ' + row)
  }
  return { box: [box.min.toArray(), box.max.toArray()], top, out }
})
console.log(JSON.stringify(r.box), r.top)
console.log(r.out.join('\n'))
await b.close()
