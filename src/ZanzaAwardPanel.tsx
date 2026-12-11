import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, CheckCircle2, ChevronDown, Clock3, Crown, Eye, History, LockKeyhole, Send, Trophy, Vote } from 'lucide-react';
import { getLisbonDate } from './activity';
import type { Group, Model } from './domain';
import { PersonAvatar } from './ProfileAvatar';
import type { AccountClient } from './supabase';
import './governance.css';
import './zanzaAward.css';

type Electorate = 'members' | 'councilors';
type AwardCandidate = { id: string; label: string };
type AwardRound = {
  id: string;
  year: number;
  roundNumber: number;
  status: 'pending' | 'open' | 'closed';
  model?: Model;
  electorate?: Electorate;
  openedAt?: string;
  closesAt?: string;
  closedAt?: string;
  eligible?: boolean;
  hasVoted?: boolean;
  annual?: boolean;
  candidates: AwardCandidate[];
  canViewResult?: boolean;
  tally?: Record<string, number>;
  outcome?: 'won' | 'tie' | 'no-votes' | 'winner-left';
  winnerId?: string;
  winnerName?: string;
  canPublish?: boolean;
  canDecide?: boolean;
  automaticPublicationAt?: string;
  publishedAt?: string;
  publishedByName?: string;
};

export type ZanzaAwardState = {
  awardYear: number;
  model: Model;
  isLeader?: boolean;
  opensAt?: string;
  closesAt?: string;
  rounds: AwardRound[];
};

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});
const seasonDate = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'long', timeZone: 'Europe/Lisbon' });

function orderedTally(round: AwardRound) {
  return [...round.candidates]
    .map((candidate) => ({ ...candidate, votes: round.tally?.[candidate.id] ?? 0 }))
    .sort((left, right) => right.votes - left.votes || left.label.localeCompare(right.label, 'pt'));
}

function roundResult(round: AwardRound) {
  if (round.winnerId) {
    return round.winnerName
      ?? round.candidates.find(({ id }) => id === round.winnerId)?.label
      ?? 'Vencedor registado';
  }
  if (round.outcome === 'tie') return 'Empate';
  if (round.outcome === 'winner-left') return 'Sem atribuição';
  return 'Sem votos';
}

function publicationText(round: AwardRound) {
  if (!round.publishedAt) return '';
  const when = dateFormat.format(new Date(round.publishedAt));
  return round.publishedByName
    ? `Divulgado por ${round.publishedByName} a ${when}.`
    : `Publicado automaticamente a ${when}.`;
}

function focusAwardRound(roundId: string) {
  const entry = document.getElementById(`award-round-${roundId}`);
  for (let details = entry?.closest('details'); details; details = details.parentElement?.closest('details')) {
    details.open = true;
  }
  entry?.focus({ preventScroll: true });
  entry?.scrollIntoView({ block: 'nearest' });
}

function AwardBallot({ round, model, busy, onVote }: {
  round: AwardRound;
  model: Model;
  busy: boolean;
  onVote: (id: string) => void;
}) {
  const [candidate, setCandidate] = useState('');
  const councilors = round.electorate === 'councilors';
  const roundModel = round.model ?? model;
  const tally = round.canViewResult ? orderedTally(round) : [];
  return (
    <>
      {round.closesAt && <p className="gv-deadline"><Clock3 size={16} aria-hidden="true" /> Até{' '}
        <time dateTime={round.closesAt}>{dateFormat.format(new Date(round.closesAt))}</time> (Lisboa)</p>}
      {round.annual && <p className="gv-muted">Fecha mais cedo se todos {councilors ? 'os conselheiros' : 'os membros'} votarem.</p>}
      <p className="gv-muted">{roundModel === 'assembly'
        ? 'O resultado é publicado a 1 de janeiro.'
        : roundModel === 'monarchy'
          ? 'Só o rei vê a contagem. Depois do fecho, escolhe o vencedor; se não decidir até 31 de janeiro, a 1 de fevereiro é publicado o resultado da votação.'
          : 'Só o presidente vê a contagem. Depois do fecho, divulga o resultado ao grupo até 31 de janeiro; se não o fizer, é publicado automaticamente a 1 de fevereiro.'}</p>
      {round.hasVoted ? (
        <div className="gv-ballot-receipt" role="status">
          <CheckCircle2 size={20} aria-hidden="true" />
          <div><strong>Voto anónimo registado</strong><p>{
            roundModel === 'assembly' ? 'O resultado será publicado a 1 de janeiro.'
              : roundModel === 'monarchy'
                ? 'O rei escolhe o vencedor depois do fecho. Se não decidir até 31 de janeiro, a 1 de fevereiro é publicado o resultado da votação.'
                : 'O presidente divulga o resultado depois do fecho, até 31 de janeiro. Se não o fizer, aparece a 1 de fevereiro.'
          }</p></div>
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
      ) : (
        <p className="gv-muted">{
          councilors
            ? 'Nesta edição, só os conselheiros votam. O rei escolhe o vencedor depois do fecho.'
            : 'O teu perfil não pertence ao eleitorado desta votação.'
        }</p>
      )}
      {round.canViewResult && tally.length > 0 && (
        <section className="award-private-count" aria-label="Contagem privada">
          <h4><Eye size={17} aria-hidden="true" /> Contagem {councilors ? 'dos conselheiros' : 'da votação'}</h4>
          <p className="gv-muted">Em tempo real. Só tu vês esta contagem.</p>
          <dl className="gv-stat-list award-tally">
            {tally.map(({ id, label, votes }) => (
              <div key={id}><dt>{label}</dt><dd>{votes} {votes === 1 ? 'voto' : 'votos'}</dd></div>
            ))}
          </dl>
        </section>
      )}
    </>
  );
}

function AwardPendingResult({ group, round, busy, onPublish, onDecide }: {
  group: Group;
  round: AwardRound;
  busy: boolean;
  onPublish: () => void;
  onDecide: (candidateId: string) => void;
}) {
  const [candidate, setCandidate] = useState('');
  const [confirming, setConfirming] = useState(false);
  const tally = orderedTally(round);
  const councilors = round.electorate === 'councilors';
  const automatic = round.automaticPublicationAt
    ? dateFormat.format(new Date(round.automaticPublicationAt)) : '';
  const chosen = group.members.find(({ id }) => id === candidate);

  return (
    <article className="gv-card award-pending award-leader" id={`award-round-${round.id}`} tabIndex={-1}>
      <div className="award-active__heading">
        <h3>{round.canDecide
          ? <><Crown size={20} aria-hidden="true" /> Escolhe o vencedor de {round.year}</>
          : <><Send size={20} aria-hidden="true" /> Resultado de {round.year} pronto a divulgar</>}</h3>
        <span className="gv-tag gv-tag--active">Só tu vês</span>
      </div>
      <p className="gv-muted">{round.canDecide
        ? `${councilors ? 'Os conselheiros votaram.' : 'A votação fechou.'} Podes escolher qualquer membro atual do grupo, mesmo quem não recebeu votos.`
        : 'A votação fechou. Só tu vês o resultado até o divulgares ao grupo.'}</p>
      <dl className="gv-stat-list award-tally">
        {tally.map(({ id, label, votes }) => (
          <div key={id}><dt>{label}</dt><dd>{votes} {votes === 1 ? 'voto' : 'votos'}</dd></div>
        ))}
      </dl>

      {round.canDecide ? (
        <div className="award-confirm">
          <label htmlFor={`award-decide-${round.id}`}>Vencedor</label>
          <select id={`award-decide-${round.id}`} value={candidate} disabled={busy || confirming}
            onChange={(event) => setCandidate(event.target.value)}>
            <option value="">Escolhe um membro</option>
            {group.members.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          {confirming ? (
            <div className="award-confirm__actions" role="alert">
              <p>Confirmas <strong>{chosen?.name ?? 'este membro'}</strong> como vencedor de {round.year}? A decisão publica o resultado e não pode ser anulada.</p>
              <div>
                <button type="button" className="button button--primary" disabled={busy}
                  onClick={() => onDecide(candidate)}>Confirmar e divulgar</button>
                <button type="button" className="button button--quiet" disabled={busy}
                  onClick={() => setConfirming(false)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <button type="button" className="button button--primary gv-action" disabled={!candidate || busy}
              onClick={() => setConfirming(true)}><Crown size={16} aria-hidden="true" /> Confirmar vencedor</button>
          )}
          {automatic && <p className="gv-muted">Se não escolheres até {automatic}, é publicado o resultado da votação; empates e votações sem votos ficam sem atribuição.</p>}
        </div>
      ) : (
        <div className="award-confirm">
          {confirming ? (
            <div className="award-confirm__actions" role="alert">
              <p>Confirmas a divulgação do resultado de {round.year}? O anúncio avisa todos os membros e não pode ser anulado.</p>
              <div>
                <button type="button" className="button button--primary" disabled={busy}
                  onClick={onPublish}>Confirmar divulgação</button>
                <button type="button" className="button button--quiet" disabled={busy}
                  onClick={() => setConfirming(false)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <button type="button" className="button button--primary gv-action" disabled={busy}
              onClick={() => setConfirming(true)}><Send size={16} aria-hidden="true" /> Divulgar resultado</button>
          )}
          {automatic && <p className="gv-muted">Se não divulgares até {automatic}, o resultado é publicado automaticamente.</p>}
        </div>
      )}
    </article>
  );
}

function AwardPendingNotice({ round, model }: { round: AwardRound; model: Model }) {
  const automatic = round.automaticPublicationAt
    ? dateFormat.format(new Date(round.automaticPublicationAt)) : '';
  const councilors = round.electorate === 'councilors';
  return (
    <article className="gv-card award-pending" id={`award-round-${round.id}`} tabIndex={-1}>
      <div className="award-active__heading">
        <h3><LockKeyhole size={20} aria-hidden="true" /> Votação encerrada — resultado a aguardar anúncio</h3>
        <span className="gv-tag">Edição de {round.year}</span>
      </div>
      <p className="gv-muted">{
        model === 'monarchy'
          ? `${councilors ? 'A votação dos conselheiros fechou.' : 'A votação fechou.'} O rei vai escolher o vencedor. Se não o fizer até 31 de janeiro, o resultado da votação é publicado a 1 de fevereiro${automatic ? ` (${automatic})` : ''}.`
          : model === 'presidential'
            ? `A votação fechou. O presidente vai divulgar o resultado ao grupo até 31 de janeiro. Se não o fizer, o resultado é publicado automaticamente a 1 de fevereiro${automatic ? ` (${automatic})` : ''}.`
            : 'A votação fechou. O resultado é publicado a 1 de janeiro.'
      }</p>
    </article>
  );
}

function AwardWinner({ group, round, isCurrentEdition }: { group: Group; round: AwardRound; isCurrentEdition: boolean }) {
  const winner = group.members.find(({ id }) => id === round.winnerId);
  const href = `#/groups/${encodeURIComponent(group.id)}/zanza-award?${new URLSearchParams({ notice: round.id })}`;
  return (
    <article className={`gv-card award-winner${round.winnerId ? '' : ' award-winner--none'}`}>
      <div className="award-winner__identity">
        <span className="award-winner__icon"><Trophy size={24} aria-hidden="true" /></span>
        <div>
          <p>{round.winnerId
            ? (isCurrentEdition ? 'Vencedor da edição' : 'Último vencedor')
            : 'Resultado da edição'} · {round.year}</p>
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
      {rounds.length === 0 && <p className="gv-card gv-muted">Ainda não há resultados publicados.</p>}
      {Array.from(byYear, ([year, edition]) => {
        const winner = edition.find(({ winnerId }) => winnerId);
        return (
          <details className="gv-card gv-card--fold award-year" key={year}>
            <summary className="award-summary">
              <span><strong>{year}</strong><small>{winner ? roundResult(winner) : 'Sem atribuição'}</small></span>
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
                      {orderedTally(round).map(({ id, label, votes }) => (
                        <div key={id}><dt>{label}</dt><dd>{votes} {votes === 1 ? 'voto' : 'votos'}</dd></div>
                      ))}
                    </dl>
                    {round.publishedAt && <p className="award-publication">
                      <CheckCircle2 size={17} aria-hidden="true" />
                      <span>{publicationText(round)}{
                        round.model === 'monarchy' && round.publishedByName ? ' Vencedor escolhido pelo rei.' : ''
                      }</span>
                    </p>}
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

function awardRules(model: Model, transitionalMonarchy = false) {
  if (model === 'monarchy') return [
    transitionalMonarchy
      ? 'Na edição de 2026, todos os membros votam em segredo no membro que mais se destacou. A partir de 2027, só os conselheiros votam.'
      : 'Em dezembro, os conselheiros votam em segredo no membro que mais se destacou.',
    'Depois do fecho, o rei escolhe qualquer membro do grupo como vencedor. A escolha do rei publica o resultado.',
    'Se o rei não decidir até 31 de janeiro, a 1 de fevereiro é publicado o mais votado. Empates e votações sem votos ficam sem atribuição.',
    'Antes do anúncio, só o rei vê a contagem.',
  ];
  if (model === 'presidential') return [
    'Em dezembro, todos os membros votam em segredo no membro que mais se destacou.',
    'O presidente vê a contagem em tempo real e pode divulgar o resultado ao grupo depois do fecho, até 31 de janeiro.',
    'Se o presidente não divulgar, a 1 de fevereiro o resultado aparece automaticamente e todos são avisados.',
    'Antes do anúncio, só o presidente vê a contagem e o resultado.',
  ];
  return [
    'Em dezembro, todos os membros votam em segredo no membro que mais se destacou.',
    'A votação fecha quando todos votarem ou às 23:59 de 31 de dezembro, hora de Lisboa.',
    'O resultado fica guardado e é publicado a 1 de janeiro.',
    'Antes do anúncio, ninguém vê a contagem.',
  ];
}

export function ZanzaAwardPanel({ group, client, noticeId }: { group: Group; client?: AccountClient; noticeId?: string }) {
  const [state, setState] = useState<ZanzaAwardState>();
  const [loadError, setLoadError] = useState(false);
  const [writeError, setWriteError] = useState('');
  const [busy, setBusy] = useState(false);
  const loading = useRef<AbortController | null>(null);
  const args = { p_group_id: group.id };
  const awardYear = state?.awardYear ?? Number(getLisbonDate().slice(0, 4));
  const active = state?.rounds.filter(({ status }) => status === 'open') ?? [];
  const closed = state?.rounds.filter(({ status }) => status === 'closed') ?? [];
  const published = closed.filter(({ publishedAt }) => publishedAt);
  const pending = closed.filter(({ publishedAt }) => !publishedAt);
  const currentRound = state?.rounds.find(({ year, status, annual }) =>
    year === awardYear && annual && status !== 'pending');
  const currentResult = published.find(({ year, annual }) => year === awardYear && annual);
  const latestWinner = published.find(({ winnerId, annual }) => winnerId && annual)
    ?? published.find(({ winnerId }) => winnerId);
  const featured = currentResult ?? latestWinner;
  const hasCurrentResult = featured !== undefined && featured.year === awardYear;
  const nextDeadline = [
    ...active.flatMap((round) => round.closesAt ? [round.closesAt] : []),
    ...pending.flatMap((round) => round.automaticPublicationAt ? [round.automaticPublicationAt] : []),
  ].sort()[0];
  const linkedStatus = state?.rounds.find(({ id }) => id === noticeId)?.status;
  const transitionalMonarchy = awardYear === 2026
    && (state?.model ?? group.model) === 'monarchy';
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
    if (!nextDeadline) return;
    const wait = Date.parse(nextDeadline) - Date.now();
    if (wait < 0 || wait > 2_147_483_000) return;
    const timer = window.setTimeout(() => void refresh(), wait + 250);
    return () => window.clearTimeout(timer);
  }, [nextDeadline, refresh]);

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

      {client && active.map((round) => <article className="gv-card gv-card--ballot zanza-award__linked award-active"
        key={round.id} id={`award-round-${round.id}`} tabIndex={-1}>
        <div className="award-active__heading">
          <h3><Vote size={20} aria-hidden="true" /> Zanza de Ouro {round.year}</h3>
          <span className="gv-tag gv-tag--active">Votação em curso</span>
        </div>
        <p className="gv-muted">{round.electorate === 'councilors'
          ? 'Um voto anónimo por conselheiro.' : 'Um voto anónimo por membro.'}</p>
        <AwardBallot round={round} model={state?.model ?? group.model} busy={busy}
          onVote={(id) => void write(client.rpc('tz_vote_zanza_award', { ...args, p_round_id: round.id, p_candidate_id: id }))} />
      </article>)}

      {client && pending.map((round) => round.canPublish || round.canDecide
        ? <AwardPendingResult key={round.id} group={group} round={round} busy={busy}
          onPublish={() => void write(client.rpc('tz_publish_zanza_award', { ...args, p_round_id: round.id }))}
          onDecide={(candidateId) => void write(client.rpc('tz_decide_zanza_award', {
            ...args, p_round_id: round.id, p_candidate_id: candidateId,
          }))} />
        : <AwardPendingNotice key={round.id} round={round} model={round.model ?? state?.model ?? group.model} />)}

      {featured && <AwardWinner group={group} round={featured} isCurrentEdition={hasCurrentResult} />}

      {state && !currentRound && !hasCurrentResult && (
        <article className="gv-card award-preparation">
          <div className="gv-card__heading">
            <h3>Edição de {awardYear}</h3>
            {state.opensAt && Date.parse(state.opensAt) > Date.now()
              ? <p>Abertura automática a <time dateTime={state.opensAt}>{seasonDate.format(new Date(state.opensAt))}</time>.</p>
              : <p>A votação de dezembro ainda está a ser preparada.</p>}
          </div>
        </article>
      )}

      {client && state && <AwardHistory rounds={published} />}

      <details className="gv-card gv-card--fold award-rules">
        <summary className="award-summary"><strong>Como funciona o prémio</strong><ChevronDown size={18} aria-hidden="true" /></summary>
        <div className="gv-fold__body award-rules__body">
          <p>Conta a presença em eventos, a participação no grupo, o espírito Zanzas e os momentos marcantes devidamente alcoólicos.</p>
          {awardRules(state?.model ?? group.model, transitionalMonarchy).map((rule) => <p key={rule}>{rule}</p>)}
          <p>O vencedor ganha prestígio durante um ano e o direito a gabar-se sem contestação.</p>
        </div>
      </details>
    </section>
  );
}
