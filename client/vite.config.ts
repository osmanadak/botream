import { fileURLToPath, URL } from 'node:url';
import { defineConfig, defaultClientConditions, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** API server the dev proxy forwards to (override to run a second, isolated dev stack). */
const SERVER_URL = process.env.VITE_API_TARGET ?? 'http://localhost:3000';

// Must be a forward-slash path: a Windows backslash path makes Vite load files imported via
// `@/` under a second URL (/@fs/C:\...), creating duplicate module instances (e.g. two stores).
const SRC_DIR = normalizePath(fileURLToPath(new URL('./src', import.meta.url)));

/** Monaco's ESM sources: its package exports only JavaScript, the slim build also needs its CSS. */
const MONACO_ESM_DIR = normalizePath(fileURLToPath(new URL('./node_modules/monaco-editor/esm/vs', import.meta.url)));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${SRC_DIR}/` },
      { find: /^monaco-editor-esm\/(.*\.css)$/, replacement: `${MONACO_ESM_DIR}/$1` },
    ],
    // Consume @botream/shared directly from TypeScript source (no prebuild needed).
    conditions: ['@botream/source', ...defaultClientConditions],
  },
  build: {
    rollupOptions: {
      output: {
        // Long-lived vendor chunks: app deployments do not invalidate the browser's copy of React
        // and the core libraries. antd is left to Rollup so each lazy page only loads the
        // components it uses; Monaco and the chart library stay in on-demand chunks.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|@remix-run)[\\/]/.test(id)) return 'react';
          if (/[\\/]node_modules[\\/](zod|axios|@tanstack|zustand|socket\.io-client|engine\.io-client|dayjs)[\\/]/.test(id)) return 'vendor';
          return undefined;
        },
      },
    },
    // The largest chunks (the Monaco editor core, the chart library) load only on the pages that
    // need them; the warning would otherwise fire for them on every build.
    chunkSizeWarningLimit: 3600,
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': SERVER_URL,
      '/socket.io': { target: SERVER_URL, ws: true },
    },
  },
});
