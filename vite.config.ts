/// <reference types="vitest" />
import { resolve } from 'node:path';
import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// BASE_PATH is set by the GitHub Pages workflow to /<repo-name>/; local dev and other hosts use /.
const base = process.env.BASE_PATH || '/';

/**
 * Three pages: the marketing home page (index.html), the sign-up landing page (try/index.html) and
 * the web app (app.html). In dev and preview, /app and /app/... are served the app, like the
 * 404.html fallback does on GitHub Pages.
 */
function appRoutes(): Plugin {
  const rewrite: Connect.NextHandleFunction = (req, _res, next) => {
    const path = (req.url ?? '').split('?')[0];
    if (path === `${base}app` || (path.startsWith(`${base}app/`) && !path.split('/').pop()!.includes('.'))) {
      req.url = `${base}app.html${(req.url ?? '').slice(path.length)}`;
    }
    next();
  };
  return {
    name: 'hostledger-app-routes',
    configureServer: (s) => void s.middlewares.use(rewrite),
    configurePreviewServer: (s) => void s.middlewares.use(rewrite),
  };
}

export default defineConfig({
  base,
  appType: 'mpa',
  plugins: [react(), appRoutes()],
  build: {
    rollupOptions: {
      input: {
        home: resolve(__dirname, 'index.html'),
        try: resolve(__dirname, 'try/index.html'),
        app: resolve(__dirname, 'app.html'),
      },
      output: {
        manualChunks: { charts: ['recharts'], vendor: ['react', 'react-dom', 'react-router-dom'] },
      },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
