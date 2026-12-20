/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import renderer from 'vite-plugin-electron-renderer';
import fs from 'node:fs';
import path from 'node:path';

const MEDIAPIPE_MIME: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
};

function serveMediapipeRaw(): Plugin {
  const mediapipeRoot = path.resolve(__dirname, 'public/mediapipe');
  return {
    name: 'cuepilot-serve-mediapipe-raw',
    configureServer(server) {
      server.middlewares.use('/mediapipe', (req, res) => {
        try {
          const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
          const relPath = decodeURIComponent(parsedUrl.pathname).replace(/^\/+/, '');
          const filePath = path.resolve(mediapipeRoot, relPath);

          if (!filePath.startsWith(mediapipeRoot + path.sep)) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }

          if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }

          const ext = path.extname(filePath).toLowerCase();
          res.statusCode = 200;
          res.setHeader('Content-Type', MEDIAPIPE_MIME[ext] || 'application/octet-stream');
          res.setHeader('Cache-Control', 'no-store');

          if (req.method === 'HEAD') {
            res.end();
            return;
          }

          fs.createReadStream(filePath).pipe(res);
        } catch {
          res.statusCode = 404;
          res.end('Not found');
        }
      });
    },
  };
}

const externals = [
  'electron',
  'playwright-core',
  'fluent-ffmpeg',
  'ffmpeg-static',
  'dotenv',
  '@google/genai',
];

export default defineConfig({
  base: './',
  worker: {
    format: 'es',
  },
  plugins: [
    serveMediapipeRaw(),
    react(),
    electron([
      {
        entry: 'electron/main.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            minify: false,
            rollupOptions: {
              external: externals,
              output: {
                format: 'cjs',
                entryFileNames: 'main.js',
              },
            },
          },
        },
      },
      {
        entry: 'electron/preload.ts',
        onstart(options) {
          options.reload();
        },
        vite: {
          build: {
            outDir: 'dist-electron',
            minify: false,
            rollupOptions: {
              external: ['electron'],
              output: {
                format: 'cjs',
                entryFileNames: 'preload.js',
              },
            },
          },
        },
      },
    ]),
    renderer(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
  },
});
