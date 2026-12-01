import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { LogOut } from 'lucide-react';
import { BioField, BirthDateField, GenderField, NationalityField, PasswordField } from './AccountFields';
import type { AccountPasswordInput, AccountProfile, AccountProfileInput } from './accounts';
import { validatePasswordStrength } from './passwords';
import type { Group } from './domain';
import { getCover } from './domain';
import { getNationalityCode } from './nationalities';
import { AvatarImage, ProfileAvatarActions } from './ProfileAvatar';
import './account.css';

type ProfileSaveResult = string | undefined | { notice: string };

type AccountProfilePageProps = {
  profile: AccountProfile;
  groups: Group[];
  hasPassword: boolean;
  isDemo?: boolean;
  avatarUrl?: string;
  onSaveAvatar: (file?: File) => Promise<string | undefined>;
  onSave: (input: AccountProfileInput) => ProfileSaveResult | Promise<ProfileSaveResult>;
  onChangePassword: (input: AccountPasswordInput) => Promise<string | undefined>;
  onLogout: () => void;
};

function ProfileForm({ profile, isDemo, onSave }: Pick<AccountProfilePageProps, 'profile' | 'isDemo' | 'onSave'>) {
  const [draft, setDraft] = useState<AccountProfileInput>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [pending, setPending] = useState(false);
  const emailId = useId();
  const emailHintId = useId();
  const fields = draft ?? {
    name: profile.name,
    email: profile.email ?? '',
    bio: profile.bio ?? '',
    birthDate: profile.birthDate ?? '',
    gender: profile.gender ?? '',
    nationality: getNationalityCode(profile.nationality ?? ''),
  };

  function updateField<Key extends keyof AccountProfileInput>(key: Key, value: AccountProfileInput[Key]) {
    setDraft({ ...fields, [key]: value });
    setError(undefined);
    setNotice(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(undefined);
    setNotice(undefined);
    setPending(true);
    try {
      const result = await onSave(fields);
      if (typeof result === 'string') {
        setError(result);
        return;
      }
      setDraft(undefined);
      setNotice(result?.notice ?? 'Perfil atualizado.');
    } catch {
      setError('Não foi possível guardar as alterações. Tenta novamente.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="account-profile__card" aria-labelledby="profile-details-title">
      <h2 id="profile-details-title">Dados do perfil</h2>
      <form className="account-form" onSubmit={submit}>
        <fieldset className="account-form__fields" disabled={pending} aria-busy={pending}>
          <label>Nome
            <input type="text" name="name" autoComplete="name" value={fields.name} required
              onChange={(event) => updateField('name', event.target.value)} />
          </label>
          <div className="account-form__field">
            <label htmlFor={emailId}>E-mail</label>
            <input id={emailId} type="email" name="email" autoComplete="email" value={fields.email} required
              aria-describedby={isDemo ? undefined : emailHintId} onChange={(event) => updateField('email', event.target.value)} />
            {!isDemo && <p className="account-form__hint" id={emailHintId}>Confirma a alteração por e-mail para começares a usar o novo endereço.</p>}
          </div>
          <div className="account-form__columns">
            <BirthDateField value={fields.birthDate} onChange={(value) => updateField('birthDate', value)} />
            <GenderField value={fields.gender} onChange={(value) => updateField('gender', value)} />
          </div>
          <NationalityField value={fields.nationality} onChange={(value) => updateField('nationality', value)} />
          <BioField rows={4} value={fields.bio} onChange={(value) => updateField('bio', value)} />
        </fieldset>
        {error && <p className="account-form__error" role="alert">{error}</p>}
        <p className="account-form__status" role="status">{pending ? 'A guardar as alterações…' : notice}</p>
        <button type="submit" className="button button--primary" disabled={pending || !draft}>Guardar alterações</button>
      </form>
    </section>
  );
}

function ProfilePasswordForm({ hasPassword, isDemo, onChangePassword }: Pick<AccountProfilePageProps, 'hasPassword' | 'isDemo' | 'onChangePassword'>) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  function updatePassword(setPassword: (value: string) => void, value: string) {
    setPassword(value);
    setError(undefined);
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (newPassword !== confirmation) {
      setError('As palavras-passe não coincidem.');
      return;
    }
    const validation = validatePasswordStrength(newPassword);
    if (validation) {
      setError(validation);
      return;
    }

    setError(undefined);
    setSaved(false);
    setPending(true);
    try {
      const result = await onChangePassword({ currentPassword, newPassword });
      setError(result);
      if (!result) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmation('');
        setSaved(true);
      }
    } catch {
      setError('Não foi possível guardar a palavra-passe. Tenta novamente.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="account-profile__card" aria-labelledby="profile-password-title">
      <h2 id="profile-password-title">{hasPassword ? 'Alterar palavra-passe' : 'Definir palavra-passe'}</h2>
      {isDemo && <p className="account-form__hint">Usa uma palavra-passe de teste.</p>}
      <form className="account-form" onSubmit={submit}>
        <fieldset className="account-form__fields" disabled={pending} aria-busy={pending}>
          {hasPassword && (
            <PasswordField label="Palavra-passe atual" name="currentPassword" autoComplete="current-password" value={currentPassword}
              required onChange={(value) => updatePassword(setCurrentPassword, value)} />
          )}
          <PasswordField label="Nova palavra-passe" name="newPassword" autoComplete="new-password" value={newPassword}
            required showGuidance onChange={(value) => updatePassword(setNewPassword, value)} />
          <PasswordField label="Confirmar nova palavra-passe" name="newPasswordConfirmation" autoComplete="new-password"
            value={confirmation} required onChange={(value) => updatePassword(setConfirmation, value)} />
        </fieldset>
        {error && <p className="account-form__error" role="alert">{error}</p>}
        <p className="account-form__status" role="status">{pending ? 'A guardar a palavra-passe…' : saved && 'Palavra-passe atualizada.'}</p>
        <button type="submit" className="button button--primary" disabled={pending}>Guardar palavra-passe</button>
      </form>
    </section>
  );
}

export function AccountProfilePage({ profile, groups, hasPassword, isDemo = true, avatarUrl, onSaveAvatar, onSave, onChangePassword, onLogout }: AccountProfilePageProps) {
  return (
    <div className="account-profile">
      <header className="account-profile__header">
        <span className="account-profile__avatar" style={{ backgroundColor: profile.color }} aria-hidden="true">
          {profile.initials}
          <AvatarImage url={avatarUrl} />
        </span>
        <div>
          <h1>O meu perfil</h1>
          <p>{profile.name}</p>
          <ProfileAvatarActions url={avatarUrl} onSave={onSaveAvatar} />
        </div>
      </header>
      <div className="account-profile__layout">
        <ProfileForm key={profile.id} profile={profile} isDemo={isDemo} onSave={onSave} />
        <div className="account-profile__side">
          <section className="account-profile__card" aria-labelledby="profile-account-title">
            <h2 id="profile-account-title">Conta</h2>
            {profile.email && <dl className="account-profile__email"><dt>E-mail da conta</dt><dd>{profile.email}</dd></dl>}
            {isDemo && (
              <nav className="account-profile__links" aria-label="Experimentar o acesso à conta">
                <a href="#/login">Simular início de sessão</a>
                <a href="#/register">Criar conta de teste</a>
              </nav>
            )}
            <button type="button" className="button button--quiet" onClick={onLogout}>
              <LogOut size={17} aria-hidden="true" /> Terminar sessão
            </button>
          </section>
          <ProfilePasswordForm key={profile.id} hasPassword={hasPassword} isDemo={isDemo} onChangePassword={onChangePassword} />
          <section className="account-profile__card" aria-labelledby="profile-groups-title">
            <h2 id="profile-groups-title">Os meus grupos</h2>
            {groups.length ? (
              <ul className="account-profile__groups">
                {groups.map((group) => (
                  <li key={group.id}>
                    <a href={`#/groups/${encodeURIComponent(group.id)}`}>
                      <img src={getCover(group)} alt="" loading="lazy" />
                      <span>{group.name}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="account-profile__empty">
                <p>Ainda não pertences a nenhum grupo.</p>
                <a className="button button--soft" href="#/discover">Descobrir grupos</a>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
