import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

// VITE_BACKEND=spacefast swaps the Firebase SDK for the Spacefast stand-ins in
// src/backend/spacefast (see docs/spacefast-port.md). The default build is
// unchanged and still uses Firebase.
const spacefastAliases: Record<string, string> =
  process.env.VITE_BACKEND === 'spacefast'
    ? {
        'firebase/app': path.resolve(__dirname, 'src/backend/spacefast/app.ts'),
        'firebase/auth': path.resolve(__dirname, 'src/backend/spacefast/auth.ts'),
        'firebase/firestore': path.resolve(__dirname, 'src/backend/spacefast/firestore.ts'),
      }
    : {};

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // The Parallax copy (VITE_BACKEND=spacefast) is titled "Parallax Labs
      // Workspace"; the school Firebase copy keeps "Kanban Workspace".
      {
        name: 'parallax-title',
        transformIndexHtml(html: string): string {
          return process.env.VITE_BACKEND === 'spacefast'
            ? html.replaceAll('Cadence — Kanban Workspace', 'Cadence — Parallax Labs Workspace')
            : html;
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      // The Firebase SDK chunk alone is ~570 kB; it is cached separately.
      chunkSizeWarningLimit: 600,
      rolldownOptions: {
        output: {
          // Keep big, rarely-changing libraries in their own files so browsers
          // reuse them from cache after an app update.
          codeSplitting: {
            groups: [
              { name: 'firebase', test: /node_modules[\\/](@firebase|firebase|re2js)[\\/]/ },
              { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            ],
          },
        },
      },
    },
    resolve: {
      alias: {
        ...spacefastAliases,
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
