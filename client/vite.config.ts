import { fileURLToPath, URL } from 'node:url';
import { defineConfig, defaultClientConditions, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** API server the dev proxy forwards to (override to run a second, isolated dev stack). */
const SERVER_URL = process.env.VITE_API_TARGET ?? 'http://localhost:3000';

// Must be a forward-slash path: a Windows backslash path makes Vite load files imported via
// `@/` under a second URL (/@fs/C:\...), creating duplicate module instances (e.g. two stores).
const SRC_DIR = normalizePath(fileURLToPath(new URL('./src', import.meta.url)));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': SRC_DIR },
    // Consume @task1/shared directly from TypeScript source (no prebuild needed).
    conditions: ['@task1/source', ...defaultClientConditions],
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
