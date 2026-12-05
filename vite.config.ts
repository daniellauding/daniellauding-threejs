import { defineConfig } from 'vite'

// Two pages: the original playground (index.html) and the mountable "me" scene (me.html)
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: new URL('./index.html', import.meta.url).pathname,
        me: new URL('./me.html', import.meta.url).pathname,
      },
    },
  },
})
