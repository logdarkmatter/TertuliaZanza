import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, Clock3, LockKeyhole, Trophy } from 'lucide-react';
import type { Group, Model } from './domain';
import { defaultElectionDurationInMinutes } from './governance';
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

function AwardBallot({ round, busy, onVote }: { round: AwardRound; busy: boolean; onVote: (id: string) => void }) {
  const [candidate, setCandidate] = useState('');
  return (
    <>
      {round.closesAt && <p className="gv-deadline"><Clock3 size={16} aria-hidden="true" /> Até{' '}
        <time dateTime={round.closesAt}>{dateFormat.format(new Date(round.closesAt))}</time> (Lisboa)</p>}
      {round.hasVoted ? (
        <div className="gv-ballot-receipt" role="status">
          <CheckCircle2 size={20} aria-hidden="true" />
          <div><strong>Voto registado</strong><p>A tua escolha fica em segredo. As contagens aparecem no fim.</p></div>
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

function AwardHistory({ rounds, noticeId }: { rounds: AwardRound[]; noticeId?: string }) {
  return (
    <section className="gv-list" aria-labelledby="award-history-heading">
      <h3 id="award-history-heading">Histórico do Zanza de Ouro</h3>
      {rounds.length === 0 && <p className="gv-card gv-muted">Ainda não há resultados.</p>}
      {rounds.map((round, index) => (
        <details key={round.id} className="gv-card gv-card--fold zanza-award__linked" id={`award-round-${round.id}`}
          tabIndex={-1} open={index === 0 || round.id === noticeId || undefined}>
          <summary className="gv-summary">
            <strong>{round.year} · {round.roundNumber}.ª ronda</strong>
            <span>{round.winnerId ? 'Vencedor: ' : ''}{roundResult(round)}</span>
          </summary>
          <div className="gv-fold__body">
            {round.closedAt && <p className="gv-muted">Apurada a <time dateTime={round.closedAt}>
              {dateFormat.format(new Date(round.closedAt))}</time></p>}
            <dl className="gv-stat-list">
              {round.candidates.map(({ id, label }) => (
                <div key={id}><dt>{label}</dt><dd>{round.tally?.[id] ?? 0}</dd></div>
              ))}
            </dl>
          </div>
        </details>
      ))}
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
  const latest = past.find(({ year }) => year === state?.awardYear);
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
    const entry = document.getElementById(`award-round-${noticeId}`);
    entry?.focus({ preventScroll: true });
    entry?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, linkedStatus]);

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
          <p>O prémio anual para quem mais se destacou no grupo, eleito por voto secreto, de preferência num jantar oficial.</p>
        </div>
      </header>

      <div className="zanza-award__rules">
        <div className="gv-card">
          <h3>O que conta</h3>
          <ul><li>Presença em eventos</li><li>Participação ativa no grupo</li><li>Contribuição para o espírito Zanzas</li>
            <li>Momentos marcantes devidamente alcoólicos</li></ul>
        </div>
        <div className="gv-card">
          <h3>O prémio</h3>
          <ul><li>Prestígio absoluto durante um ano</li><li>Direito a gabar-se sem contestação</li></ul>
        </div>
      </div>

      {!client && <p className="gv-card gv-muted">A votação e o histórico estão disponíveis nos grupos partilhados com sessão iniciada.</p>}
      {client && !state && !loadError && <p role="status">A carregar o Zanza de Ouro…</p>}
      {loadError && <div className="gv-card">
        <p role="alert">Não foi possível carregar o Zanza de Ouro.</p>
        <button type="button" className="button button--quiet" onClick={() => void refresh()}>Tentar novamente</button>
      </div>}
      {writeError && <p className="gv-error" role="alert">{writeError}</p>}

      {client && state && <article className="gv-card gv-card--ballot zanza-award__linked"
        id={active ? `award-round-${active.id}` : undefined} tabIndex={active ? -1 : undefined}>
        <div className="gv-card__heading">
          <h3>Zanza de Ouro {active?.year ?? state.awardYear}</h3>
          {active?.status === 'open' ? <p>{active.roundNumber}.ª ronda em votação. Cada membro elegível tem um voto.</p> :
            <p>{ruleFor(model)}</p>}
        </div>
        {active?.status === 'pending' && <>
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
        {active?.status === 'open' && <AwardBallot key={active.id} round={active} busy={busy}
          onVote={(id) => void write(client.rpc('tz_vote_zanza_award', { ...args, p_round_id: active.id, p_candidate_id: id }))} />}
        {!active && latest?.winnerId && <p className="gv-message"><Trophy size={20} aria-hidden="true" /> Vencedor: {roundResult(latest)}</p>}
        {!active && !latest?.winnerId && state.canStart && (
          <form className="gv-form" onSubmit={start}>
            {latest && <p className="gv-muted">{roundResult(latest)} na última ronda. Podes abrir uma nova votação.</p>}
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
      </article>}
      {state && <AwardHistory rounds={past} noticeId={noticeId} />}
    </section>
  );
}
