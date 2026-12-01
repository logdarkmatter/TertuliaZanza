import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { LogIn, UserRoundPlus } from 'lucide-react';
import { BioField, BirthDateField, GenderField, NationalityField, PasswordField } from './AccountFields';
import type { AccountRegistrationInput } from './accounts';
import { validatePasswordStrength } from './passwords';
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
  const hintId = useId();
  const hint = isDemo
    ? 'Usa dados de teste. A conta de demonstração fica neste navegador.'
    : isRegister && !notice ? 'Usa um endereço de e-mail a que tenhas acesso.' : undefined;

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
    if (isRegister && fields.password !== confirmation) {
      setError('As palavras-passe não coincidem.');
      return;
    }
    const validation = isRegister ? validatePasswordStrength(fields.password) : undefined;
    if (validation) {
      setError(validation);
      return;
    }

    setError(undefined);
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
        <form className="account-form" onSubmit={submit}>
          <fieldset className="account-form__fields" disabled={pending} aria-busy={pending}>
            {isRegister && (
              <label>Nome
                <input type="text" name="name" autoComplete="name" value={fields.name} required
                  onChange={(event) => updateField('name', event.target.value)} />
              </label>
            )}
            <label>E-mail
              <input type="email" name="email" autoComplete={isRegister ? 'email' : 'username'} value={fields.email} required
                aria-describedby={hint ? hintId : undefined} onChange={(event) => updateField('email', event.target.value)} />
            </label>
            {isRegister && (
              <>
                <div className="account-form__columns">
                  <BirthDateField value={fields.birthDate} onChange={(value) => updateField('birthDate', value)} />
                  <GenderField value={fields.gender} onChange={(value) => updateField('gender', value)} />
                </div>
                <NationalityField value={fields.nationality} onChange={(value) => updateField('nationality', value)} />
                <BioField rows={3} value={fields.bio} onChange={(value) => updateField('bio', value)} />
              </>
            )}
            <PasswordField label="Palavra-passe" name="password" autoComplete={isRegister ? 'new-password' : 'current-password'}
              value={fields.password} required={isRegister || !isDemo} showGuidance={isRegister} onChange={(value) => updateField('password', value)} />
            {isRegister && (
              <PasswordField label="Confirmar palavra-passe" name="passwordConfirmation" autoComplete="new-password" value={confirmation}
                required onChange={(value) => { setConfirmation(value); setError(undefined); }} />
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

export function AccountAccess({ onBack, ...props }: AccountAccessProps) {
  return (
    <main className="account-access">
      <header className="account-access__bar">
        <div className="brand">
          <span className="brand__symbol" aria-hidden="true">TZ</span>
          <span className="brand__wordmark">tertúlia zanza<span className="brand__dot">.</span></span>
        </div>
        {onBack && (
          <button type="button" className="button button--quiet" onClick={onBack}>Voltar à aplicação</button>
        )}
      </header>
      <div className={`account-access__layout${props.mode === 'register' ? ' account-access__layout--register' : ''}`}>
        <AccessForm key={props.mode} {...props} />
        <div className="account-access__photo" aria-hidden="true">
          <img src="/images/hero-friends.webp" alt="" />
        </div>
      </div>
    </main>
  );
}
