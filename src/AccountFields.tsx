import { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { getAgeFromBirthDate } from './accounts';
import type { AccountProfileInput } from './accounts';
import { getLisbonDate } from './activity';
import { getNationalityOptions } from './nationalities';

type GenderValue = AccountProfileInput['gender'];
const nationalityOptions = getNationalityOptions();

export function BirthDateField({ value, onChange }: {
  value: string;
  onChange: (value: string) => void;
}) {
  const fieldId = useId();
  const statusId = useId();
  const age = getAgeFromBirthDate(value);

  return (
    <div className="account-form__field">
      <label htmlFor={fieldId}>Data de nascimento</label>
      <input id={fieldId} type="date" name="birthDate" autoComplete="bday" max={getLisbonDate()} value={value}
        aria-describedby={statusId} required onChange={(event) => onChange(event.target.value)} />
      <p className="account-form__hint" id={statusId} aria-live="polite">
        {age === undefined ? 'A maioridade é calculada a partir da data indicada.' : age >= 18 ? 'Maior de idade (18+)' : 'Menor de idade (menos de 18 anos)'}
      </p>
    </div>
  );
}

export function GenderField({ value, onChange }: { value: GenderValue; onChange: (value: GenderValue) => void }) {
  const fieldId = useId();

  return (
    <div className="account-form__field">
      <label htmlFor={fieldId}>Género</label>
      <select id={fieldId} name="gender" autoComplete="sex" value={value} required onChange={(event) => onChange(event.target.value as GenderValue)}>
        <option value="">Seleciona uma opção</option>
        <option value="male">Masculino</option>
        <option value="female">Feminino</option>
        <option value="other">Outro</option>
        <option value="prefer_not_to_say">Prefiro não dizer</option>
      </select>
    </div>
  );
}

export function NationalityField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const fieldId = useId();

  return (
    <div className="account-form__field">
      <label htmlFor={fieldId}>Nacionalidade</label>
      <select id={fieldId} name="nationality" autoComplete="country" value={value} required onChange={(event) => onChange(event.target.value)}>
        <option value="">Seleciona um país</option>
        {nationalityOptions.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
      </select>
    </div>
  );
}

export function BioField({ value, rows, onChange }: { value: string; rows: number; onChange: (value: string) => void }) {
  const fieldId = useId();

  return (
    <div className="account-form__field">
      <label htmlFor={fieldId}>Sobre mim</label>
      <textarea id={fieldId} name="bio" rows={rows} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

export function PasswordField({ label, name, autoComplete, value, onChange, required, showGuidance }: {
  label: string;
  name: string;
  autoComplete: 'current-password' | 'new-password';
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  showGuidance?: boolean;
}) {
  const fieldId = useId();
  const guidanceId = useId();
  const [visible, setVisible] = useState(false);

  return (
    <div className="account-form__field">
      <label htmlFor={fieldId}>{label}</label>
      <div className="account-form__password">
        <input id={fieldId} type={visible ? 'text' : 'password'} name={name} autoComplete={autoComplete} value={value}
          required={required} spellCheck={false} autoCapitalize="none" aria-describedby={showGuidance ? guidanceId : undefined}
          onChange={(event) => onChange(event.target.value)} />
        <button type="button" className="account-form__password-toggle" aria-controls={fieldId}
          aria-label={`${visible ? 'Ocultar' : 'Mostrar'} ${label.toLocaleLowerCase('pt-PT')}`} onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        </button>
      </div>
      {showGuidance && (
        <p id={guidanceId} className="account-form__hint">
          Usa uma palavra-passe única com pelo menos 16 caracteres. Podes combinar várias palavras sem relação entre si.
        </p>
      )}
    </div>
  );
}
