import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { FieldError, FieldLabel, PasswordField } from './AccountFields';
import { getEmailError, getNewPasswordError, getPasswordConfirmationError, useAccountValidation } from './accountValidation';

type RecoveryProps =
  | { stage: 'unavailable' | 'invalid'; onBack: () => void }
  | { stage: 'request' | 'reset'; onBack: () => void; onSubmit: (value: string) => Promise<string | undefined> };

export function PasswordRecovery(props: RecoveryProps) {
  const [value, setValue] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string>();
  const emailId = useId();
  const emailErrorId = `${emailId}-error`;
  const { stage, onBack } = props;
  const resetting = stage === 'reset';
  const unavailable = stage === 'unavailable';
  const invalid = stage === 'invalid';
  const validation = useAccountValidation({
    email: stage === 'request' ? getEmailError(value) : undefined,
    newPassword: resetting ? getNewPasswordError(value) : undefined,
    confirmation: resetting ? getPasswordConfirmationError(value, confirmation) : undefined,
  });
  const emailField = validation.field('email');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!('onSubmit' in props) || pending) return;
    setError(undefined);
    if (!validation.check()) return;
    setPending(true);
    try {
      const message = await props.onSubmit(value);
      if (message) setError(message);
      else {
        validation.reset();
        if (!resetting) setSent(true);
      }
    } catch {
      setError(resetting ? 'Não foi possível guardar a palavra-passe.' : 'Não foi possível pedir a recuperação.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="account-access">
      <div className="account-access__layout account-access__layout--recovery">
        <div className="account-access__card">
          <div className="account-access__heading">
            <h1>{resetting ? 'Escolher nova palavra-passe' : 'Recuperar palavra-passe'}</h1>
            {unavailable && <p>A recuperação por e-mail fica disponível quando o envio de e-mails for ativado.</p>}
            {invalid && <p role="alert">Este link de recuperação é inválido ou já expirou. Pede um novo link.</p>}
            {sent && <p className="account-form__success" role="status">Se existir uma conta para este e-mail, vais receber um link de recuperação.</p>}
          </div>
          <div className="account-form">
            {!unavailable && !invalid && !sent && (
              <form ref={validation.formRef} className="account-form" onSubmit={submit} noValidate>
                <fieldset className="account-form__fields" disabled={pending} aria-busy={pending}>
                  {resetting ? (
                    <>
                      <PasswordField label="Nova palavra-passe" name="newPassword" autoComplete="new-password" value={value}
                        onChange={(next) => { setValue(next); setError(undefined); }} required showGuidance {...validation.field('newPassword')} />
                      <PasswordField label="Confirmar palavra-passe" name="confirmation" autoComplete="new-password" value={confirmation}
                        onChange={(next) => { setConfirmation(next); setError(undefined); }} required {...validation.field('confirmation')} />
                    </>
                  ) : (
                    <div className="account-form__field">
                      <FieldLabel htmlFor={emailId} required>E-mail</FieldLabel>
                      <input id={emailId} type="email" autoComplete="email" name="email" value={value} required autoFocus data-page-focus
                        aria-invalid={emailField.error ? true : undefined} aria-describedby={emailField.error ? emailErrorId : undefined}
                        onBlur={emailField.onBlur} onChange={(event) => { setValue(event.target.value); setError(undefined); }} />
                      <FieldError id={emailErrorId} error={emailField.error} />
                    </div>
                  )}
                </fieldset>
                {error && <p className="account-form__error" role="alert">{error}</p>}
                <button className="button button--primary" disabled={pending}>
                  {resetting ? 'Guardar nova palavra-passe' : 'Enviar link de recuperação'}
                </button>
              </form>
            )}
            <button type="button" className="button button--quiet" onClick={onBack} disabled={pending}>
              {resetting ? 'Cancelar recuperação' : 'Voltar ao início de sessão'}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
