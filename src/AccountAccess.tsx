import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { LogIn, UserRoundPlus } from 'lucide-react';
import { BioField, BirthDateField, FieldError, FieldLabel, GenderField, NationalityField, PasswordField } from './AccountFields';
import type { AccountRegistrationInput } from './accounts';
import { getEmailError, getNewPasswordError, getPasswordConfirmationError, getProfileInputErrors, useAccountValidation } from './accountValidation';
import { Brand } from './Brand';
import { LegalLinks } from './LegalPage';
import './account.css';

type AccountAccessProps = {
  mode: 'login' | 'register';
  isDemo?: boolean;
  onLogin: (email: string, password: string) => Promise<string | undefined>;
  onRegister: (input: AccountRegistrationInput) => Promise<string | undefined | { notice: string }>;
  onForgotPassword?: () => void;
  onDemo?: () => void;
  onBack?: () => void;
  loginHref?: string;
  registerHref?: string;
  helpHref?: string;
};

function AccessForm({ mode, isDemo = true, onLogin, onRegister, onForgotPassword, onDemo, loginHref = '#/login', registerHref = '#/register' }: Omit<AccountAccessProps, 'onBack'>) {
  const isRegister = mode === 'register';
  const [fields, setFields] = useState<AccountRegistrationInput>({
    name: '', email: '', birthDate: '', gender: '', nationality: '', bio: '', password: '',
  });
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const nameId = useId();
  const emailId = useId();
  const hintId = useId();
  const hint = isDemo
    ? 'Usa dados de teste. A conta de demonstração fica neste navegador.'
    : isRegister && !notice ? 'Usa um endereço de e-mail a que tenhas acesso.' : undefined;
  const passwordRequired = isRegister || !isDemo;
  const validation = useAccountValidation({
    ...(isRegister ? getProfileInputErrors(fields) : { email: getEmailError(fields.email) }),
    password: isRegister ? getNewPasswordError(fields.password)
      : passwordRequired && !fields.password ? 'Escreve a tua palavra-passe.' : undefined,
    passwordConfirmation: isRegister ? getPasswordConfirmationError(fields.password, confirmation) : undefined,
  });
  const nameField = validation.field('name');
  const emailField = validation.field('email');
  const emailDescription = [emailField.error && `${emailId}-error`, hint && hintId].filter(Boolean).join(' ');

  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  function updateField<Key extends keyof AccountRegistrationInput>(key: Key, value: AccountRegistrationInput[Key]) {
    setFields((current) => ({ ...current, [key]: value }));
    setError(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(undefined);
    if (!validation.check()) return;
    setPending(true);
    try {
      const result = isRegister ? await onRegister(fields) : await onLogin(fields.email, fields.password);
      if (typeof result === 'string') setError(result);
      if (result && typeof result !== 'string') {
        setNotice(result.notice);
        setConfirmation('');
        setFields((current) => ({ ...current, password: '' }));
      }
    } catch {
      setError(isRegister ? 'Não foi possível criar a conta. Tenta novamente.' : 'Não foi possível iniciar sessão. Tenta novamente.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="account-access__card">
      <nav className="account-tabs" aria-label="Acesso à conta">
        <a href={loginHref} aria-current={!isRegister ? 'page' : undefined}>Iniciar sessão</a>
        <a href={registerHref} aria-current={isRegister ? 'page' : undefined}>Registar</a>
      </nav>
      <div className="account-access__heading">
        <h1>{isRegister ? 'Criar conta' : 'Iniciar sessão'}</h1>
        {hint && <p id={hintId}>{hint}</p>}
      </div>
      {notice ? (
        <div className="account-access__confirmation">
          <p ref={noticeRef} className="account-form__success" role="status" tabIndex={-1}>{notice}</p>
          <a className="button button--primary" href={loginHref}>Ir para o início de sessão</a>
        </div>
      ) : (
        <form className="account-form" ref={validation.formRef} onSubmit={submit} noValidate>
          <fieldset className="account-form__fields" disabled={pending} aria-busy={pending}>
            {isRegister && (
              <div className="account-form__field">
                <FieldLabel htmlFor={nameId} required>Nome</FieldLabel>
                <input id={nameId} type="text" name="name" autoComplete="name" value={fields.name} required onBlur={nameField.onBlur}
                  aria-invalid={nameField.error ? true : undefined} aria-describedby={nameField.error ? `${nameId}-error` : undefined}
                  onChange={(event) => updateField('name', event.target.value)} />
                <FieldError id={`${nameId}-error`} error={nameField.error} />
              </div>
            )}
            <div className="account-form__field">
              <FieldLabel htmlFor={emailId} required>E-mail</FieldLabel>
              <input id={emailId} type="email" name="email" autoComplete={isRegister ? 'email' : 'username'} value={fields.email}
                autoFocus data-page-focus required onBlur={emailField.onBlur} aria-invalid={emailField.error ? true : undefined}
                aria-describedby={emailDescription || undefined} onChange={(event) => updateField('email', event.target.value)} />
              <FieldError id={`${emailId}-error`} error={emailField.error} />
            </div>
            {isRegister && (
              <>
                <div className="account-form__columns">
                  <BirthDateField {...validation.field('birthDate')} value={fields.birthDate} onChange={(value) => updateField('birthDate', value)} />
                  <GenderField {...validation.field('gender')} value={fields.gender} onChange={(value) => updateField('gender', value)} />
                </div>
                <NationalityField {...validation.field('nationality')} value={fields.nationality} onChange={(value) => updateField('nationality', value)} />
                <BioField rows={3} value={fields.bio} onChange={(value) => updateField('bio', value)} />
              </>
            )}
            <PasswordField label="Palavra-passe" name="password" autoComplete={isRegister ? 'new-password' : 'current-password'}
              {...validation.field('password')} value={fields.password} required={passwordRequired}
              showGuidance={isRegister} onChange={(value) => updateField('password', value)} />
            {isRegister && (
              <PasswordField label="Confirmar palavra-passe" name="passwordConfirmation" autoComplete="new-password" value={confirmation}
                {...validation.field('passwordConfirmation')} required onChange={(value) => { setConfirmation(value); setError(undefined); }} />
            )}
            {!isRegister && onForgotPassword && (
              <button type="button" className="button button--quiet" onClick={onForgotPassword}>Esqueci-me da palavra-passe</button>
            )}
          </fieldset>
          {error && <p className="account-form__error" role="alert">{error}</p>}
          <p className="account-form__status" role="status">{pending && (isRegister ? 'A criar conta…' : 'A iniciar sessão…')}</p>
          <button type="submit" className="button button--primary" disabled={pending}>
            {isRegister ? <UserRoundPlus size={18} aria-hidden="true" /> : <LogIn size={18} aria-hidden="true" />}
            {isRegister ? 'Criar conta' : 'Entrar'}
          </button>
        </form>
      )}
      {isDemo && onDemo && (
        <div className="account-access__demo">
          <button type="button" className="button button--quiet" disabled={pending} onClick={onDemo}>Entrar como Inês</button>
        </div>
      )}
    </div>
  );
}

export function AccountAccess({ onBack, helpHref = '#/help', ...props }: AccountAccessProps) {
  return (
    <main className="account-access">
      <header className="account-access__bar">
        <div className="brand">
          <Brand />
        </div>
        <div className="account-access__links">
          <a className="button button--quiet" href={helpHref}>Ajuda e FAQ</a>
          <LegalLinks />
          {onBack && <button type="button" className="button button--quiet" onClick={onBack}>Voltar à aplicação</button>}
        </div>
      </header>
      <div className={`account-access__layout${props.mode === 'register' ? ' account-access__layout--register' : ''}`}>
        <AccessForm key={props.mode} {...props} />
        <div className="account-access__photo" aria-hidden="true">
          <img src="/images/hero-friends.webp" alt="" fetchPriority="high" decoding="async" />
        </div>
      </div>
    </main>
  );
}
