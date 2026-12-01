import { useState } from 'react';
import type { FormEvent } from 'react';
import { PasswordField } from './AccountFields';
import { validatePasswordStrength } from './passwords';

type RecoveryProps =
  | { stage: 'unavailable' | 'invalid'; onBack: () => void }
  | { stage: 'request' | 'reset'; onBack: () => void; onSubmit: (value: string) => Promise<string | undefined> };

export function PasswordRecovery(props: RecoveryProps) {
  const [value, setValue] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string>();
  const { stage, onBack } = props;
  const resetting = stage === 'reset';
  const unavailable = stage === 'unavailable';
  const invalid = stage === 'invalid';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!('onSubmit' in props) || pending) return;
    if (resetting) {
      const validationError = validatePasswordStrength(value)
        ?? (value !== confirmation ? 'As palavras-passe não coincidem.' : undefined);
      if (validationError) {
        setError(validationError);
        return;
      }
    }

    setError(undefined);
    setPending(true);
    try {
      const message = await props.onSubmit(value);
      if (message) setError(message);
      else if (!resetting) setSent(true);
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
              <form className="account-form" onSubmit={submit}>
                <fieldset className="account-form__fields" disabled={pending} aria-busy={pending}>
                  {resetting ? (
                    <>
                      <PasswordField label="Nova palavra-passe" name="newPassword" autoComplete="new-password" value={value}
                        onChange={(next) => { setValue(next); setError(undefined); }} required showGuidance />
                      <PasswordField label="Confirmar palavra-passe" name="confirmation" autoComplete="new-password" value={confirmation}
                        onChange={(next) => { setConfirmation(next); setError(undefined); }} required />
                    </>
                  ) : (
                    <label>E-mail
                      <input type="email" autoComplete="email" name="email" value={value} required
                        onChange={(event) => { setValue(event.target.value); setError(undefined); }} />
                    </label>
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
