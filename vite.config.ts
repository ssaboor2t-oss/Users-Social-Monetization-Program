import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
const pkgVersion = pkg.version || '2.1.0';
const now = new Date();
const nowIso = now.toISOString();
const nowTimestamp = now.getTime();

const resolvedAppsScriptUrl = (
  process.env.VITE_GOOGLE_APPS_SCRIPT_URL ||
  process.env.GOOGLE_APPS_SCRIPT_URL ||
  ''
).trim();

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    'import.meta.env.VITE_GOOGLE_APPS_SCRIPT_URL': JSON.stringify(resolvedAppsScriptUrl),
    __APP_VERSION__: JSON.stringify(pkgVersion),
    __APP_BUILD_TIME__: JSON.stringify(nowIso),
    __APP_BUILD_TIMESTAMP__: nowTimestamp,
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: true,
    hmr: false,
    proxy: {
      '/api': {
        target: 'https://boss-social-project.vercel.app',
        changeOrigin: true,
        secure: true,
      },
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
            return 'firebase';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'lucide-react';
          }
        },
      },
    },
  },
});
