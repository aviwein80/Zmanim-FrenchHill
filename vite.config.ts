import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const BASE = '/Zmanim-FrenchHill/';
const ROOT = dirname(fileURLToPath(import.meta.url));

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

/**
 * Writes `dist/sw.js` from `sw/sw-template.js` after the build, injecting the full precache
 * list (every emitted file, including `public/`) and a content hash as the cache version, so
 * any change to any asset ships as a new service worker. Zero runtime dependencies.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'zmanim-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = listFiles(outDir)
        .map((f) => relative(outDir, f).split(sep).join('/'))
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map'))
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      const version = hash.digest('hex').slice(0, 12);
      const template = readFileSync(resolve(ROOT, 'sw/sw-template.js'), 'utf8');
      const sw = template
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace('__PRECACHE__', JSON.stringify(files));
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

export default defineConfig({
  base: BASE,
  plugins: [serviceWorker()],
  build: {
    // Chromium 73+ (old tablet WebViews): lowers ?. and ?? but keeps BigInt (temporal-polyfill
    // needs it, so Chrome 67+ / no legacy EdgeHTML is a hard floor). hourCycle 'h23' needs 73.
    target: ['chrome73', 'edge79', 'firefox72', 'safari14'],
    assetsInlineLimit: 0,
    sourcemap: false,
    reportCompressedSize: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The updater's tests start its script several times each; a slow GitHub machine must not stop a publication.
    testTimeout: 30_000,
  },
});
