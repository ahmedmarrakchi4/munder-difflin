// Démonstration RVO autonome (navigateur, hors ligne) : `npm run rvo:demo`.
// Même code que le renderer Electron (src/renderer/rvo.html), sans processus principal.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  server: { host: '127.0.0.1', port: 5199, strictPort: false, open: '/rvo.html' },
  preview: { host: '127.0.0.1', port: 5199 },
  build: {
    outDir: resolve(__dirname, 'out/rvo-demo'),
    emptyOutDir: true,
    rollupOptions: { input: { rvo: resolve(__dirname, 'src/renderer/rvo.html') } }
  }
});
