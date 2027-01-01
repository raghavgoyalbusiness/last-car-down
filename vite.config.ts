import fs from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** the asset credits and licence notices travel with the game: CREDITS.md is served as credits.txt, in dev and in the build */
const credits = (): Plugin => ({
  name: 'credits',
  configureServer(s) { s.middlewares.use('/credits.txt', (_req, res) => { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(fs.readFileSync('CREDITS.md', 'utf8')); }); },
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'credits.txt', source: fs.readFileSync('CREDITS.md', 'utf8') }); },
});

export default defineConfig({ base: './', plugins: [credits()], build: { target: 'es2022', assetsInlineLimit: 0 }, server: { host: 'localhost' } });
