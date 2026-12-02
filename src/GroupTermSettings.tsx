import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatGroupTermMonths, maximumGroupTermMonths } from './domain';
import type { Group, Model } from './domain';

const termLengths = Array.from({ length: maximumGroupTermMonths }, (_, index) => index + 1);

export function GroupTermDurationField({ model, months, onChange, className }: {
  model: Exclude<Model, 'assembly'>; months: number; onChange: (months: number) => void; className: string;
}) {
  const labelId = useId();
  return (
    <label className={className}>
      <span id={labelId}>{model === 'monarchy' ? 'Duração do reinado' : 'Duração do mandato presidencial'}</span>
      <select aria-labelledby={labelId} value={months} onChange={(event) => onChange(Number(event.target.value))}>
        {termLengths.map((length) => <option key={length} value={length}>{formatGroupTermMonths(length)}</option>)}
      </select>
    </label>
  );
}

export function GroupTermSettings({ group, onSave }: {
  group: Group; onSave: (months: number) => Promise<string | undefined>;
}) {
  const [draft, setDraft] = useState<number>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const configuredMonths = group.termMonths ?? maximumGroupTermMonths;
  const months = draft ?? configuredMonths;
  const model = group.model;
  if (model === 'assembly') return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || months === configuredMonths) return;
    setSaving(true);
    setError(undefined);
    try {
      const failure = await onSave(months);
      setError(failure);
      if (!failure) setDraft(undefined);
    } catch {
      setError('Não foi possível guardar a duração. Tenta novamente.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="tz-executive__card tz-executive__fold">
      <summary className="tz-executive__summary">
        <span><strong>{model === 'monarchy' ? 'Duração do reinado' : 'Duração do mandato'}</strong>
          <small>{formatGroupTermMonths(configuredMonths)}</small></span><ChevronDown size={18} aria-hidden="true" />
      </summary>
        <form className="tz-executive__fold-body" onSubmit={submit}>
          <fieldset className="tz-executive__term-fields" disabled={saving} aria-busy={saving}>
            <GroupTermDurationField model={model} months={months} className="tz-executive__field"
              onChange={(value) => { setDraft(value); setError(undefined); }} />
            <p>A data da eleição regular é calculada a partir do início. Uma votação já aberta segue o seu prazo.</p>
            <div><button type="submit" className="button button--primary" disabled={months === configuredMonths}>Guardar duração</button></div>
          </fieldset>
          {error && <p className="tz-executive__error" role="alert">{error}</p>}
        </form>
    </details>
  );
}
