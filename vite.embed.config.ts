import { defineConfig } from 'vite'

// Single-file library build of the mountable character for self-contained pages:
// one ES module, three + addons bundled in, no public/ copy, no code splitting.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist-embed',
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false,
    minify: true,
    lib: {
      entry: new URL('./src/me/embed.ts', import.meta.url).pathname,
      formats: ['es'],
      fileName: () => 'me-embed.js',
    },
    rollupOptions: {
      output: { codeSplitting: false },
    },
  },
})
