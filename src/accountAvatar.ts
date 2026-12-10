import { useEffect, useRef, useState } from 'react';
import type { AccountClient } from './supabase';

const avatarBucket = 'tz-avatars';
const avatarLimit = 96 * 1024;
const uploadLimit = 10 * 1024 * 1024;
const signedUrlLifetime = 60 * 60;
const sharedUrlLifetime = 10 * 60;
const emptyAvatarUrls: ReadonlyMap<string, string> = new Map();
const supportedFormats = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
export const avatarAcceptedFormats = supportedFormats.join(',');

function encodeAvatar(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

async function resizeAvatar(file: File) {
  if (!supportedFormats.includes(file.type)) throw new Error('Escolhe uma imagem JPEG, PNG, WebP ou AVIF.');
  if (!file.size || file.size > uploadLimit) throw new Error('Escolhe uma imagem com até 10 MB.');

  const bitmap = await Promise.resolve().then(() => createImageBitmap(file)).catch(() => undefined);
  if (!bitmap) throw new Error('Não foi possível abrir esta imagem.');
  const canvas = document.createElement('canvas');
  const side = Math.min(bitmap.width, bitmap.height);
  canvas.width = canvas.height = Math.min(256, side);
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Não foi possível preparar a imagem.');
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }

  const webp = await encodeAvatar(canvas, 'image/webp', .82);
  const image = webp?.type === 'image/webp' && webp.size <= avatarLimit
    ? webp
    : await encodeAvatar(canvas, 'image/jpeg', .72);
  if (!image || !['image/webp', 'image/jpeg'].includes(image.type) || image.size > avatarLimit) {
    throw new Error('Não foi possível reduzir a fotografia. Escolhe outra imagem.');
  }
  return image;
}

function readDataUrl(image: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Não foi possível preparar a fotografia.'));
    reader.readAsDataURL(image);
  });
}

function readDemoAvatar(key: string) {
  try {
    const image = window.localStorage.getItem(key);
    if (image && image.length <= avatarLimit * 4 / 3 + 32 && /^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) return image;
  } catch { /* The demo can still show initials. */ }
}

export function useSharedAvatarUrls(people: readonly string[], viewerId?: string, client?: AccountClient) {
  const memberKey = [...new Set(people)].filter((id) => id !== viewerId &&
    (!client || /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))).sort().join(' ');
  const [directory, setDirectory] = useState<{ key: string; client?: AccountClient; viewerId: string; urls: ReadonlyMap<string, string> }>();

  useEffect(() => {
    if (!viewerId || !memberKey) return;
    const members = memberKey.split(' ');
    if (!client) {
      function sync() {
        const urls = new Map<string, string>();
        for (const id of members) {
          const url = readDemoAvatar(`tertulia:avatar:demo:${id}`);
          if (url) urls.set(id, url);
        }
        setDirectory({ key: memberKey, viewerId: viewerId!, urls });
      }
      sync();
      window.addEventListener('storage', sync);
      return () => window.removeEventListener('storage', sync);
    }

    let active = true;
    let pending = false;
    let checkedAt = 0;
    const bucket = client.storage.from(avatarBucket);
    async function refresh() {
      if (pending || Date.now() - checkedAt < 15_000 || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const urls = new Map<string, string>();
        const paths = members.map((id) => `${id}/avatar`);
        for (let index = 0; index < paths.length && active; index += 100) {
          const response = await bucket.createSignedUrls(paths.slice(index, index + 100), sharedUrlLifetime, { cacheNonce: String(Date.now()) });
          if (response.error) return;
          for (const result of response.data ?? []) {
            if (result.path && result.signedUrl) urls.set(result.path.split('/')[0], result.signedUrl);
          }
        }
        if (active) setDirectory({ key: memberKey, client, viewerId: viewerId!, urls });
      } catch {
        // Keep the previous images until the next refresh or the signed URLs expire.
      } finally {
        pending = false;
        checkedAt = Date.now();
      }
    }
    void refresh();
    const timeout = window.setInterval(() => void refresh(), 120_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('hashchange', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timeout);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('hashchange', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [client, memberKey, viewerId]);

  return directory?.key === memberKey && directory.client === client && directory.viewerId === viewerId ? directory.urls : emptyAvatarUrls;
}

export function useAccountAvatar(userId?: string, client?: AccountClient) {
  const localKey = userId ? `tertulia:avatar:demo:${userId}` : undefined;
  const path = userId ? `${userId}/avatar` : undefined;
  const [avatar, setAvatar] = useState<{ path: string; url?: string }>();
  const revision = useRef(0);
  const avatarUrl = avatar && avatar.path === path
    ? avatar.url
    : !client && localKey ? readDemoAvatar(localKey) : undefined;

  useEffect(() => {
    if (!path || !localKey) return;
    if (!client) {
      const sync = (event: StorageEvent) => {
        if (event.storageArea === window.localStorage && (event.key === localKey || event.key === null)) {
          setAvatar({ path, url: readDemoAvatar(localKey) });
        }
      };
      setAvatar({ path, url: readDemoAvatar(localKey) });
      window.addEventListener('storage', sync);
      return () => window.removeEventListener('storage', sync);
    }
    let active = true;
    let timeout: number | undefined;
    const refreshUrl = async () => {
      const currentRevision = revision.current;
      const result = await client.storage.from(avatarBucket).createSignedUrl(path, signedUrlLifetime, { cacheNonce: String(Date.now()) })
        .catch(() => undefined);
      if (!active || currentRevision !== revision.current) return;
      const url = result?.data?.signedUrl;
      setAvatar({ path: path!, url });
      if (url) timeout = window.setTimeout(() => void refreshUrl(), (signedUrlLifetime - 300) * 1000);
    };
    void refreshUrl();
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [client, localKey, path]);

  async function saveAvatar(file?: File) {
    if (!path || !localKey) return 'Inicia sessão para alterares a fotografia.';
    let image: Blob | undefined;
    let preview: string | undefined;
    try {
      image = file ? await resizeAvatar(file) : undefined;
      preview = image ? await readDataUrl(image) : undefined;
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível preparar a fotografia.';
    }

    try {
      if (client) {
        const { data: session } = await client.auth.getSession();
        if (session.session?.user.id !== userId) return 'Volta a iniciar sessão para alterares a fotografia.';
        const bucket = client.storage.from(avatarBucket);
        const { error } = image ? await bucket.upload(path, image, { contentType: image.type, cacheControl: '0', upsert: true })
          : await bucket.remove([path]);
        if (error) return 'Não foi possível guardar a fotografia. Tenta novamente.';
      } else if (preview) {
        window.localStorage.setItem(localKey, preview);
      } else {
        window.localStorage.removeItem(localKey);
      }
      revision.current += 1;
      setAvatar({ path, url: preview });
    } catch {
      return 'Não foi possível guardar a fotografia. Tenta novamente.';
    }
  }

  return { avatarUrl, saveAvatar };
}
