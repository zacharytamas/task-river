import { plugin } from 'effect/ui/html/HtmlServerVite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    plugin({ entry: '/src/ui/entry.server.ts', serverOutDir: 'dist/server' }),
  ],
  build: { outDir: 'dist/client' },
  // Loopback only: reach it from the phone through `tailscale serve`.
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
})
