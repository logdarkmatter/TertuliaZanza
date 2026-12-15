export type PrecacheFile = {
  path: string;
  digest: string;
  size: number;
};

export type PrecacheManifest = {
  version: string;
  urls: string[];
};

const precacheFiles = new Set([
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.png',
  '/images/zanza-mark.png',
]);
const precachePrefixes = ['/icons/'];
const precacheAssetExtensions = new Set(['.js', '.css', '.woff', '.woff2']);

export const PRECACHE_PLACEHOLDER = '"__TZ_PRECACHE__"';

export function isPrecachePath(pathname: string, base = '/'): boolean {
  const relativePath = pathname.startsWith(base) ? `/${pathname.slice(base.length)}` : pathname;
  if (precacheFiles.has(relativePath)) return true;
  if (precachePrefixes.some((prefix) => relativePath.startsWith(prefix))) return true;
  if (!relativePath.startsWith('/assets/')) return false;
  return precacheAssetExtensions.has(relativePath.slice(relativePath.lastIndexOf('.')));
}

function fnv1a(value: string, seed: number): string {
  let hash = seed;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function createPrecacheManifest(files: PrecacheFile[]): PrecacheManifest {
  const sorted = [...files].sort((left, right) => (
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0
  ));
  const fingerprint = sorted
    .map((file) => `${file.path}\0${file.digest}\0${file.size}`)
    .join('\n');
  return {
    version: `${fnv1a(fingerprint, 0x811c9dc5)}${fnv1a(fingerprint, 0x01000193)}`,
    urls: sorted.map((file) => file.path),
  };
}

export function injectPrecacheManifest(source: string, manifest: PrecacheManifest): string {
  if (!source.includes(PRECACHE_PLACEHOLDER)) {
    throw new Error(`The service worker template is missing the ${PRECACHE_PLACEHOLDER} placeholder.`);
  }
  return source.replace(PRECACHE_PLACEHOLDER, JSON.stringify(manifest));
}
