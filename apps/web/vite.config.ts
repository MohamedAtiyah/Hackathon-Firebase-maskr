import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_BASE: the path the site is served under, e.g. /Hackathon-Firebase-maskr/ on GitHub Pages.
export default defineConfig({ base: process.env.VITE_BASE || '/', plugins: [react()], envDir: '../..', server: { port: 5173 } });
