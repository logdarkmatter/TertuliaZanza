import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowDown, CheckCircle2, ChevronDown, Clock3, History, LockKeyhole, Trophy, Vote } from 'lucide-react';
import type { Group, Model } from './domain';
import { defaultElectionDurationInMinutes } from './governance';
import { PersonAvatar } from './ProfileAvatar';
import type { AccountClient } from './supabase';
import './governance.css';
import './zanzaAward.css';

type AwardCandidate = { id: string; label: string };
type AwardRound = {
  id: string;
  year: number;
  roundNumber: number;
  durationMinutes: number;
  status: 'pending' | 'open' | 'closed';
  closesAt?: string;
  closedAt?: string;
  hasSupported?: boolean;
  canWithdraw?: boolean;
  supportCount?: number;
  requiredSupport?: number;
  eligible?: boolean;
  hasVoted?: boolean;
  candidates: AwardCandidate[];
  tally?: Record<string, number>;
  outcome?: 'won' | 'tie' | 'no-votes' | 'winner-left';
  winnerId?: string;
};

export type ZanzaAwardState = { awardYear: number; model: Model; canStart: boolean; rounds: AwardRound[] };

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function ruleFor(model: Model) {
  if (model === 'assembly') return 'A votação abre com o apoio de pelo menos 51% dos membros.';
  return model === 'monarchy' ? 'O rei em funções pode abrir a votação.' : 'O presidente titular pode abrir a votação.';
}

function durationLabel(minutes: number) {
  if (minutes === 60) return '1 hora';
  return minutes % 60 === 0 && minutes > 0 ? `${minutes / 60} horas` : `${minutes} min`;
}

function roundResult(round: AwardRound) {
  if (round.winnerId) return round.candidates.find(({ id }) => id === round.winnerId)?.label ?? 'Vencedor registado';
  if (round.outcome === 'tie') return 'Empate';
  if (round.outcome === 'winner-left') return 'Candidato mais votado saiu do grupo';
  return 'Sem votos';
}

function focusAwardRound(roundId: string) {
  const entry = document.getElementById(`award-round-${roundId}`);
  for (let details = entry?.closest('details'); details; details = details.parentElement?.closest('details')) {
    details.open = true;
  }
  entry?.focus({ preventScroll: true });
  entry?.scrollIntoView({ block: 'nearest' });
}

function AwardBallot({ round, busy, onVote }: { round: AwardRound; busy: boolean; onVote: (id: string) => void }) {
  const [candidate, setCandidate] = useState('');
  return (
    <>
      {round.closesAt && <p className="gv-deadline"><Clock3 size={16} aria-hidden="true" /> Até{' '}
        <time dateTime={round.closesAt}>{dateFormat.format(new Date(round.closesAt))}</time> (Lisboa)</p>}
      {round.hasVoted ? (
        <div className="gv-ballot-receipt" role="status">
          <CheckCircle2 size={20} aria-hidden="true" />
          <div><strong>Voto anónimo registado</strong><p>Os resultados ficam disponíveis no fim.</p></div>
        </div>
      ) : round.eligible ? (
        <form className="gv-form" onSubmit={(event) => {
          event.preventDefault();
          if (candidate && !busy) onVote(candidate);
        }}>
          <fieldset className="gv-choices" disabled={busy}>
            <legend>Quem merece o Zanza de Ouro?</legend>
            <div className="gv-candidates">
              {round.candidates.map(({ id, label }) => (
                <label key={id} className="gv-choice">
                  <input type="radio" name="zanza-award-choice" value={id} required checked={candidate === id}
                    onChange={() => setCandidate(id)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className="button button--primary gv-action" disabled={!candidate || busy}>
            <LockKeyhole size={16} aria-hidden="true" /> Votar em segredo
          </button>
        </form>
      ) : <p className="gv-muted">O teu perfil entrou depois da abertura. Podes acompanhar o resultado.</p>}
    </>
  );
}

function AwardWinner({ group, round, isCurrentEdition }: { group: Group; round: AwardRound; isCurrentEdition: boolean }) {
  const winner = group.members.find(({ id }) => id === round.winnerId);
  const href = `#/groups/${encodeURIComponent(group.id)}/zanza-award?${new URLSearchParams({ notice: round.id })}`;
  return (
    <article className="gv-card award-winner">
      <div className="award-winner__identity">
        <span className="award-winner__icon"><Trophy size={24} aria-hidden="true" /></span>
        <div>
          <p>{isCurrentEdition ? 'Vencedor da edição' : 'Último vencedor'} · {round.year}</p>
          <h3>{roundResult(round)}</h3>
        </div>
        {winner && <PersonAvatar className="avatar award-winner__avatar" person={winner} />}
      </div>
      <a className="button button--quiet" href={href} onClick={(event) => {
        if (window.location.hash !== href) return;
        event.preventDefault();
        focusAwardRound(round.id);
      }}><ArrowDown size={16} aria-hidden="true" /> Ver resultado de {round.year}</a>
    </article>
  );
}

function AwardHistory({ rounds }: { rounds: AwardRound[] }) {
  const byYear = new Map<number, AwardRound[]>();
  for (const round of rounds) {
    const edition = byYear.get(round.year);
    if (edition) edition.push(round);
    else byYear.set(round.year, [round]);
  }
  return (
    <section className="gv-list award-history" aria-labelledby="award-history-heading">
      <h3 id="award-history-heading"><History size={19} aria-hidden="true" /> Histórico por ano</h3>
      {rounds.length === 0 && <p className="gv-card gv-muted">Ainda não há resultados.</p>}
      {Array.from(byYear, ([year, edition]) => {
        const winner = edition.find(({ winnerId }) => winnerId);
        return (
          <details className="gv-card gv-card--fold award-year" key={year}>
            <summary className="award-summary">
              <span><strong>{year}</strong><small>{winner ? roundResult(winner) : 'Sem vencedor apurado'}</small></span>
              <ChevronDown size={18} aria-hidden="true" />
            </summary>
            <div className="gv-fold__body award-year__rounds">
              {edition.map((round) => (
                <details key={round.id} className="gv-card gv-card--fold zanza-award__linked" id={`award-round-${round.id}`} tabIndex={-1}>
                  <summary className="award-summary">
                    <span><strong>{round.roundNumber}.ª ronda</strong><small>{roundResult(round)}</small></span>
                    <ChevronDown size={17} aria-hidden="true" />
                  </summary>
                  <div className="gv-fold__body">
                    {round.closedAt && <p className="gv-muted">Apurada a <time dateTime={round.closedAt}>
                      {dateFormat.format(new Date(round.closedAt))}</time></p>}
                    <dl className="gv-stat-list award-tally">
                      {[...round.candidates].sort((a, b) => (round.tally?.[b.id] ?? 0) - (round.tally?.[a.id] ?? 0)).map(({ id, label }) => {
                        const votes = round.tally?.[id] ?? 0;
                        return <div key={id}><dt>{label}</dt><dd>{votes} {votes === 1 ? 'voto' : 'votos'}</dd></div>;
                      })}
                    </dl>
                  </div>
                </details>
              ))}
            </div>
          </details>
        );
      })}
    </section>
  );
}

export function ZanzaAwardPanel({ group, client, noticeId }: { group: Group; client?: AccountClient; noticeId?: string }) {
  const [state, setState] = useState<ZanzaAwardState>();
  const [loadError, setLoadError] = useState(false);
  const [writeError, setWriteError] = useState('');
  const [busy, setBusy] = useState(false);
  const [duration, setDuration] = useState(String(defaultElectionDurationInMinutes));
  const loading = useRef<AbortController | null>(null);
  const args = { p_group_id: group.id };
  const active = state?.rounds.find(({ status }) => status !== 'closed');
  const past = state?.rounds.filter(({ status }) => status === 'closed') ?? [];
  const currentRound = past.find(({ year }) => year === state?.awardYear);
  const winner = past.find(({ winnerId }) => winnerId);
  const hasCurrentWinner = winner !== undefined && winner.year === state?.awardYear;
  const model = state?.model ?? group.model;
  const closesAt = active?.closesAt;
  const linkedStatus = state?.rounds.find(({ id }) => id === noticeId)?.status;
  const groupId = group.id;

  const refresh = useCallback(async () => {
    if (!client) return;
    loading.current?.abort();
    const request = new AbortController();
    loading.current = request;
    try {
      const { data, error } = await client.rpc('tz_group_zanza_awards', { p_group_id: groupId }).abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (!data || error) throw error ?? new Error('Empty award');
      setState(data);
      setLoadError(false);
    } catch {
      if (!request.signal.aborted) setLoadError(true);
    } finally {
      if (loading.current === request) loading.current = null;
    }
  }, [client, groupId]);

  useEffect(() => {
    if (!client) return;
    const check = () => {
      if (!loading.current && document.visibilityState === 'visible') void refresh();
    };
    void refresh();
    const interval = window.setInterval(check, 15_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      loading.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [client, refresh]);

  useEffect(() => {
    if (!closesAt) return;
    const wait = Date.parse(closesAt) - Date.now();
    if (wait < 0 || wait > 2_147_483_000) return;
    const timer = window.setTimeout(() => void refresh(), wait + 250);
    return () => window.clearTimeout(timer);
  }, [closesAt, refresh]);

  useEffect(() => {
    if (!noticeId || !linkedStatus) return;
    focusAwardRound(noticeId);
  }, [noticeId, linkedStatus]);

  useEffect(() => {
    if (noticeId && !loading.current) void refresh();
  }, [noticeId, refresh]);

  async function write(action: PromiseLike<{ error: { code?: string; message: string } | null }>) {
    if (busy) return;
    setBusy(true);
    setWriteError('');
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { error } = await action;
      await refresh();
      if (error) setWriteError(['22023', '42501'].includes(error.code ?? '') ? error.message : fallback);
    } catch {
      setWriteError(fallback);
    } finally {
      setBusy(false);
    }
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !state) return;
    void write(client.rpc('tz_start_zanza_award', { ...args, p_year: state.awardYear, p_duration_minutes: Number(duration) }));
  }

  return (
    <section className="gv-panel" aria-labelledby="zanza-award-heading">
      <header className="gv-heading">
        <Trophy className="zanza-award__trophy" size={25} aria-hidden="true" />
        <div><h2 id="zanza-award-heading">Zanza de Ouro</h2>
          <p>O prémio anual para quem mais se destacou no grupo.</p>
        </div>
      </header>

      {!client && <p className="gv-card gv-muted">A votação e o histórico estão disponíveis nos grupos partilhados com sessão iniciada.</p>}
      {client && !state && !loadError && <p role="status">A carregar o Zanza de Ouro…</p>}
      {loadError && <div className="gv-card">
        <p role="alert">Não foi possível carregar o Zanza de Ouro.</p>
        <button type="button" className="button button--quiet" onClick={() => void refresh()}>Tentar novamente</button>
      </div>}
      {writeError && <p className="gv-error" role="alert">{writeError}</p>}

      {client && active && <article className="gv-card gv-card--ballot zanza-award__linked award-active"
        id={`award-round-${active.id}`} tabIndex={-1}>
        <div className="award-active__heading">
          <h3><Vote size={20} aria-hidden="true" /> Zanza de Ouro {active.year}</h3>
          <span className="gv-tag gv-tag--active">{active.status === 'open' ? 'Votação em curso' : 'A recolher apoios'}</span>
        </div>
        {active.status === 'pending' && <>
          <p className="gv-muted">{ruleFor(model)}</p>
          <p>{active.supportCount} de {active.requiredSupport} apoios necessários para abrir a votação.</p>
          <p className="gv-muted">Duração da votação após a abertura: {durationLabel(active.durationMinutes)}.</p>
          <progress aria-label="Apoios necessários" value={active.supportCount} max={active.requiredSupport} />
          {active.hasSupported && <p className="gv-message">Já apoiaste esta proposta.</p>}
          <div className="gv-actions">
            {!active.hasSupported && <button className="button button--primary" type="button" disabled={busy}
              onClick={() => void write(client.rpc('tz_support_zanza_award', { ...args, p_round_id: active.id }))}>Apoiar abertura</button>}
            {active.canWithdraw && <button className="button button--quiet" type="button" disabled={busy}
              onClick={() => void write(client.rpc('tz_withdraw_zanza_award', { ...args, p_round_id: active.id }))}>Retirar proposta</button>}
          </div>
        </>}
        {active.status === 'open' && <>
          <p className="gv-muted">{active.roundNumber}.ª ronda · Um voto anónimo por membro elegível</p>
          <AwardBallot key={active.id} round={active} busy={busy}
            onVote={(id) => void write(client.rpc('tz_vote_zanza_award', { ...args, p_round_id: active.id, p_candidate_id: id }))} />
        </>}
      </article>}
      {winner && <AwardWinner group={group} round={winner} isCurrentEdition={hasCurrentWinner} />}
      {client && state && !active && !hasCurrentWinner && (
        <article className="gv-card award-preparation">
          <div className="gv-card__heading">
            <h3>Edição de {state.awardYear}</h3>
            <p>{currentRound ? `${roundResult(currentRound)} na última ronda.` : 'Ainda não há votação aberta.'} {ruleFor(model)}</p>
          </div>
          {state.canStart && (
            <form className="gv-form" onSubmit={start}>
              <label className="gv-field gv-deadline-field">
                <span>Duração da votação (minutos)</span>
                <input type="number" min="1" max="2147483647" step="1" inputMode="numeric" required disabled={busy}
                  value={duration} onChange={(event) => setDuration(event.target.value)} />
                <small>O prazo começa quando a votação abre.</small>
              </label>
              <button type="submit" className="button button--primary gv-action" disabled={busy}>
                {model === 'assembly' ? 'Propor votação' : 'Abrir votação'}
              </button>
            </form>
          )}
        </article>
      )}
      {state && <AwardHistory rounds={past} />}
      <details className="gv-card gv-card--fold award-rules">
        <summary className="award-summary"><strong>Como funciona o prémio</strong><ChevronDown size={18} aria-hidden="true" /></summary>
        <div className="gv-fold__body award-rules__body">
          <p>Conta a presença em eventos, a participação no grupo, o espírito Zanzas e os momentos marcantes devidamente alcoólicos.</p>
          <p>O vencedor é escolhido por voto anónimo, de preferência durante um jantar oficial.</p>
          <p>O vencedor ganha prestígio durante um ano e o direito a gabar-se sem contestação.</p>
        </div>
      </details>
    </section>
  );
}
