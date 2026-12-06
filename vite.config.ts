import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const { COMMUNITY_DEV_API_TARGET } = loadEnv(mode, process.cwd(), 'COMMUNITY_DEV_')
  return {
    base: './',
    server: { proxy: { '/api/community': COMMUNITY_DEV_API_TARGET || 'http://127.0.0.1:8787' } },
    build: { emptyOutDir: true }
  }
})
