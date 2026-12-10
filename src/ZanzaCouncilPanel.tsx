import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown, History, LockKeyhole, UsersRound } from 'lucide-react';
import { getGroupLeaderId, maximumGroupOffices } from './domain';
import type { Group } from './domain';
import { defaultElectionDurationInMinutes } from './governance';
import type { AccountClient } from './supabase';
import { PersonAvatar } from './ProfileAvatar';
import './governance.css';

type CouncilSeat = { id: string; title: string; holderId?: string; available: boolean; endsAt?: string };
type CouncilNominee = {
  id: string; title: string; name: string; hasVoted?: boolean; outcome?: 'approved' | 'rejected' | 'unavailable'; yes?: number; no?: number;
};
type CouncilElection = { id: string; closesAt: string; closedAt?: string; eligible: boolean; nominees: CouncilNominee[] };
export type ZanzaCouncilState = {
  executiveRevision: number; canNominate: boolean; initialRequiredCount?: number | null;
  termEndsAt?: string | null;
  seats: CouncilSeat[]; elections: CouncilElection[];
};

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function CouncilBallot({ nominee, canVote, busy, onVote }: {
  nominee: CouncilNominee; canVote: boolean; busy: boolean; onVote: (id: string, approved: boolean) => void;
}) {
  const [choice, setChoice] = useState<'yes' | 'no'>();
  return (
    <article className="gv-card gv-card--ballot">
      <div className="gv-card__heading"><h3>{nominee.name}</h3><p>{nominee.title}</p></div>
      {nominee.hasVoted ? <p className="gv-message" role="status"><CheckCircle2 size={18} aria-hidden="true" /> Voto registado</p> :
        canVote && <form className="gv-form" onSubmit={(event) => {
          event.preventDefault();
          if (choice && !busy) onVote(nominee.id, choice === 'yes');
        }}>
          <fieldset className="gv-choices" disabled={busy}>
            <legend>Aprovas esta nomeação?</legend>
            <div className="gv-candidates">
              <label className="gv-choice"><input type="radio" name={nominee.id} required checked={choice === 'yes'}
                onChange={() => setChoice('yes')} /> Sim</label>
              <label className="gv-choice"><input type="radio" name={nominee.id} required checked={choice === 'no'}
                onChange={() => setChoice('no')} /> Não</label>
            </div>
          </fieldset>
          <button type="submit" className="button button--primary gv-action" disabled={!choice || busy}>
            <LockKeyhole size={16} aria-hidden="true" /> Registar voto
          </button>
        </form>}
    </article>
  );
}

function CouncilHistory({ elections, noticeId }: { elections: CouncilElection[]; noticeId?: string }) {
  if (!elections.length) return null;
  return (
    <details className="tz-executive__card tz-executive__fold tz-council__results">
      <summary className="tz-executive__summary"><span className="tz-council__results-title">
        <History size={17} aria-hidden="true" /> <strong>Resultados do Conselho</strong>
        <span className="tz-executive__model">{elections.length}</span>
      </span><ChevronDown size={18} aria-hidden="true" /></summary>
      <div className="gv-list tz-executive__fold-body">
        {elections.map((election) => (
          <details key={election.id} className="gv-card gv-card--fold gv-notice-target" id={`council-election-${election.id}`}
            tabIndex={-1} open={election.id === noticeId || undefined}>
            <summary className="gv-summary"><strong>Apuramento de{' '}
              <time dateTime={election.closedAt}>{dateFormat.format(new Date(election.closedAt!))}</time></strong></summary>
            <div className="gv-fold__body">
              <dl className="gv-stat-list">
                {election.nominees.map((nominee) => (
                  <div key={nominee.id}>
                    <dt>{nominee.name} · {nominee.title}</dt>
                    <dd>{nominee.outcome === 'approved' ? 'Aprovado' : nominee.outcome === 'unavailable' ? 'Sem efeito' : 'Rejeitado'}
                      {' · '}{nominee.yes ?? 0} Sim · {nominee.no ?? 0} Não</dd>
                  </div>
                ))}
              </dl>
            </div>
          </details>
        ))}
      </div>
    </details>
  );
}

export function ZanzaCouncilPanel({ group, client, onRefreshGroup, noticeId, managementHref }: {
  group: Group; client?: AccountClient; onRefreshGroup?: () => Promise<void>; noticeId?: string; managementHref: string;
}) {
  const [state, setState] = useState<ZanzaCouncilState>();
  const [loadError, setLoadError] = useState(false);
  const [writeError, setWriteError] = useState('');
  const [busy, setBusy] = useState(false);
  const [nominees, setNominees] = useState<Record<string, string>>({});
  const [duration, setDuration] = useState(String(defaultElectionDurationInMinutes));
  const pending = useRef<AbortController | null>(null);
  const groupId = group.id;
  const revision = group.executiveRevision;
  const presidentId = getGroupLeaderId(group);
  const active = group.model === 'presidential' ? state?.elections.find(({ closedAt }) => !closedAt) : undefined;
  const linked = state?.elections.find(({ id }) => id === noticeId);
  const linkedStatus = linked?.closedAt ?? (linked && active?.id === linked.id ? 'open' : undefined);
  const closesAt = active?.closesAt;
  const votesRecorded = active?.nominees.filter(({ hasVoted }) => hasVoted).length ?? 0;
  const availableSeats = state?.seats.filter(({ available }) => available) ?? [];
  const canShowNominationForm = state?.canNominate && !active && state.seats.length <= maximumGroupOffices && availableSeats.length > 0;
  const sectionNotice = noticeId === 'council-term' || noticeId === 'council-nominations';
  const noticeTarget = sectionNotice && state
    ? noticeId === 'council-nominations' && canShowNominationForm ? 'council-nominations' : 'council-term'
    : linkedStatus ? `council-election-${noticeId}` : undefined;
  const nomination = Object.fromEntries(availableSeats.flatMap(({ id }) => nominees[id] ? [[id, nominees[id]]] : []));
  const nominationCount = Object.keys(nomination).length;
  const requiredCount = state?.initialRequiredCount;
  const canSubmit = nominationCount > 0 && (requiredCount == null || nominationCount === requiredCount);

  const refresh = useCallback(async () => {
    if (!client) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    try {
      const { data, error } = await client.rpc('tz_group_zanza_council', { p_group_id: groupId }).abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (error || !data) throw error ?? new Error('Empty council');
      setState(data);
      setLoadError(false);
      if (data.executiveRevision !== revision) await onRefreshGroup?.();
    } catch {
      if (!request.signal.aborted) setLoadError(true);
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [client, groupId, revision, onRefreshGroup]);

  useEffect(() => {
    if (!client) return;
    function check() {
      if (!pending.current && document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    const interval = window.setInterval(check, 15_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      pending.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [client, refresh]);

  useEffect(() => {
    if (!closesAt) return;
    const delay = Date.parse(closesAt) - Date.now();
    if (delay < 0 || delay > 2_147_483_000) return;
    const timer = window.setTimeout(() => void refresh(), delay + 250);
    return () => window.clearTimeout(timer);
  }, [closesAt, refresh]);

  useEffect(() => {
    if (!noticeTarget) return;
    const target = document.getElementById(noticeTarget);
    const results = target?.closest<HTMLDetailsElement>('.tz-council__results');
    if (results) results.open = true;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, noticeTarget, linkedStatus]);

  async function write(action: PromiseLike<{ error: { code?: string; message: string } | null }>) {
    if (busy) return false;
    setBusy(true);
    setWriteError('');
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { error } = await action;
      await refresh();
      if (error) {
        setWriteError(['22023', '42501'].includes(error.code ?? '') ? error.message : fallback);
        return false;
      }
      return true;
    } catch {
      setWriteError(fallback);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !canSubmit) return;
    const saved = await write(client.rpc('tz_nominate_zanza_council', {
      p_group_id: groupId, p_nominees: nomination, p_duration_minutes: Number(duration),
    }));
    if (saved) setNominees({});
  }

  return (
    <section className="gv-panel tz-council" aria-labelledby="zanza-council-heading">
      <header className="gv-heading">
        <UsersRound size={23} aria-hidden="true" />
        <div><h3 id="zanza-council-heading">Conselho Zanza</h3>
          <p>O presidente propõe os titulares. Cada nome é votado em segredo.</p>
        </div>
      </header>
      {!client && <p className="gv-card gv-muted">As votações do Conselho estão disponíveis nos grupos partilhados com sessão iniciada.</p>}
      {client && !state && !loadError && <p role="status">A carregar o Conselho Zanza…</p>}
      {loadError && <div className="gv-card">
        <p role="alert">Não foi possível carregar o Conselho Zanza.</p>
        <button type="button" className="button button--quiet" onClick={() => void refresh()}>Tentar novamente</button>
      </div>}
      {writeError && <p className="gv-error" role="alert">{writeError}</p>}

      {active && <section className="gv-list gv-notice-target" aria-label="Votação do Conselho"
        id={`council-election-${active.id}`} tabIndex={-1}>
        <div className="tz-council__vote-heading">
          <h3>Votação aberta</h3>
          <p className="gv-muted">Até <time dateTime={active.closesAt}>{dateFormat.format(new Date(active.closesAt))}</time> (Lisboa).</p>
          {active.eligible ? <p className="tz-council__progress" aria-live="polite">Os teus votos <strong>{votesRecorded} / {active.nominees.length}</strong></p>
            : <p className="gv-muted">Entraste no grupo depois da abertura. Podes acompanhar o resultado.</p>}
        </div>
        {active.nominees.map((nominee) => (
          <CouncilBallot key={nominee.id} nominee={nominee} canVote={active.eligible} busy={busy}
            onVote={(id, approved) => { if (client) void write(client.rpc('tz_vote_zanza_council', {
              p_group_id: groupId, p_nominee_id: id, p_approved: approved,
            })); }} />
        ))}
      </section>}

      {state && !active && state.canNominate && state.seats.length > maximumGroupOffices &&
        <p className="gv-card gv-muted">Reduz o executivo a quatro ministérios para abrir a votação.</p>}
      {state && canShowNominationForm &&
        <form className="gv-card gv-form gv-notice-target" id="council-nominations" tabIndex={-1} onSubmit={propose}>
          <h3>Propor titulares</h3>
          {requiredCount != null && requiredCount > 0 && <p>Primeira proposta do mandato · escolhe {requiredCount}{' '}
            {requiredCount === 1 ? 'titular' : 'titulares'} para votação individual à distância.</p>}
          <div className="gv-form__columns">
            {availableSeats.map((seat) => (
              <label key={seat.id} className="gv-field">
                <span>{seat.title}</span>
                <select value={nominees[seat.id] ?? ''} disabled={busy}
                  onChange={(event) => setNominees((previous) => ({ ...previous, [seat.id]: event.target.value }))}>
                  <option value="">Sem nomeação</option>
                  {group.members.filter((person) => person.id !== presidentId && !state.seats.some((other) =>
                    other.id !== seat.id && (other.holderId === person.id || nomination[other.id] === person.id))).map((person) =>
                    <option key={person.id} value={person.id}>{person.name}</option>)}
                </select>
              </label>
            ))}
          </div>
          <label className="gv-field gv-deadline-field"><span>Duração da votação (minutos)</span>
            <input type="number" min="1" max="2147483647" step="1" required value={duration} disabled={busy}
              onChange={(event) => setDuration(event.target.value)} />
          </label>
          <button type="submit" className="button button--primary gv-action" disabled={busy || !canSubmit}>Abrir votação</button>
        </form>}
      {state && <section className="tz-executive__card gv-notice-target" aria-label="Composição do Conselho Zanza" id="council-term" tabIndex={-1}>
        <div className="tz-executive__card-header"><div>
          <h3>Composição atual</h3>
          {state.termEndsAt && <p>{Date.parse(state.termEndsAt) > Date.now() ? 'Fim do mandato em ' : 'Mandato terminado em '}
            <time dateTime={state.termEndsAt}>{dateFormat.format(new Date(state.termEndsAt))}</time> (Lisboa).</p>}
        </div></div>
        {state.seats.length === 0 ? <div>
          <p className="gv-muted">{group.model === 'presidential' ? 'Ainda não foram criados ministérios.' : 'O grupo mudou de modelo.'}</p>
          {state.canNominate && <a className="tz-executive__inline-link" href={managementHref}>Gerir cargos <ArrowRight size={16} aria-hidden="true" /></a>}
        </div> : <ul className="tz-council__seats" aria-label="Ministérios">
          {state.seats.map((seat) => {
            const holder = group.members.find(({ id }) => id === seat.holderId);
            return <li key={seat.id}>
              <strong>{seat.title}</strong>
              <span className="tz-council__holder">{holder && <PersonAvatar person={holder} />} {holder?.name ?? 'Por preencher'}</span>
              {seat.endsAt && Date.parse(seat.endsAt) !== Date.parse(state.termEndsAt ?? '') && <small>Até{' '}
                <time dateTime={seat.endsAt}>{dateFormat.format(new Date(seat.endsAt))}</time>
              </small>}
            </li>;
          })}
        </ul>}
      </section>}
      {state && <CouncilHistory elections={state.elections.filter(({ closedAt }) => closedAt)} noticeId={sectionNotice ? undefined : noticeId} />}
      <details className="tz-executive__card tz-executive__fold">
        <summary className="tz-executive__summary"><span><strong>Como funciona o Conselho</strong></span><ChevronDown size={18} aria-hidden="true" /></summary>
        <div className="tz-executive__fold-body">
          <p>Uma nomeação é aprovada quando há mais votos «Sim» do que «Não». O mandato dos ministros termina com o do presidente.</p>
          <ul className="tz-council__duties">
            <li>Apoiar o presidente nas decisões importantes</li><li>Ajudar a organizar jantares e eventos</li>
            <li>Mediar conflitos quando o presidente falhar</li><li>Mandar bitaites com ar de autoridade</li>
          </ul>
        </div>
      </details>
    </section>
  );
}
