import { useEffect, useState } from 'react';
import type { AccountClient } from './supabase';

const bucketName = 'tz-anthems';
const storagePrefix = `storage:${bucketName}/`;
export const videoAnthemLimit = 25_000_000;

export function isMp4Anthem(file: File) {
  return file.type.toLowerCase() === 'video/mp4' || /\.mp4$/i.test(file.name);
}

export async function uploadVideoAnthem(client: AccountClient, file: File, id: string) {
  const { data: { session } } = await client.auth.getSession();
  if (!session) throw new Error('Volta a iniciar sessão para guardares o hino.');
  const path = `${session.user.id}/${id}.mp4`;
  const storage = client.storage.from(bucketName);
  const { error } = await storage.upload(path, file, { contentType: 'video/mp4', upsert: false });
  if (error) {
    // The upload may have completed even if the request was interrupted.
    const { data } = await storage.exists(path);
    if (!data) throw new Error('Não foi possível enviar o MP4. Tenta novamente.');
  }
  return storagePrefix + path;
}

export function GroupAnthem({ source, name, client }: { source: string; name: string; client?: AccountClient }) {
  const storedVideo = source.startsWith(storagePrefix);
  const video = storedVideo || source.startsWith('data:video/mp4;');
  const [signedUrl, setSignedUrl] = useState<string>();
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!storedVideo || !client) return;
    let active = true;
    let timer: number | undefined;
    const refresh = async () => {
      try {
        const { data } = await client.storage.from(bucketName).createSignedUrl(source.slice(storagePrefix.length), 3600);
        if (!active) return;
        if (!data?.signedUrl) throw new Error('Missing media URL');
        setSignedUrl(data.signedUrl);
        setError(false);
        timer = window.setTimeout(() => void refresh(), 55 * 60 * 1000);
      } catch {
        if (active) setError(true);
      }
    };
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [client, source, storedVideo]);

  if (error || (storedVideo && !client)) return <p className="td-error" role="alert">Não foi possível abrir o hino.</p>;
  if (storedVideo && !signedUrl) return <p className="group-detail__muted" role="status">A carregar o hino…</p>;
  const label = `Hino de ${name}`;
  return video
    ? <video src={storedVideo ? signedUrl : source} controls playsInline preload="none" aria-label={label} />
    : <audio src={source} controls preload="none" aria-label={label} />;
}
