import { readdirSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Connect, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { devApi } from './scripts/vite-api.ts'

/**
 * /privacy is a static page (public/privacy/index.html). Vercel serves it at /privacy; the dev and
 * preview servers would hand out the app instead, so point them at the file.
 */
function privacyPage(): Plugin {
  const rewrite: Connect.NextHandleFunction = (req, _res, next) => {
    if (req.url && /^\/privacy\/?(\?|$)/.test(req.url)) req.url = req.url.replace(/^\/privacy\/?/, '/privacy/index.html')
    next()
  }
  return {
    name: 'privacy-page',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  }
}

export default defineConfig({
  define: {
    __SAMPLE_COUNT__: readdirSync('public/samples', { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.mp3')).length,
  },
  plugins: [
    react(),
    devApi(),
    privacyPage(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // SoundProgress registers and observes the worker
      includeAssets: ['favicon.svg', 'icon-180.png'],
      manifest: {
        name: 'Jazzbook',
        short_name: 'Jazzbook',
        description: 'Free chord charts and play-along backing for jazz standards.',
        theme_color: '#1e1e1e',
        background_color: '#1e1e1e',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        // Keep unlayered instrument files too. The new worker can take over an open tab
        // still running the previous player, which requests those URLs until reload.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}', 'data/library.json', 'samples/**/*.mp3'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/samples\//, /^\/data\//, /^\/api\//, /^\/privacy/],
        runtimeCaching: [
          {
            urlPattern: /\/samples\/.*\.mp3$/,
            handler: 'CacheFirst',
            options: { cacheName: 'samples', expiration: { maxEntries: 400 } },
          },
        ],
      },
    }),
  ],
  build: { target: 'es2022' },
})
