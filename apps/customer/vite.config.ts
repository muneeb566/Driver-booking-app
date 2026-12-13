import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const api = 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // Offline caching is off while the test server sits behind basic auth: browsers don't send
      // basic-auth credentials when a service worker installs, so updates could never install.
      // This build removes any service worker already installed. Set it to false at launch.
      selfDestroying: true,
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Driver Booking',
        short_name: 'Book Driver',
        description: 'Book a professional driver for your car, by the hour.',
        theme_color: '#0f766e',
        background_color: '#f5f5f4',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: { navigateFallbackDenylist: [/^\/api/, /^\/socket\.io/, /^\/privacy/] },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': api, '/socket.io': { target: api, ws: true } },
  },
});
