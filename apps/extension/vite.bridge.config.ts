import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { BUILD } from './build-id';

// The workspace bridge content script, built on its own as an IIFE like content.js.
export default defineConfig({
  define: { __MASKR_BUILD__: JSON.stringify(BUILD) },
  envDir: '../..',
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    lib: { entry: resolve(__dirname, 'src/bridge.ts'), formats: ['iife'], name: 'maskrBridge', fileName: () => 'bridge.js' },
  },
});
