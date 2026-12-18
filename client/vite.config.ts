import { defineConfig, type PluginOption } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const enableHttps = mode === 'https';

  const plugins: PluginOption[] = [
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'AR Laser Tag',
        short_name: 'AR Tag',
        description: 'Mobile WebAR Multiplayer Laser Tag FPS',
        display: 'fullscreen',
        orientation: 'landscape',
        start_url: '/',
        scope: '/',
        background_color: '#050b14',
        theme_color: '#00f0ff',
        icons: [
          {
            src: '/icons/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
        globIgnores: ['**/wasm/**', '**/models/**', '**/assets/**'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /\/(?:wasm|models|assets)\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ar-laser-tag-media-v1',
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ];

  if (enableHttps) {
    plugins.unshift(basicSsl());
  }

  return {
    plugins,
    worker: {
      format: 'es',
    },
    server: {
      host: true,
      port: 5173,
      strictPort: false,
      allowedHosts: true,
      proxy: {
        '/colyseus': {
          target: 'http://localhost:2567',
          ws: true,
          changeOrigin: true,
        },
        '/api': {
          target: 'http://localhost:2567',
          changeOrigin: true,
        },
        '/monitor': {
          target: 'http://localhost:2567',
          changeOrigin: true,
        },
      },
    },
    preview: {
      host: true,
      port: 4173,
      allowedHosts: true,
    },
    build: {
      target: 'es2022',
      sourcemap: false,
      chunkSizeWarningLimit: 1200,
    },
  };
});
