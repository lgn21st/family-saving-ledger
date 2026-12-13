import { defineConfig } from 'vitest/config'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(new Date().toISOString()) },
  plugins: [
    tailwindcss(),
    vue(),
    VitePWA({
      injectRegister: false,
      includeAssets: ['icons/home-bank.svg', 'icons/apple-touch-icon.png', 'avatars/*.png'],
      strategies: 'injectManifest',
      injectManifest: { rollupFormat: 'iife' },
      srcDir: 'src',
      filename: 'sw.ts',
      manifest: {
        name: 'Home Bank',
        short_name: 'Home Bank',
        description: 'Family savings ledger',
        start_url: '/',
        display: 'standalone',
        background_color: '#fff9f5',
        theme_color: '#f0e5ff',
        icons: [
          {
            src: '/icons/home-bank.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'any'
          }
        ]
      }
    })
  ],
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    globals: true,
    css: true
  }
})
