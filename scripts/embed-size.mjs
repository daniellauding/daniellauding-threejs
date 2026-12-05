// Prints the size of the embed bundle (raw / gzip / brotli) and fails if it
// imports anything (it must be self-contained).
import fs from 'node:fs'
import zlib from 'node:zlib'

const file = new URL('../dist-embed/me-embed.js', import.meta.url)
const buf = fs.readFileSync(file)
const kb = (n) => `${(n / 1024).toFixed(1)} kB`
const imports = [...buf.toString().matchAll(/\bimport\s*(?:[\w{}*\s,]+from\s*)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1] ?? m[2])
console.log(`dist-embed/me-embed.js  ${kb(buf.length)}  (gzip ${kb(zlib.gzipSync(buf).length)}, brotli ${kb(zlib.brotliCompressSync(buf).length)})`)
if (imports.length) {
  console.error('external imports found:', imports)
  process.exit(1)
}
console.log('no external imports')
