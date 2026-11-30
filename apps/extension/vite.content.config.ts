import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { BUILD } from './build-id';

// Content scripts can't be ES modules, so this one is built on its own as a single IIFE file.
export default defineConfig({
  define: { __MASKR_BUILD__: JSON.stringify(BUILD) },
  envDir: '../..',
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    lib: { entry: resolve(__dirname, 'src/content.ts'), formats: ['iife'], name: 'maskr', fileName: () => 'content.js' },
  },
});
