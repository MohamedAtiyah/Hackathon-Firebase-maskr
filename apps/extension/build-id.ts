import { execSync } from 'node:child_process';
import pkg from './package.json' with { type: 'json' };

// Shown in the content script's start log so you can tell which build Chrome is running.
const sha = (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return 'nogit'; } })();
export const BUILD = `${pkg.version ?? '0.1.0'}+${sha}.${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
