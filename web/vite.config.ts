import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Answer images written by a local ingest (no MEDIA_BUCKET); on AWS CloudFront serves /media/*
const MEDIA_ROOT = fileURLToPath(new URL('../data/media', import.meta.url));
// The file path is built only from these groups, never from the raw URL
const MEDIA_PATH = /^\/(v[a-f0-9]{8})\/([a-f0-9]{16})-(480|1200)\.webp$/;

const localMedia = (): Plugin => ({
  name: 'local-media',
  apply: 'serve', // dev only
  configureServer(server) {
    server.middlewares.use('/media', (req, res, next) => {
      const m = MEDIA_PATH.exec(new URL(req.url ?? '', 'http://dev').pathname);
      if (!m) return next();
      const [, version = '', hash = '', width = ''] = m;
      const file = path.join(MEDIA_ROOT, version, `${hash}-${width}.webp`);
      if (!existsSync(file)) {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader('Content-Type', 'image/webp');
      createReadStream(file)
        .on('error', () => {
          res.statusCode = 404; // removed between the check and the read
          res.end();
        })
        .pipe(res);
    });
  },
});

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), localMedia()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://localhost:3000' },
  },
});
