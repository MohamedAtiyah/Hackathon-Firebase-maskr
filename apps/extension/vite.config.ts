import { defineConfig, loadEnv } from 'vite';
import { resolve } from 'node:path';
import { BUILD } from './build-id';
import { SITES } from './src/sites';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, resolve(__dirname, '../..'));
  const hosts = Object.keys(SITES).map((h) => `https://${h}/*`);
  // Match patterns can't hold a port: http://localhost/* covers the dev server on any port.
  const web = new URL(env.VITE_WEB_URL || 'http://localhost:5173');
  const webMatch = `${web.protocol}//${web.hostname}/*`;
  const manifest = {
    manifest_version: 3,
    name: 'maskr',
    version: '0.1.0',
    description: 'Redact on-device. Reason in the cloud. Restore locally.',
    icons: { 128: 'logo.png' },
    action: { default_popup: 'popup.html', default_icon: 'logo.png' },
    background: { service_worker: 'background.js', type: 'module' },
    permissions: ['storage', 'offscreen', 'identity', 'clipboardWrite'],
    host_permissions: hosts,
    content_scripts: [
      { matches: hosts, js: ['content.js'], run_at: 'document_idle' },
      { matches: [webMatch], js: ['bridge.js'], run_at: 'document_start' },
    ],
    ...(env.VITE_EXT_OAUTH_CLIENT_ID ? { oauth2: { client_id: env.VITE_EXT_OAUTH_CLIENT_ID, scopes: ['openid', 'email', 'profile'] } } : {}),
  };
  return {
    define: { __MASKR_BUILD__: JSON.stringify(BUILD) },
    envDir: '../..',
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rolldownOptions: {
        input: { popup: resolve(__dirname, 'popup.html'), offscreen: resolve(__dirname, 'offscreen.html'), background: resolve(__dirname, 'src/background.ts') },
        output: { entryFileNames: (c) => (c.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js') },
      },
    },
    plugins: [{
      name: 'maskr-manifest',
      generateBundle() { this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(manifest, null, 2) }); },
    }],
  };
});
