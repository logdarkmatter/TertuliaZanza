import { useId, useState } from 'react';
import { Check, Circle, Eye, EyeOff } from 'lucide-react';
import { getAgeFromBirthDate } from './accounts';
import type { AccountProfileInput } from './accounts';
import { getLisbonDate } from './activity';
import { getNationalityOptions } from './nationalities';
import { getPasswordRequirements } from './passwords';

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

const genderOptions = [
  { value: 'male', label: 'Masculino' },
  { value: 'female', label: 'Feminino' },
  { value: 'other', label: 'Outro' },
  { value: 'prefer_not_to_say', label: 'Prefiro não dizer' },
] as const;

export function GenderField({ value, onChange }: { value: GenderValue; onChange: (value: GenderValue) => void }) {
  const fieldId = useId();

  return (
    <div className="account-form__field">
      <label htmlFor={fieldId}>Género</label>
      <select id={fieldId} name="gender" autoComplete="sex" value={value} required
        onChange={(event) => onChange(event.target.value as GenderValue)}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing || event.key.length !== 1) return;
          const initial = event.key.toLocaleLowerCase('pt-PT');
          const option = genderOptions.find(({ label }) => label.toLocaleLowerCase('pt-PT').startsWith(initial));
          if (!option) return;

          event.preventDefault();
          onChange(option.value);
        }}>
        <option value="">Seleciona uma opção</option>
        {genderOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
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
  const requirements = showGuidance ? getPasswordRequirements(value) : undefined;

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
      {requirements && (
        <div className="account-form__password-guidance">
          <div id={guidanceId}>
            <p>A palavra-passe deve incluir</p>
            <ul>
              {requirements.map(({ id, label, met }) => (
                <li key={id} data-met={met}>
                  {met ? <Check size={14} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />}
                  <span className="account-form__visually-hidden">{met ? 'Cumprido. ' : 'Em falta. '}</span>{label}
                </li>
              ))}
            </ul>
          </div>
          <p className="account-form__visually-hidden" role="status" aria-atomic="true">
            {value && `${requirements.filter(({ met }) => met).length} de ${requirements.length} requisitos cumpridos.`}
          </p>
        </div>
      )}
    </div>
  );
}
