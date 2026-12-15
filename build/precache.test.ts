import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createPrecacheManifest,
  injectPrecacheManifest,
  isPrecachePath,
  PRECACHE_PLACEHOLDER,
} from './precache';

describe('isPrecachePath', () => {
  it('includes the app shell, icons and hashed build assets', () => {
    const paths = [
      '/index.html',
      '/manifest.webmanifest',
      '/favicon.png',
      '/images/zanza-mark.png',
      '/icons/icon-192.png',
      '/icons/icon-maskable-512.png',
      '/assets/index-abc123.js',
      '/assets/index-abc123.css',
      '/assets/dm-sans-latin-400-normal.woff2',
    ];

    for (const path of paths) expect(isPrecachePath(path)).toBe(true);
  });

  it('leaves photographs, audio, source maps and the worker to runtime caching', () => {
    const paths = [
      '/sw.js',
      '/images/hero-friends.webp',
      '/media/sunset-club-anthem.wav',
      '/assets/index-abc123.js.map',
      '/assets/flag.svg',
    ];

    for (const path of paths) expect(isPrecachePath(path)).toBe(false);
  });

  it('honours a deployment base path', () => {
    expect(isPrecachePath('/tz/assets/app.js', '/tz/')).toBe(true);
    expect(isPrecachePath('/tz/icons/icon-192.png', '/tz/')).toBe(true);
    expect(isPrecachePath('/tz/images/hero-friends.webp', '/tz/')).toBe(false);
  });
});

describe('createPrecacheManifest', () => {
  const files = [
    { path: '/index.html', digest: 'aaa', size: 10 },
    { path: '/assets/app.js', digest: 'bbb', size: 20 },
  ];

  it('sorts the URLs and derives a stable version from the contents', () => {
    const manifest = createPrecacheManifest(files);

    expect(manifest.urls).toEqual(['/assets/app.js', '/index.html']);
    expect(manifest.version).toMatch(/^[0-9a-f]{16}$/);
    expect(createPrecacheManifest([...files].reverse())).toEqual(manifest);
  });

  it('changes the version when an asset changes', () => {
    const first = createPrecacheManifest(files);
    const second = createPrecacheManifest([
      files[0],
      { ...files[1], digest: 'ccc' },
    ]);

    expect(second.version).not.toBe(first.version);
    expect(second.urls).toEqual(first.urls);
  });
});

describe('injectPrecacheManifest', () => {
  it('replaces the template placeholder with the manifest', () => {
    const source = `const PRECACHE = ${PRECACHE_PLACEHOLDER};\n`;
    const result = injectPrecacheManifest(source, {
      version: 'abc123',
      urls: ['/index.html'],
    });

    expect(result).toBe('const PRECACHE = {"version":"abc123","urls":["/index.html"]};\n');
  });

  it('rejects a service worker without the placeholder', () => {
    expect(() => injectPrecacheManifest('const PRECACHE = {};', {
      version: 'abc123',
      urls: [],
    })).toThrow(/placeholder/);
  });
});

type Manifest = {
  name: string;
  short_name: string;
  start_url: string;
  display: string;
  icons: Array<{ src: string; sizes: string; purpose?: string }>;
};

describe('install assets', () => {
  const publicDir = path.resolve(process.cwd(), 'public');

  it('provides the manifest metadata and icon files', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8'),
    ) as Manifest;

    expect(manifest.name).toBe('Tertúlia Zanza');
    expect(manifest.short_name).toBe('Zanza');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ sizes: '192x192', purpose: 'any' }),
      expect.objectContaining({ sizes: '512x512', purpose: 'any' }),
      expect.objectContaining({ sizes: '512x512', purpose: 'maskable' }),
    ]));
    for (const icon of manifest.icons) {
      expect(() => readFileSync(path.join(publicDir, icon.src.replace(/^[/\\]/, '')))).not.toThrow();
    }
  });

  it('keeps the precache placeholder in the worker template', () => {
    const source = readFileSync(path.join(publicDir, 'sw.js'), 'utf8');

    expect(source).toContain(PRECACHE_PLACEHOLDER);
    expect(source).toContain("self.addEventListener('fetch'");
  });
});
