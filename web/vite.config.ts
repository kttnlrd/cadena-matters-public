import { defineConfig, type Plugin } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

// "/" is CadenaX's own front end (index.html, a copy of CadenaX's app.html; see cadenax/PATCHES.md).
// "/m/" is the React app (trust, clients, invoices, finance, setup), routed under basename "/m".
// The dev server sends every /m/* page address to m/index.html. In production the host does the same:
// cadenax/public/_redirects (Cloudflare Pages), vercel.json (Vercel), staticwebapp.config.json (Azure).
const reactUnderM = (): Plugin => ({
  name: 'react-under-m',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const url = req.url ?? ''
      const path = url.split('?')[0]
      if ((path === '/m' || path.startsWith('/m/')) && !path.slice(3).includes('.')) req.url = '/m/index.html'
      next()
    })
  },
})

export default defineConfig({
  plugins: [react(), reactUnderM()],
  publicDir: 'cadenax/public',
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        m: resolve(__dirname, 'm/index.html'),
        redirect: resolve(__dirname, 'redirect.html'),
      },
    },
  },
  server: { port: 5173, strictPort: true },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'cadenax/**/*.test.ts'] },
})
