import { defineConfig } from 'vite'

// Pages: the original playground (index.html), the mountable "me" scene (me.html) and the map editor (editor.html)
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: new URL('./index.html', import.meta.url).pathname,
        me: new URL('./me.html', import.meta.url).pathname,
        editor: new URL('./editor.html', import.meta.url).pathname,
      },
    },
  },
})
