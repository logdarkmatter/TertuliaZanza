import { useEffect, useRef, useState } from 'react';
import type { AccountClient } from './supabase';

const avatarBucket = 'tz-avatars';
const avatarLimit = 96 * 1024;
const uploadLimit = 10 * 1024 * 1024;
const signedUrlLifetime = 60 * 60;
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
