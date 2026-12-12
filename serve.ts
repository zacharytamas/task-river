// Serves the `vite build` output. Run through `bun run start`, which sets NODE_ENV=production.
import { handler } from './dist/server/index.js'

const client = new URL('dist/client/', import.meta.url)
const port = Number(process.env.PORT ?? 4790)

const asset = async (pathname: string) => {
  // URL parsing has already removed `..` segments, so this stays inside dist/client/assets.
  if (!pathname.startsWith('/assets/')) {
    return
  }
  const file = Bun.file(new URL(`.${pathname}`, client))
  return (await file.exists()) ? new Response(file) : undefined
}

// Loopback only: reach it from the phone through `tailscale serve`.
const server = Bun.serve({
  hostname: '127.0.0.1',
  port,
  fetch: async (request) =>
    (await asset(new URL(request.url).pathname)) ?? handler(request),
})

console.log(`Task River on ${server.url}`)
