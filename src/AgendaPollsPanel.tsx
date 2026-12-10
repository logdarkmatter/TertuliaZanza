import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, ChevronDown, History, Plus, Vote } from 'lucide-react';
import { FieldError, FieldLabel } from './AccountFields';
import { getGroupEventHref } from './activity';
import type { GroupEvent } from './activity';
import { useFormValidation } from './formValidation';
import type { AccountClient } from './supabase';
import './governance.css';

type AgendaPoll = {
  id: string;
  eventId?: string;
  question: string;
  options: string[];
  closesAt: string;
  open: boolean;
  eligible: boolean;
  hasVoted: boolean;
  totals?: number[];
};

export type AgendaPollsState = { canOpen: boolean; polls: AgendaPoll[] };

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

const saveError = 'Não foi possível guardar a alteração. Tenta novamente.';

function pollError(error: { code?: string; message: string }) {
  return error.code === '22023' || error.code === '42501' ? error.message : saveError;
}

function PollField({ label, value, onChange, onBlur, error, numeric = false, maxLength, autoFocus }: {
  label: string; value: string; onChange: (value: string) => void; onBlur: () => void;
  error?: string; numeric?: boolean; maxLength?: number; autoFocus?: boolean;
}) {
  const id = useId();
  return <div className="gv-field">
    <FieldLabel htmlFor={id} required>{label}</FieldLabel>
    <input id={id} value={value} required autoFocus={autoFocus} type={numeric ? 'number' : 'text'} maxLength={maxLength}
      min={numeric ? 1 : undefined} max={numeric ? 720 : undefined} aria-invalid={Boolean(error)}
      aria-describedby={error ? `${id}-error` : undefined} onBlur={onBlur} onChange={(event) => onChange(event.target.value)} />
    <FieldError id={`${id}-error`} error={error} />
  </div>;
}

function emptyOption() { return { id: crypto.randomUUID(), label: '' }; }

function AgendaPollForm({ client, groupId, event, events, onSaved, onCancel }: {
  client: AccountClient; groupId: string; event?: GroupEvent; events: GroupEvent[];
  onSaved: (id: string) => void; onCancel: () => void;
}) {
  const [pollId] = useState(() => crypto.randomUUID());
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(() => [emptyOption(), emptyOption()]);
  const [duration, setDuration] = useState('24');
  const [selectedEvent, setSelectedEvent] = useState(event?.id ?? '');
  const eventFieldId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const labels = options.map(({ label }) => label.trim());
  const normalized = labels.map((label) => label.toLocaleLowerCase('pt-PT'));
  const hours = Number(duration);
  const validation = useFormValidation<string>({
    question: !question.trim() ? 'Escreve a pergunta.' : undefined,
    duration: !Number.isInteger(hours) || hours < 1 || hours > 720 ? 'Escolhe um prazo entre 1 e 720 horas.' : undefined,
    ...Object.fromEntries(options.map(({ id }, index) => [id, !labels[index] ? 'Escreve uma opção.'
      : normalized.indexOf(normalized[index]) !== index ? 'Escreve uma opção diferente.' : undefined])),
  });

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (busy || !validation.check()) return;
    setBusy(true);
    setError('');
    try {
      const { error } = await client.rpc('tz_open_agenda_poll', {
        p_group_id: groupId, p_poll_id: pollId, p_question: question.trim(), p_options: labels,
        p_duration_hours: hours, p_event_id: selectedEvent || null,
      });
      if (error) setError(pollError(error));
      else onSaved(pollId);
    } catch {
      setError(saveError);
    } finally {
      setBusy(false);
    }
  }

  return <form className="gv-card gv-form" ref={validation.formRef} onSubmit={submit} noValidate>
    <h4>Nova votação</h4>
    <fieldset className="agenda-polls__fields" disabled={busy}>
      <PollField label="Pergunta" value={question} onChange={setQuestion} maxLength={160} autoFocus {...validation.field('question')} />
      {options.map(({ id, label }, index) => <div className="agenda-polls__option" key={id}>
        <PollField label={`Opção ${index + 1}`} value={label} maxLength={120} {...validation.field(id)}
          onChange={(value) => setOptions((previous) => previous.map((entry) => entry.id === id ? { id, label: value } : entry))} />
        {options.length > 2 && <button type="button" className="button button--quiet" aria-label={`Remover opção ${index + 1}`}
          onClick={() => setOptions((previous) => previous.filter((entry) => entry.id !== id))}>Remover</button>}
      </div>)}
      {options.length < 8 && <button type="button" className="button button--quiet gv-action"
        onClick={() => setOptions((previous) => [...previous, emptyOption()])}><Plus size={16} aria-hidden="true" /> Adicionar opção</button>}
      <div className="gv-form__columns">
        <PollField label="Prazo (horas)" numeric value={duration} onChange={setDuration} {...validation.field('duration')} />
        {!event && <div className="gv-field"><FieldLabel htmlFor={eventFieldId}>Evento (opcional)</FieldLabel>
          <select id={eventFieldId} value={selectedEvent} onChange={(change) => setSelectedEvent(change.target.value)}>
            <option value="">Sem evento associado</option>
            {events.filter(({ cancelled }) => !cancelled).map(({ id, title, date }) =>
              <option value={id} key={id}>{title} · {date}</option>)}
          </select>
        </div>}
      </div>
    </fieldset>
    {error && <p className="gv-error" role="alert">{error}</p>}
    <div className="gv-actions">
      <button type="submit" className="button button--primary" disabled={busy}>Abrir votação</button>
      <button type="button" className="button button--quiet" disabled={busy} onClick={onCancel}>Cancelar</button>
    </div>
  </form>;
}

function AgendaPollCard({ poll, eventLink, onVote }: {
  poll: AgendaPoll; eventLink?: { href: string; title: string }; onVote: (id: string, option: number) => Promise<string | undefined>;
}) {
  const [choice, setChoice] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const titleId = useId();
  const totals = poll.totals;
  const votes = totals?.reduce((sum, total) => sum + total, 0) ?? 0;
  const winner = totals?.findIndex((total) => total * 2 > votes) ?? -1;

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (choice === undefined || busy) return;
    setBusy(true);
    setError(await onVote(poll.id, choice));
    setBusy(false);
  }

  return <article className="gv-card gv-card--ballot gv-notice-target" id={`agenda-poll-${poll.id}`} tabIndex={-1} aria-labelledby={titleId}>
    <header className="gv-card__heading">
      <div className="gv-card__title-row"><h4 id={titleId}>{poll.question}</h4>
        <span className={`gv-tag${poll.open ? ' gv-tag--active' : ''}`}>{poll.open ? 'Em votação' : 'Encerrada'}</span>
      </div>
      <p>{poll.open ? 'Vota até ' : 'Terminou a '}<time dateTime={poll.closesAt}>{dateFormat.format(new Date(poll.closesAt))}</time> (Lisboa).</p>
      {eventLink && <a className="gv-inline-link" href={eventLink.href}>{eventLink.title}</a>}
    </header>
    {poll.open && poll.eligible && !poll.hasVoted && <form className="gv-form" onSubmit={submit}>
      <fieldset className="gv-choices gv-list" disabled={busy}>
        <legend>Voto anónimo</legend>
        {poll.options.map((label, index) => <label className="gv-choice" key={label}>
          <input type="radio" name={`agenda-poll-${poll.id}`} checked={choice === index + 1} onChange={() => setChoice(index + 1)} />
          {label}
        </label>)}
      </fieldset>
      <button type="submit" className="button button--primary gv-action" disabled={busy || choice === undefined}>Confirmar voto</button>
    </form>}
    {poll.open && poll.hasVoted && <p className="gv-message" role="status"><CheckCircle2 size={17} aria-hidden="true" /> Voto registado.</p>}
    {poll.open && !poll.eligible && <p className="gv-muted">Entraste no grupo depois da abertura. Podes consultar o resultado no fim.</p>}
    {error && <p className="gv-error" role="alert">{error}</p>}
    {totals && !poll.open && <div className="agenda-polls__result">
      <p>{winner >= 0 ? <><strong>{poll.options[winner]}</strong> venceu por maioria.</> : votes > 0 ? 'Nenhuma opção obteve maioria.' : 'A votação terminou sem votos.'}</p>
      <dl className="gv-stat-list" aria-label="Resultado da votação">
        {poll.options.map((label, index) => <div key={label}><dt>{label}</dt><dd>{totals[index]} {totals[index] === 1 ? 'voto' : 'votos'}</dd></div>)}
      </dl>
    </div>}
  </article>;
}

export function AgendaPollsPanel({ client, groupId, event, events, noticeId }: {
  client: AccountClient; groupId: string; event?: GroupEvent; events: GroupEvent[]; noticeId?: string;
}) {
  const [state, setState] = useState<AgendaPollsState>();
  const [loadError, setLoadError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [created, setCreated] = useState<{ id: string; fromNotice?: string }>();
  const pending = useRef<AbortController | null>(null);
  const headingId = useId();
  const polls = state?.polls.filter((poll) => !event || poll.eventId === event.id) ?? [];
  const openPolls = polls.filter(({ open }) => open);
  const closedPolls = polls.filter(({ open }) => !open);
  const nextDeadline = openPolls[0]?.closesAt;
  const focusId = created && created.fromNotice === noticeId ? created.id : noticeId;
  const hasTarget = polls.some(({ id }) => id === focusId);
  const targetClosed = closedPolls.some(({ id }) => id === focusId);

  const refresh = useCallback(async () => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    try {
      const { data, error } = await client.rpc('tz_group_agenda_polls', { p_group_id: groupId }).abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (error || !data) {
        setLoadError(error?.code === 'PGRST202' ? 'As votações da agenda ainda não estão disponíveis.' : 'Não foi possível carregar as votações.');
        return;
      }
      setState(data);
      setLoadError('');
    } catch {
      if (!request.signal.aborted) setLoadError('Não foi possível carregar as votações.');
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [client, groupId]);

  useEffect(() => {
    function checkVisible() {
      if (!pending.current && document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    const interval = window.setInterval(checkVisible, 30_000);
    window.addEventListener('focus', checkVisible);
    document.addEventListener('visibilitychange', checkVisible);
    return () => {
      pending.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', checkVisible);
      document.removeEventListener('visibilitychange', checkVisible);
    };
  }, [refresh]);

  useEffect(() => {
    if (!nextDeadline) return;
    const delay = Math.max(0, Date.parse(nextDeadline) - Date.now() + 200);
    if (delay > 2_147_483_000) return;
    const timer = window.setTimeout(() => { void refresh(); }, delay);
    return () => window.clearTimeout(timer);
  }, [nextDeadline, refresh]);

  useEffect(() => {
    if (!hasTarget) return;
    const target = document.getElementById(`agenda-poll-${focusId}`);
    const history = target?.closest<HTMLDetailsElement>('.agenda-polls__history');
    if (history) history.open = true;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [focusId, hasTarget, targetClosed]);

  async function vote(pollId: string, option: number) {
    try {
      const { error } = await client.rpc('tz_vote_agenda_poll', { p_group_id: groupId, p_poll_id: pollId, p_option: option });
      await refresh();
      return error ? pollError(error) : undefined;
    } catch {
      return saveError;
    }
  }

  function renderPoll(poll: AgendaPoll) {
    const linkedEvent = event ? undefined : events.find(({ id }) => id === poll.eventId);
    return <AgendaPollCard key={poll.id} poll={poll} onVote={vote}
      eventLink={linkedEvent ? { href: getGroupEventHref(groupId, linkedEvent.id), title: linkedEvent.title } : undefined} />;
  }

  return <section className={`gv-panel agenda-polls${event ? ' agenda-polls--event' : ''}`} aria-labelledby={headingId}>
    <header className="activity-heading">
      <div className="agenda-polls__title"><Vote size={19} aria-hidden="true" /> <h3 id={headingId}>{event ? 'Votações do evento' : 'Votações do dia a dia'}</h3></div>
      {state?.canOpen && !event?.cancelled && !showForm && <button type="button" className={`button ${event ? 'button--quiet' : 'button--primary'}`} onClick={() => setShowForm(true)}>
        <Plus size={16} aria-hidden="true" /> Criar votação
      </button>}
    </header>
    {!state && !loadError && <p className="gv-muted" role="status">A carregar votações…</p>}
    {loadError && <div className="gv-actions"><p className="gv-error" role="alert">{loadError}</p>
      <button type="button" className="button button--quiet" onClick={() => { void refresh(); }}>Tentar novamente</button></div>}
    {showForm && <AgendaPollForm client={client} groupId={groupId} event={event} events={events}
      onCancel={() => setShowForm(false)} onSaved={(id) => { setShowForm(false); setCreated({ id, fromNotice: noticeId }); void refresh(); }} />}
    {state && openPolls.length === 0 && !showForm && <p className="gv-muted">{closedPolls.length ? 'Não há votações em curso.' : 'Ainda não há votações.'}</p>}
    {openPolls.map(renderPoll)}
    {closedPolls.length > 0 && <details className="activity-card agenda-polls__history">
      <summary><History size={17} aria-hidden="true" /> <span>Resultados anteriores</span>
        <span className="activity-event-disclosure__count">{closedPolls.length}</span>
        <ChevronDown size={17} className="activity-event-disclosure__chevron" aria-hidden="true" />
      </summary>
      <div className="gv-list">{closedPolls.map(renderPoll)}</div>
    </details>}
  </section>;
}
