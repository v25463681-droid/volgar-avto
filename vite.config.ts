import { copyFileSync, existsSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // VITE_BASE=/<repo>/ for GitHub Pages; '/' everywhere else.
  base: process.env.VITE_BASE || '/',
  plugins: [react(), {
    // Static hosts without rewrites (GitHub Pages) serve 404.html for deep links like /book.
    name: 'spa-404-fallback',
    closeBundle() { if (existsSync('dist/index.html')) copyFileSync('dist/index.html', 'dist/404.html'); },
  }],
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  preview: { port: 4173, host: '127.0.0.1' },
  build: { target: 'es2022', sourcemap: true },
});
