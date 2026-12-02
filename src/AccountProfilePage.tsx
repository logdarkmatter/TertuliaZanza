import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { LogOut } from 'lucide-react';
import { BioField, BirthDateField, FieldError, FieldLabel, GenderField, NationalityField, PasswordField } from './AccountFields';
import { getNewPasswordError, getPasswordConfirmationError, getProfileInputErrors, useAccountValidation } from './accountValidation';
import type { AccountPasswordInput, AccountProfile, AccountProfileInput } from './accounts';
import { profileInitials } from './accounts';
import type { Group } from './domain';
import { getCover } from './domain';
import { getNationalityCode } from './nationalities';
import { incorrectCurrentPasswordMessage } from './passwords';
import { AvatarImage, AvatarInitials, ProfileAvatarActions } from './ProfileAvatar';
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
  const nameId = useId();
  const initialsId = useId();
  const emailId = useId();
  const nameErrorId = `${nameId}-error`;
  const emailErrorId = `${emailId}-error`;
  const emailHintId = `${emailId}-hint`;
  const initialsErrorId = `${initialsId}-error`;
  const initialsHintId = `${initialsId}-hint`;
  const fields = draft ?? {
    name: profile.name,
    customInitials: profile.customInitials ?? '',
    email: profile.email ?? '',
    bio: profile.bio ?? '',
    birthDate: profile.birthDate ?? '',
    gender: profile.gender ?? '',
    nationality: getNationalityCode(profile.nationality ?? ''),
  };
  const fieldErrors = getProfileInputErrors(fields);
  const validation = useAccountValidation(fieldErrors);
  const nameField = validation.field('name');
  const initialsField = validation.field('customInitials');
  const emailField = validation.field('email');
  const emailDescriptions = [!isDemo ? emailHintId : undefined, emailField.error ? emailErrorId : undefined].filter(Boolean).join(' ');
  const valid = !Object.values(fieldErrors).some(Boolean);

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
    if (!validation.check()) return;
    setPending(true);
    try {
      const result = await onSave(fields);
      if (typeof result === 'string') {
        setError(result);
        return;
      }
      setDraft(undefined);
      validation.reset();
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
      <form ref={validation.formRef} className="account-form" onSubmit={submit} noValidate>
        <fieldset className="account-form__fields" disabled={pending} aria-busy={pending}>
          <div className="account-form__field">
            <FieldLabel htmlFor={nameId} required>Nome</FieldLabel>
            <input id={nameId} type="text" name="name" autoComplete="name" value={fields.name} required
              aria-invalid={nameField.error ? true : undefined} aria-describedby={nameField.error ? nameErrorId : undefined}
              onBlur={nameField.onBlur} onChange={(event) => updateField('name', event.target.value)} />
            <FieldError id={nameErrorId} error={nameField.error} />
          </div>
          <div className="account-form__field">
            <FieldLabel htmlFor={initialsId}>Iniciais do perfil</FieldLabel>
            <input id={initialsId} type="text" name="customInitials" autoComplete="off" autoCapitalize="characters"
              maxLength={8} placeholder={profileInitials(fields.name)} value={fields.customInitials ?? ''}
              aria-invalid={initialsField.error ? true : undefined}
              aria-describedby={initialsField.error ? `${initialsHintId} ${initialsErrorId}` : initialsHintId}
              onBlur={initialsField.onBlur} onChange={(event) => updateField('customInitials', event.target.value)} />
            <FieldError id={initialsErrorId} error={initialsField.error} />
            <p className="account-form__hint" id={initialsHintId}>Até quatro letras. Deixa em branco para usar as iniciais do primeiro e último nome.</p>
          </div>
          <div className="account-form__field">
            <FieldLabel htmlFor={emailId} required>E-mail</FieldLabel>
            <input id={emailId} type="email" name="email" autoComplete="email" value={fields.email} required
              aria-invalid={emailField.error ? true : undefined} aria-describedby={emailDescriptions || undefined}
              onBlur={emailField.onBlur} onChange={(event) => updateField('email', event.target.value)} />
            <FieldError id={emailErrorId} error={emailField.error} />
            {!isDemo && <p className="account-form__hint" id={emailHintId}>Confirma a alteração por e-mail para começares a usar o novo endereço.</p>}
          </div>
          <div className="account-form__columns">
            <BirthDateField value={fields.birthDate} {...validation.field('birthDate')} onChange={(value) => updateField('birthDate', value)} />
            <GenderField value={fields.gender} {...validation.field('gender')} onChange={(value) => updateField('gender', value)} />
          </div>
          <NationalityField value={fields.nationality} {...validation.field('nationality')} onChange={(value) => updateField('nationality', value)} />
          <BioField rows={4} value={fields.bio} onChange={(value) => updateField('bio', value)} />
        </fieldset>
        {error && <p className="account-form__error" role="alert">{error}</p>}
        <p className="account-form__status" role="status">{pending ? 'A guardar as alterações…' : notice}</p>
        <button type="submit" className="button button--primary" disabled={pending || (!draft && valid)}>Guardar alterações</button>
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
  const [incorrectCurrentPassword, setIncorrectCurrentPassword] = useState(false);
  const [saved, setSaved] = useState(false);
  const currentPasswordError = incorrectCurrentPassword ? incorrectCurrentPasswordMessage : undefined;
  const validation = useAccountValidation({
    currentPassword: hasPassword && !currentPassword ? 'Introduz a palavra-passe atual.' : currentPasswordError,
    newPassword: getNewPasswordError(newPassword),
    newPasswordConfirmation: getPasswordConfirmationError(newPassword, confirmation),
  });
  const currentPasswordField = validation.field('currentPassword');

  function updatePassword(setPassword: (value: string) => void, value: string) {
    setPassword(value);
    setError(undefined);
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(undefined);
    setSaved(false);
    if (!validation.check()) return;
    setPending(true);
    try {
      const result = await onChangePassword({ currentPassword, newPassword });
      if (hasPassword && result === incorrectCurrentPasswordMessage) {
        setIncorrectCurrentPassword(true);
        return;
      }
      setError(result);
      if (!result) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmation('');
        validation.reset();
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
      <form ref={validation.formRef} className="account-form" onSubmit={submit} noValidate>
        <fieldset className="account-form__fields" disabled={pending} aria-busy={pending}>
          {hasPassword && (
            <PasswordField label="Palavra-passe atual" name="currentPassword" autoComplete="current-password" value={currentPassword}
              required {...currentPasswordField} error={currentPasswordError ?? currentPasswordField.error}
              onChange={(value) => {
                setIncorrectCurrentPassword(false);
                updatePassword(setCurrentPassword, value);
              }} />
          )}
          <PasswordField label="Nova palavra-passe" name="newPassword" autoComplete="new-password" value={newPassword}
            required showGuidance {...validation.field('newPassword')} onChange={(value) => updatePassword(setNewPassword, value)} />
          <PasswordField label="Confirmar nova palavra-passe" name="newPasswordConfirmation" autoComplete="new-password"
            value={confirmation} required {...validation.field('newPasswordConfirmation')} onChange={(value) => updatePassword(setConfirmation, value)} />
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
          <AvatarInitials initials={profile.initials} />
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
