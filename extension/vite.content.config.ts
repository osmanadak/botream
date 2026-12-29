import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/** The element picker, injected on demand with chrome.scripting: one self-contained IIFE. */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'chrome116',
    lib: {
      entry: resolve(import.meta.dirname, 'src/content/index.ts'),
      formats: ['iife'],
      name: 'BotreamPicker',
      fileName: () => 'content.js',
    },
  },
});
