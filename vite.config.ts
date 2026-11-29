import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Files only needed once someone loads data. They are cached when the page is idle, not at install. */
const LAZY = [/worker/i, /\.wasm$/, /^samples\//];

function serviceWorker(): Plugin {
  return {
    name: 'paybill-service-worker',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const engine = [
        ...files.filter((f) => LAZY.some((p) => p.test(f))),
        'samples/statement.csv',
        'samples/accounts.csv',
      ];
      const shell = [
        './',
        ...files.filter((f) => !LAZY.some((p) => p.test(f))),
        'manifest.webmanifest',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon.svg',
      ];
      const hash = createHash('sha256');
      for (const f of [...shell, ...engine].sort()) hash.update(f);
      const src = readFileSync(new URL('./sw/sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 10))
        .replace('__SHELL__', JSON.stringify([...new Set(shell)]))
        .replace('__ENGINE__', JSON.stringify(engine));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), serviceWorker()],
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: false, assetsInlineLimit: 0, chunkSizeWarningLimit: 600 },
  server: { port: 4311, strictPort: true },
  preview: { port: 4310, strictPort: true },
});
