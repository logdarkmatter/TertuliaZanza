import { createContext, useContext, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { avatarAcceptedFormats } from './accountAvatar';
import type { Person } from './domain';

export const AvatarDirectory = createContext<ReadonlyMap<string, string>>(new Map());

function AvatarInitials({ initials }: { initials: string }) {
  return <span className="avatar-initials" data-compact={Array.from(initials).length > 2 || undefined}>{initials}</span>;
}

function AvatarImage({ url }: { url?: string }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  if (!url || failedUrl === url) return null;
  return <img className="avatar__image" src={url} alt="" onError={() => setFailedUrl(url)} />;
}

export function PersonAvatar({ person, className = 'avatar', url }: {
  person: Person; className?: string; url?: string;
}) {
  const directory = useContext(AvatarDirectory);
  return (
    <span className={`${className} person-avatar`} style={{ backgroundColor: person.color }} aria-hidden="true">
      <AvatarInitials initials={person.initials} />
      <AvatarImage url={url ?? directory.get(person.id)} />
    </span>
  );
}

export function ProfileAvatarActions({ url, onSave }: {
  url?: string;
  onSave: (file?: File) => Promise<string | undefined>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  async function save(file?: File) {
    if (pending) return;
    setPending(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await onSave(file);
      if (result) setError(result);
      else setNotice(file ? 'Fotografia atualizada.' : 'Fotografia removida.');
    } catch {
      setError('Não foi possível guardar a fotografia.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="account-profile__avatar-editor">
      <input ref={inputRef} type="file" accept={avatarAcceptedFormats} aria-label="Fotografia de perfil" hidden
        disabled={pending} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void save(file);
        }} />
      <div className="account-profile__avatar-actions">
        <button type="button" className="button button--quiet" disabled={pending} onClick={() => inputRef.current?.click()}>
          <ImagePlus size={16} aria-hidden="true" /> {url ? 'Alterar fotografia' : 'Adicionar fotografia'}
        </button>
        {url && <button type="button" className="button button--quiet" disabled={pending} aria-label="Remover fotografia"
          onClick={() => void save()}>Remover</button>}
      </div>
      {error && <p className="account-form__error" role="alert">{error}</p>}
      <p className="account-form__status" role="status">{pending ? 'A guardar a fotografia…' : notice}</p>
    </div>
  );
}
