// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

const DESCRIPTION =
  'Check every quotation in your draft against the source files on your own disk — which are exact, which were altered, which cite the wrong page, and which appear nowhere.';

export default defineConfig({
  base: '/',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  esbuild: {
    // This tool holds an unpublished draft and somebody's licensed source PDFs.
    // A stray debug line would print that text to the console. `drop` removes
    // every console.* and debugger; scripts/gate.mjs then asserts none survived,
    // which is what catches one added after this line was written.
    drop: ['console', 'debugger'],
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    // pdf.js ships its worker as a prebuilt .mjs that must reach dist/ as an
    // asset, unbundled and unrewritten. Excluding it here keeps the dev server
    // from pre-bundling the entry and rewriting the worker URL.
    exclude: ['pdfjs-dist'],
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'robots.txt', 'sitemap.xml'],
      workbox: {
        // `zip` and `md` are here for the demo sample. A tool that claims to
        // work offline and whose only zero-friction entry point 404s when
        // offline is not offline.
        //
        // DO NOT ADD `ttf` OR `pfb` HERE. public/standard_fonts/ is 780 KB of
        // pdf.js standard-14 font programs (.pfb and .ttf), fetched only when a
        // PDF names a standard font without embedding it. Neither extension is
        // in this list, so they are already excluded and a globIgnores entry for
        // them would be a no-op — this comment is the guard instead. Adding
        // either extension would silently near-double the install size for a
        // fallback path, the same reason cmaps/ is ignored below.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,txt,xml,json,zip,md,mjs}'],
        globIgnores: [
          '**/*.map',
          // 1.6 MB of CJK character maps, fetched by pdf.js only when a CJK PDF
          // is actually opened. Precaching them would triple the install size
          // for a path most users never take; they are served and HTTP-cached.
          'cmaps/**',
        ],
        // The pdf.js legacy worker is 1.3 MB and must be precached — it is on
        // the critical path for the tool's primary format.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // NO runtimeCaching. workbox-expiration pulls IndexedDB into the
        // bundle, which would falsify the "nothing is written to disk" line in
        // the threat model. scripts/gate.mjs asserts IndexedDB and OPFS stayed
        // out of dist/**/*.js — dist/** and not dist/assets/**, because
        // generateSW emits sw.js and workbox-<hash>.js at the dist ROOT.
      },
      manifest: {
        id: '/',
        name: 'quotewitness — check your quotations against your own sources',
        short_name: 'quotewitness',
        description: DESCRIPTION,
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#fdfcfa',
        background_color: '#fdfcfa',
        categories: ['productivity', 'utilities', 'education'],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
    }),
  ],
  test: {
    // Every engine module is a pure function over strings, numbers and typed
    // arrays, so the suite runs in Node with no DOM.
    environment: 'node',
    globals: true,
    testTimeout: 60_000,
  },
});
