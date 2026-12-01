import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Flag, ImagePlus, Music, X } from 'lucide-react';
import type { Group } from './domain';
import './dialogs.css';

export type GroupIdentity = Pick<Group, 'photo' | 'flag' | 'anthem'>;
type MediaKey = keyof GroupIdentity;
type MediaFile = { name: string; bytes: number; dataUrl: string };

const mediaFields = [
  { key: 'photo', label: 'Fotografia', Icon: ImagePlus, accept: 'image/*' },
  { key: 'flag', label: 'Bandeira', Icon: Flag, accept: 'image/*' },
  { key: 'anthem', label: 'Hino', Icon: Music, accept: 'audio/*,.mp3,.m4a,.ogg,.wav,.aac,.flac' },
] as const;
const totalMediaLimit = 1_500_000;

function attachmentSize(dataUrl: string) {
  const prefix = /^data:[^,]*;base64,/.exec(dataUrl);
  if (!prefix) return 0;
  const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((dataUrl.length - prefix[0].length) * 3 / 4) - padding);
}

function isSupportedMedia(key: MediaKey, file: File) {
  if (key === 'anthem') return file.type.startsWith('audio/') || /\.(mp3|m4a|ogg|wav|aac|flac)$/i.test(file.name);
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(file.name);
}

export function useIdentityMedia(initial: GroupIdentity = {}) {
  const [media, setMedia] = useState<Partial<Record<MediaKey, MediaFile>>>(() => {
    const files: Partial<Record<MediaKey, MediaFile>> = {};
    for (const { key } of mediaFields) {
      const source = initial[key];
      if (source) files[key] = { name: 'Ficheiro atual', bytes: attachmentSize(source), dataUrl: source };
    }
    return files;
  });
  const [reading, setReading] = useState<MediaKey | null>(null);
  const [error, setError] = useState('');
  const readerRef = useRef<FileReader | null>(null);

  useEffect(() => () => {
    const reader = readerRef.current;
    readerRef.current = null;
    reader?.abort();
  }, []);

  function readFile(key: MediaKey, event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || readerRef.current) return;

    setError('');
    if (!file.size || !isSupportedMedia(key, file)) {
      setError(key === 'anthem' ? 'Escolhe um ficheiro de áudio válido.' : 'Escolhe um ficheiro de imagem válido.');
      return;
    }

    const total = mediaFields.reduce((bytes, field) => (
      field.key === key ? bytes : bytes + (media[field.key]?.bytes ?? 0)
    ), file.size);
    if (total > totalMediaLimit) {
      setError('A fotografia, a bandeira e o hino podem ocupar até 1,5 MB no total.');
      return;
    }

    const reader = new FileReader();
    readerRef.current = reader;
    setReading(key);

    const finish = () => {
      if (readerRef.current !== reader) return;
      readerRef.current = null;
      setReading(null);
      const dataUrl = reader.result;
      if (typeof dataUrl !== 'string') {
        setError('O ficheiro não abriu. Experimenta selecioná-lo de novo.');
        return;
      }
      setMedia((previous) => ({ ...previous, [key]: { name: file.name, bytes: file.size, dataUrl } }));
    };

    reader.onloadend = finish;
    try { reader.readAsDataURL(file); } catch { finish(); }
  }

  function removeFile(key: MediaKey) {
    setMedia((previous) => ({ ...previous, [key]: undefined }));
    setError('');
  }

  const values: GroupIdentity = { photo: media.photo?.dataUrl, flag: media.flag?.dataUrl, anthem: media.anthem?.dataUrl };
  return { media, values, reading, error, readFile, removeFile };
}

export function IdentityMediaFields({ editor }: { editor: ReturnType<typeof useIdentityMedia> }) {
  return (
    <>
      <p className="td-field__hint">Até 1,5 MB no total.</p>
      <div className="td-media__options">
        {mediaFields.map(({ key, label, Icon, accept }) => (
          <div className="td-media__item" key={key}>
            <label className="td-upload">
              <input aria-label={label} type="file" accept={accept} disabled={editor.reading !== null} onChange={(event) => editor.readFile(key, event)} />
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
              <span className="td-upload__filename" title={editor.media[key]?.name}>
                {editor.reading === key ? 'A ler ficheiro…' : editor.media[key]?.name ?? 'Adicionar ficheiro'}
              </span>
            </label>
            {editor.media[key] && (
              <button type="button" className="td-dialog__icon-button" aria-label={`Remover ${label.toLowerCase()}`}
                disabled={editor.reading !== null} onClick={() => editor.removeFile(key)}>
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
      </div>
      {editor.error && <p className="td-error" role="alert">{editor.error}</p>}
    </>
  );
}
