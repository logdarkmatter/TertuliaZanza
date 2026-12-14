import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronRight, LogOut, ShieldCheck, Trash2, UserRound, Users } from 'lucide-react';
import { BioField, BirthDateField, FieldError, FieldLabel, GenderField, NationalityField, PasswordField } from './AccountFields';
import { getNewPasswordError, getPasswordConfirmationError, getProfileInputErrors, useAccountValidation } from './accountValidation';
import type { AccountPasswordInput, AccountProfile, AccountProfileInput } from './accounts';
import { profileInitials } from './accounts';
import type { Group } from './domain';
import { getCover } from './domain';
import { getNationalityCode } from './nationalities';
import { LegalLinks } from './LegalPage';
import { incorrectCurrentPasswordMessage } from './passwords';
import { PersonAvatar, ProfileAvatarActions } from './ProfileAvatar';
import './account.css';

type ProfileSaveResult = string | undefined | { notice: string };
export type ProfileSection = 'details' | 'security';

type AccountProfilePageProps = {
  section: ProfileSection;
  profile: AccountProfile;
  groups: Group[];
  hasPassword: boolean;
  isDemo?: boolean;
  avatarUrl?: string;
  onSaveAvatar: (file?: File) => Promise<string | undefined>;
  onSave: (input: AccountProfileInput) => ProfileSaveResult | Promise<ProfileSaveResult>;
  onChangePassword: (input: AccountPasswordInput) => Promise<string | undefined>;
  onLogout: () => void;
  onDeleteAccount: () => Promise<string | undefined>;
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
  const savedFields: AccountProfileInput = {
    name: profile.name,
    customInitials: profile.customInitials ?? '',
    email: profile.email ?? '',
    bio: profile.bio ?? '',
    birthDate: profile.birthDate ?? '',
    gender: profile.gender ?? '',
    nationality: getNationalityCode(profile.nationality ?? ''),
  };
  const fields = draft ?? savedFields;
  const fieldErrors = getProfileInputErrors(fields);
  const validation = useAccountValidation(fieldErrors);
  const nameField = validation.field('name');
  const initialsField = validation.field('customInitials');
  const emailField = validation.field('email');
  const emailDescriptions = [!isDemo ? emailHintId : undefined, emailField.error ? emailErrorId : undefined].filter(Boolean).join(' ');
  const valid = !Object.values(fieldErrors).some(Boolean);
  const hasChanges = Object.entries(savedFields).some(([key, value]) => fields[key as keyof AccountProfileInput] !== value);
  const defaultInitials = profileInitials(fields.name);
  const initials = (!fieldErrors.customInitials && fields.customInitials?.trim().toLocaleUpperCase('pt-PT').normalize('NFC')) || defaultInitials;

  function updateField<Key extends keyof AccountProfileInput>(key: Key, value: AccountProfileInput[Key]) {
    setDraft({ ...fields, [key]: value });
    setError(undefined);
    setNotice(undefined);
  }

  function discardChanges() {
    setDraft(undefined);
    setError(undefined);
    setNotice(undefined);
    validation.reset();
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
            <div className="account-profile__initials-input">
              <input id={initialsId} type="text" name="customInitials" autoComplete="off" autoCapitalize="characters"
                maxLength={8} placeholder={defaultInitials} value={fields.customInitials ?? ''}
                aria-invalid={initialsField.error ? true : undefined}
                aria-describedby={initialsField.error ? `${initialsHintId} ${initialsErrorId}` : initialsHintId}
                onBlur={initialsField.onBlur} onChange={(event) => updateField('customInitials', event.target.value)} />
              <span className="account-profile__initials-preview" style={{ backgroundColor: profile.color }} aria-hidden="true">{initials}</span>
            </div>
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
          <BioField rows={4} value={fields.bio} onChange={(value) => updateField('bio', value)} />
          <div className="account-profile__personal" role="group" aria-labelledby="profile-personal-title">
            <h3 id="profile-personal-title">Dados pessoais</h3>
            <div className="account-form__columns">
              <BirthDateField value={fields.birthDate} {...validation.field('birthDate')} onChange={(value) => updateField('birthDate', value)} />
              <GenderField value={fields.gender} {...validation.field('gender')} onChange={(value) => updateField('gender', value)} />
            </div>
            <NationalityField value={fields.nationality} {...validation.field('nationality')} onChange={(value) => updateField('nationality', value)} />
          </div>
        </fieldset>
        <footer className="account-profile__form-footer">
          {error && <p className="account-form__error" role="alert">{error}</p>}
          <p className="account-form__status" role="status">{pending ? 'A guardar as alterações…' : notice}</p>
          <div className="account-profile__form-actions">
            <button type="submit" className="button button--primary" disabled={pending || (!hasChanges && valid)}>Guardar alterações</button>
            {hasChanges && <button type="button" className="button button--quiet" disabled={pending} onClick={discardChanges}>Cancelar alterações</button>}
          </div>
        </footer>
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

function DeleteAccountCard({ onDeleteAccount }: Pick<AccountProfilePageProps, 'onDeleteAccount'>) {
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const confirmationId = useId();
  const confirmed = confirmation.trim().toLocaleUpperCase('pt-PT') === 'ELIMINAR';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !confirmed) return;
    setPending(true);
    setError(undefined);
    try {
      setError(await onDeleteAccount());
    } catch {
      setError('Não foi possível eliminar a conta. Tenta novamente.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="account-profile__card account-profile__danger" aria-labelledby="profile-delete-title">
      <h2 id="profile-delete-title"><Trash2 size={20} aria-hidden="true" /> Eliminar conta</h2>
      <p>Esta ação é permanente. Elimina os teus dados pessoais e termina o acesso à conta.</p>
      <ul className="account-profile__danger-list">
        <li>Saís de todos os grupos e perdes o acesso à plataforma.</li>
        <li>O histórico dos grupos mantém as participações como «Membro eliminado».</li>
        <li>Se és presidente, rei, regente ou presidente interino em funções, passa primeiro o cargo a outro membro.</li>
        <li>As publicações anónimas do Gossip não ficam ligadas à conta.</li>
      </ul>
      <form className="account-form" onSubmit={(event) => void submit(event)}>
        <div className="account-form__field">
          <label htmlFor={confirmationId}>Escreve ELIMINAR para confirmar</label>
          <input id={confirmationId} type="text" name="deleteConfirmation" autoComplete="off" spellCheck={false}
            value={confirmation} disabled={pending} onChange={(event) => { setConfirmation(event.target.value); setError(undefined); }} />
        </div>
        {error && <p className="account-form__error" role="alert">{error}</p>}
        <p className="account-form__status" role="status">{pending ? 'A eliminar a conta…' : undefined}</p>
        <button type="submit" className="button button--quiet account-profile__danger-button" disabled={pending || !confirmed}>
          <Trash2 size={17} aria-hidden="true" /> Eliminar conta definitivamente
        </button>
      </form>
      <p className="account-form__hint">
        Podes consultar o que acontece aos teus dados na <a href="#/privacidade">Política de Privacidade</a>.
      </p>
    </section>
  );
}

export function AccountProfilePage({ section, profile, groups, hasPassword, isDemo = true, avatarUrl, onSaveAvatar, onSave, onChangePassword, onLogout, onDeleteAccount }: AccountProfilePageProps) {
  return (
    <div className="account-profile">
      <h1 className="account-profile__title">O meu perfil</h1>
      <header className="account-profile__header">
        <PersonAvatar className="account-profile__avatar" person={profile} url={avatarUrl} />
        <p className="account-profile__name">{profile.name}</p>
        {section === 'details' && <ProfileAvatarActions url={avatarUrl} onSave={onSaveAvatar} />}
      </header>
      <nav className="account-profile__nav" aria-label="Secções do perfil">
        <a href="#/profile" aria-current={section === 'details' ? 'page' : undefined}><UserRound size={17} aria-hidden="true" /> Perfil</a>
        <a href="#/profile/security" aria-current={section === 'security' ? 'page' : undefined}><ShieldCheck size={17} aria-hidden="true" /> Segurança</a>
      </nav>
      <div className="account-profile__layout" hidden={section !== 'details'}>
        <ProfileForm key={profile.id} profile={profile} isDemo={isDemo} onSave={onSave} />
        <section className="account-profile__card" aria-labelledby="profile-groups-title">
          <h2 id="profile-groups-title"><Users size={20} aria-hidden="true" /> Os meus grupos</h2>
          {groups.length ? (
            <ul className="account-profile__groups">
              {groups.map((group) => (
                <li key={group.id}>
                  <a href={`#/groups/${encodeURIComponent(group.id)}`}>
                    <img src={getCover(group)} alt="" loading="lazy" decoding="async" />
                    <span>{group.name}</span>
                    <ChevronRight size={16} aria-hidden="true" />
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
      {section === 'security' && <div className="account-profile__layout">
          <ProfilePasswordForm key={profile.id} hasPassword={hasPassword} isDemo={isDemo} onChangePassword={onChangePassword} />
          <section className="account-profile__card" aria-labelledby="profile-account-title">
            <h2 id="profile-account-title">Sessão</h2>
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
          <DeleteAccountCard onDeleteAccount={onDeleteAccount} />
      </div>}
      <footer className="account-profile__footer">
        <LegalLinks />
      </footer>
    </div>
  );
}
