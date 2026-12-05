import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  server: { proxy: { '/api/community': 'http://127.0.0.1:8787' } },
  build: { emptyOutDir: false }
})
