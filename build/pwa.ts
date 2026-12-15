import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';
import { createPrecacheManifest, injectPrecacheManifest, isPrecachePath } from './precache.ts';
import type { PrecacheFile } from './precache.ts';

const maxPrecacheFileBytes = 2 * 1024 * 1024;

async function listFiles(directory: string, root = directory): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(async (entry) => {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) return listFiles(absolutePath, root);
    if (!entry.isFile()) return [];
    return [path.relative(root, absolutePath)];
  }));
  return files.flat();
}

export function pwaServiceWorker(): Plugin {
  let outDir = 'dist';
  let base = '/';

  return {
    name: 'tz-pwa-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      base = config.base.endsWith('/') ? config.base : `${config.base}/`;
    },
    async closeBundle() {
      const files: PrecacheFile[] = [];
      for (const relativePath of await listFiles(outDir)) {
        const urlPath = `${base}${relativePath.split(path.sep).join('/')}`;
        if (!isPrecachePath(urlPath, base)) continue;
        const absolutePath = path.join(outDir, relativePath);
        const info = await stat(absolutePath);
        if (!info.isFile() || info.size > maxPrecacheFileBytes) continue;
        const content = await readFile(absolutePath);
        files.push({
          path: urlPath,
          digest: createHash('sha256').update(content).digest('hex'),
          size: info.size,
        });
      }

      const manifest = createPrecacheManifest(files);
      const serviceWorkerPath = path.join(outDir, 'sw.js');
      const source = await readFile(serviceWorkerPath, 'utf8');
      await writeFile(serviceWorkerPath, injectPrecacheManifest(source, manifest), 'utf8');
    },
  };
}
