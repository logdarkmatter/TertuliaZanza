import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, ChevronDown, Clock3, History, LockKeyhole, Plus, Scale, ShieldCheck } from 'lucide-react';
import { getGroupLeaderId } from './domain';
import type { Group } from './domain';
import type { AccountClient } from './supabase';
import './governance.css';
import './motions.css';

export type MotionKind = 'confidence' | 'censure';
export type MotionView = MotionKind | 'results';

export function getGroupMotionsHref(groupId: string, view?: MotionView, noticeId?: string): string {
  const query = new URLSearchParams();
  if (view) query.set('view', view);
  if (noticeId) query.set('notice', noticeId);
  const search = query.toString();
  return `#/groups/${encodeURIComponent(groupId)}/motions${search ? `?${search}` : ''}`;
}
type Motion = {
  id: string;
  kind: MotionKind;
  officeId: string;
  officeTitle: string;
  subjectName: string;
  reason: string;
  status: 'pending' | 'open' | 'approved' | 'rejected' | 'inconclusive' | 'no-quorum' | 'cancelled';
  closesAt?: string;
  closedAt?: string;
  supportCount?: number;
  presentCount?: number;
  requiredVotes?: number;
  effect?: 'renewed' | 'dismissed-president' | 'dismissed-council';
  nextElectionYear?: number;
  nextElectionAt?: string;
  isProposer: boolean;
  hasSupported: boolean;
  canVote: boolean;
  hasVoted?: boolean;
  yes?: number;
  no?: number;
};

export type GroupMotionsState = {
  executiveRevision: number;
  canProposeConfidence: boolean;
  nextElectionYear?: number;
  nextElectionAt?: string;
  requiredVotes: number;
  motions: Motion[];
};

type MotionActions = {
  support: (id: string) => void;
  cancel: (id: string) => void;
  open: (id: string, presentIds: string[], minutes: number) => void;
  vote: (id: string, approved: boolean) => void;
};

const names: Record<MotionKind, string> = { confidence: 'Moção de confiança', censure: 'Moção de censura' };
const motionTabs = [
  { view: 'confidence', label: 'Confiança', icon: ShieldCheck },
  { view: 'censure', label: 'Censura', icon: Scale },
  { view: 'results', label: 'Resultados', icon: History },
] as const;
const requiredCensureSupport = 2;
const outcomes: Record<Motion['status'], string> = {
  pending: 'Pendente', open: 'Em votação', approved: 'Aprovada', rejected: 'Rejeitada',
  inconclusive: 'Sem decisão', 'no-quorum': 'Sem quórum', cancelled: 'Cancelada',
};
const localDate = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function MotionHeading({ motion, status }: { motion: Motion; status: string }) {
  return (
    <div className="gv-card__heading">
      <div className="gv-card__title-row"><h3>{names[motion.kind]}</h3>
        <span className={`gv-tag${motion.status === 'open' ? ' gv-tag--active' : ''}`}>{status}</span></div>
      <p>{motion.subjectName} · {motion.officeTitle}</p>
      {motion.reason && <p className="gv-text">{motion.reason}</p>}
    </div>
  );
}

function PendingMotion({ group, motion, quorum, actions, busy, error }: {
  group: Group; motion: Motion; quorum: number; actions: MotionActions; busy: boolean; error?: string;
}) {
  const [opening, setOpening] = useState(false);
  const [present, setPresent] = useState<string[]>([]);
  const [duration, setDuration] = useState('15');
  const confirmed = present.filter((id) => group.members.some((member) => member.id === id));
  const supportCount = motion.supportCount ?? 0;
  const ready = motion.kind === 'confidence' || supportCount >= requiredCensureSupport;

  function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) actions.open(motion.id, confirmed, Number(duration));
  }

  return (
    <article className="gv-card gv-card--ballot gv-notice-target" id={`motion-${motion.id}`} tabIndex={-1}>
      <MotionHeading motion={motion} status={motion.kind === 'confidence' ? 'Pronta para abrir' : ready ? 'Apoios reunidos' : 'A recolher apoios'} />
      {motion.kind === 'censure' && <div className="motion-support">
        <p><strong>{supportCount > requiredCensureSupport ? `${supportCount} apoios · mínimo de ${requiredCensureSupport}`
          : `${supportCount} de ${requiredCensureSupport} apoios necessários`}</strong></p>
        <progress value={Math.min(supportCount, requiredCensureSupport)} max={requiredCensureSupport} aria-label="Apoios necessários para abrir a votação" />
        <p className="gv-muted">{ready ? 'O proponente já pode abrir a votação.' : 'Contam os apoios de outros membros do grupo.'}</p>
      </div>}
      <div className="gv-actions">
        {motion.kind === 'censure' && !motion.isProposer && !motion.hasSupported &&
          <button type="button" className="button button--primary" disabled={busy} onClick={() => actions.support(motion.id)}>Apoiar moção</button>}
        {motion.hasSupported && <p className="gv-message" role="status"><CheckCircle2 size={17} aria-hidden="true" /> Apoio registado</p>}
        {motion.isProposer && ready && !opening &&
          <button type="button" className="button button--primary" disabled={busy} onClick={() => setOpening(true)}>Preparar votação</button>}
        {motion.isProposer && <button type="button" className="button button--quiet" disabled={busy}
          onClick={() => actions.cancel(motion.id)}>Retirar moção</button>}
      </div>
      {motion.isProposer && ready && opening && <form className="gv-form" onSubmit={open}>
        <p>Com os membros atuais, o resultado precisa de pelo menos {quorum} votos para ter quórum.</p>
        <label className="gv-field gv-deadline-field"><span>Duração da votação (minutos)</span>
          <input type="number" value={duration} required min="1" max="2147483647" step="1" disabled={busy} autoFocus
            onChange={(event) => setDuration(event.target.value)} />
        </label>
        <details className="gv-card gv-card--fold">
          <summary className="gv-summary">Presenças físicas (opcional){confirmed.length > 0 && ` · ${confirmed.length} registadas`}</summary>
          <div className="gv-fold__body">
            <p>As presenças físicas servem apenas para estatísticas.</p>
            <fieldset className="gv-choices" disabled={busy}>
              <legend>Membros presentes</legend>
              <div className="gv-candidates">
                {group.members.map((member) => <label className="gv-choice" key={member.id}>
                  <input type="checkbox" checked={present.includes(member.id)} onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setPresent((ids) => checked ? [...ids, member.id] : ids.filter((id) => id !== member.id));
                  }} /> {member.name}
                </label>)}
              </div>
            </fieldset>
          </div>
        </details>
        <div className="gv-actions">
          <button type="submit" className="button button--primary" disabled={busy}>Abrir votação</button>
          <button type="button" className="button button--quiet" disabled={busy} onClick={() => setOpening(false)}>Fechar preparação</button>
        </div>
      </form>}
      {error && <p className="gv-error" role="alert">{error}</p>}
    </article>
  );
}

function MotionBallot({ motion, actions, busy, error }: { motion: Motion; actions: MotionActions; busy: boolean; error?: string }) {
  const [choice, setChoice] = useState<boolean>();
  return (
    <article className="gv-card gv-card--ballot motion-ballot gv-notice-target" id={`motion-${motion.id}`} tabIndex={-1}>
      <MotionHeading motion={motion} status={outcomes.open} />
      <div className="motion-ballot-info">
        {motion.closesAt && <p className="motion-deadline"><Clock3 size={16} aria-hidden="true" /> <span>Vota até <time dateTime={motion.closesAt}>
          {localDate.format(new Date(motion.closesAt))}</time> (Lisboa)</span></p>}
        {motion.requiredVotes !== undefined && <p className="gv-muted">Quórum de {motion.requiredVotes} votos online.</p>}
      </div>
      <p className="gv-muted">{motion.kind === 'confidence' ? 'A aprovação renova o mandato. A rejeição deixa a presidência vaga.'
        : 'A aprovação destitui o titular do cargo.'}</p>
      {motion.hasVoted ? <p className="gv-message" role="status"><CheckCircle2 size={18} aria-hidden="true" /> Voto registado</p> :
        motion.canVote ? <form className="gv-form" onSubmit={(event) => {
          event.preventDefault();
          if (choice !== undefined && !busy) actions.vote(motion.id, choice);
        }}>
          <fieldset className="gv-choices" disabled={busy}>
            <legend>Aprovas a moção?</legend>
            <div className="gv-candidates">
              <label className="gv-choice"><input type="radio" name={motion.id} required checked={choice === true}
                onChange={() => setChoice(true)} /> Sim</label>
              <label className="gv-choice"><input type="radio" name={motion.id} required checked={choice === false}
                onChange={() => setChoice(false)} /> Não</label>
            </div>
          </fieldset>
          <button type="submit" className="button button--primary gv-action" disabled={choice === undefined || busy}>
            <LockKeyhole size={16} aria-hidden="true" /> Votar em segredo
          </button>
        </form> : <p className="gv-muted">Entraste no grupo depois de a votação abrir. Podes acompanhar o resultado.</p>}
      {error && <p className="gv-error" role="alert">{error}</p>}
    </article>
  );
}

function MotionHistory({ motions, electionsHref, noticeId }: { motions: Motion[]; electionsHref: string; noticeId?: string }) {
  const [filter, setFilter] = useState<MotionKind | 'all'>('all');
  const visible = filter === 'all' ? motions : motions.filter(({ kind }) => kind === filter);
  const hasBothKinds = new Set(motions.map(({ kind }) => kind)).size > 1;

  return (
    <section className="gv-list" aria-labelledby="motion-results-heading">
      <header className="motion-results-heading">
        <h3 id="motion-results-heading">Resultados das moções</h3>
        {hasBothKinds && <label className="gv-field"><span>Tipo de moção</span>
          <select value={filter} onChange={(event) => setFilter(event.target.value as MotionKind | 'all')}>
            <option value="all">Todas</option><option value="confidence">Confiança</option><option value="censure">Censura</option>
          </select>
        </label>}
      </header>
      {motions.length === 0 && <p className="gv-card gv-muted">Ainda não há decisões.</p>}
      {visible.map((motion) => {
        const total = motion.yes === undefined ? undefined : motion.yes + (motion.no ?? 0);
        return (
          <details key={motion.id} id={`motion-${motion.id}`} className="gv-card motion-result gv-notice-target"
            tabIndex={-1} open={motion.id === noticeId || undefined}>
            <summary className="motion-result__summary">
              <span className="motion-result__title"><strong>{names[motion.kind]}</strong>
                <span>{motion.subjectName} · {motion.officeTitle}</span>
                {motion.closedAt && <small><time dateTime={motion.closedAt}>{localDate.format(new Date(motion.closedAt))}</time></small>}
              </span>
              <span className={`gv-tag${motion.status === 'approved' ? ' gv-tag--active' : ''}`}>{outcomes[motion.status]}</span>
              <ChevronDown size={18} aria-hidden="true" />
            </summary>
            <div className="motion-result__body gv-list">
              {motion.reason && <p className="gv-text">{motion.reason}</p>}
              {motion.yes !== undefined && <dl className="motion-tally" aria-label="Apuramento da votação">
                <div><dt>Sim</dt><dd>{motion.yes}</dd></div>
                <div><dt>Não</dt><dd>{motion.no ?? 0}</dd></div>
              </dl>}
              {total !== undefined && motion.requiredVotes !== undefined && <p className="gv-muted">
                {total} {total === 1 ? 'voto registado' : 'votos registados'} · mínimo de {motion.requiredVotes} para quórum.
              </p>}
              {motion.hasVoted && <p className="gv-message"><CheckCircle2 size={17} aria-hidden="true" /> Participaste nesta votação. A tua escolha continua secreta.</p>}
              {motion.effect === 'renewed' && <p><strong>Mandato renovado.</strong>{motion.nextElectionAt ?
                <> A eleição regular pode abrir a partir de <time dateTime={motion.nextElectionAt}>{localDate.format(new Date(motion.nextElectionAt))}</time> (Lisboa).</>
                : motion.nextElectionYear ? ` Próxima eleição regular prevista para ${motion.nextElectionYear}.` : ''}</p>}
              {motion.effect === 'dismissed-president' && <p><strong>Presidente destituído.</strong> <a className="gv-inline-link" href={electionsHref}>Ver a eleição de substituição</a></p>}
              {motion.effect === 'dismissed-council' && <p><strong>Titular destituído</strong> deste cargo do Conselho Zanza.</p>}
              {motion.presentCount !== undefined && <p className="gv-muted">Presenças físicas registadas para estatísticas · {motion.presentCount}</p>}
              {motion.status === 'cancelled' && !motion.reason && <p className="gv-muted">A moção foi encerrada sem decisão.</p>}
            </div>
          </details>
        );
      })}
    </section>
  );
}

export function GroupMotionsPanel({ group, client, refreshGroups, electionsHref, noticeId, view }: {
  group: Group; client?: AccountClient; refreshGroups: () => Promise<void>; electionsHref: string;
  noticeId?: string; view?: MotionView;
}) {
  const [state, setState] = useState<GroupMotionsState>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ id?: string; message: string }>();
  const [kind, setKind] = useState<MotionKind>();
  const [officeId, setOfficeId] = useState('');
  const [reason, setReason] = useState('');
  const officeLabelId = useId();
  const activeRequest = useRef<AbortController | null>(null);
  const groupId = group.id;
  const revision = group.executiveRevision;
  const pending = state?.motions.filter(({ status }) => status === 'pending') ?? [];
  const open = state?.motions.filter(({ status }) => status === 'open') ?? [];
  const active = [...open, ...pending];
  const closed = (state?.motions.filter(({ status }) => status !== 'pending' && status !== 'open') ?? [])
    .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));
  const linked = state?.motions.find(({ id }) => id === noticeId);
  const linkedView = linked && (linked.status === 'pending' || linked.status === 'open' ? linked.kind : 'results');
  const next = open.find((motion) => motion.canVote && !motion.hasVoted)
    ?? pending.find((motion) => motion.kind === 'censure' && !motion.hasSupported && !motion.isProposer &&
      (motion.supportCount ?? 0) < requiredCensureSupport) ?? active[0];
  const currentView = linkedView ?? view ?? kind ?? next?.kind ?? (closed.length > 0 ? 'results' : state?.canProposeConfidence ? 'confidence' : 'censure');
  const currentOpen = open.filter(({ kind }) => kind === currentView);
  const currentPending = pending.filter(({ kind }) => kind === currentView);
  const hasCurrentMotions = currentOpen.length > 0 || currentPending.length > 0;
  const deadline = Math.min(...active.map(({ closesAt }) => closesAt ? Date.parse(closesAt) : Infinity));
  const offices = group.roles.filter((role) => role.id && role.personId && (role.kind === 'president' || role.kind === 'minister') &&
    !active.some((motion) => motion.officeId === role.id));
  const president = offices.find(({ kind }) => kind === 'president');
  const selected = kind === 'confidence' ? president : offices.find(({ id }) => id === officeId);
  const canPropose = group.model === 'presidential' && currentView !== 'results' &&
    (currentView === 'confidence' ? state?.canProposeConfidence && Boolean(president) : offices.length > 0);
  const showForm = canPropose && kind === currentView;
  const args = { p_group_id: groupId };

  const refresh = useCallback(async () => {
    if (!client) return;
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    try {
      const { data, error } = await client.rpc('tz_group_motions', { p_group_id: groupId }).abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (!data || error) throw error ?? new Error('Empty motions');
      setState(data);
      setFailed(false);
      if (data.executiveRevision !== revision) await refreshGroups();
    } catch {
      if (!request.signal.aborted) setFailed(true);
    } finally {
      if (activeRequest.current === request) activeRequest.current = null;
    }
  }, [client, groupId, revision, refreshGroups]);

  useEffect(() => {
    if (!client) return;
    function check() {
      if (!activeRequest.current && document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    const interval = window.setInterval(check, 15_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      activeRequest.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [client, refresh]);

  useEffect(() => {
    const delay = deadline - Date.now();
    if (!Number.isFinite(delay) || delay < 0 || delay > 2_147_483_000) return;
    const timer = window.setTimeout(() => void refresh(), delay + 250);
    return () => window.clearTimeout(timer);
  }, [deadline, refresh]);

  useEffect(() => {
    if (!noticeId || !linkedView) return;
    const target = document.getElementById(`motion-${noticeId}`);
    if (target instanceof HTMLDetailsElement) target.open = true;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, linkedView, linked?.status]);

  async function write(action: PromiseLike<{ error: { code?: string; message: string } | null }>, id?: string) {
    if (busy) return false;
    setBusy(true);
    setError(undefined);
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { error } = await action;
      await refresh();
      if (!error) return true;
      setError({ id, message: ['22023', '42501'].includes(error.code ?? '') ? error.message : fallback });
      return false;
    } catch {
      setError({ id, message: fallback });
      return false;
    } finally {
      setBusy(false);
    }
  }

  function closeForm() {
    setKind(undefined);
    setOfficeId('');
    setReason('');
    setError(undefined);
  }

  async function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !kind || !selected?.id) return;
    const saved = await write(client.rpc('tz_propose_group_motion', {
      ...args, p_kind: kind, p_office_id: selected.id, p_reason: reason,
    }));
    if (saved) closeForm();
  }

  const actions: MotionActions | undefined = client ? {
    support: (id) => { void write(client.rpc('tz_support_group_motion', { ...args, p_motion_id: id }), id); },
    cancel: (id) => { void write(client.rpc('tz_cancel_group_motion', { ...args, p_motion_id: id }), id); },
    open: (id, ids, minutes) => { void write(client.rpc('tz_open_group_motion', {
      ...args, p_motion_id: id, p_present_ids: ids, p_duration_minutes: minutes,
    }), id); },
    vote: (id, approved) => { void write(client.rpc('tz_vote_group_motion', { ...args, p_motion_id: id, p_approved: approved }), id); },
  } : undefined;

  return (
    <section className="gv-panel" aria-labelledby="motions-heading">
      <header className="gv-heading"><Scale size={23} aria-hidden="true" /><h2 id="motions-heading">Moções</h2></header>
      <nav className="gv-section-nav" aria-label="Secções das moções">
        {motionTabs.map(({ view: tabView, label, icon: Icon }) => <a key={tabView} href={getGroupMotionsHref(groupId, tabView)}
          aria-current={currentView === tabView ? 'page' : undefined}><Icon size={17} aria-hidden="true" /> {label}</a>)}
      </nav>
      {group.model === 'presidential' && !getGroupLeaderId(group) && <p className="gv-card gv-muted">
        A presidência está vaga. <a className="gv-inline-link" href={electionsHref}>Acompanhar a eleição</a>
      </p>}
      {!client && <p className="gv-card gv-muted">As moções estão disponíveis nos grupos partilhados com sessão iniciada.</p>}
      {client && !state && !failed && <p role="status">A carregar as moções…</p>}
      {failed && <div className="gv-card"><p role="alert">Não foi possível carregar as moções.</p>
        <button type="button" className="button button--quiet" onClick={() => void refresh()}>Tentar novamente</button></div>}
      {state && actions && currentView !== 'results' && <>
        {currentOpen.length > 0 && <section className="gv-list" aria-labelledby="motions-voting-heading">
          <h3 id="motions-voting-heading">Votações em curso</h3>
          {currentOpen.map((motion) => <MotionBallot key={motion.id} motion={motion} actions={actions} busy={busy}
            error={error?.id === motion.id ? error.message : undefined} />)}
        </section>}
        {currentPending.length > 0 && <section className="gv-list" aria-labelledby="motions-pending-heading">
          <h3 id="motions-pending-heading">Propostas pendentes</h3>
          {currentPending.map((motion) => <PendingMotion key={motion.id} group={group} motion={motion} quorum={state.requiredVotes} actions={actions} busy={busy}
            error={error?.id === motion.id ? error.message : undefined} />)}
        </section>}
        {showForm && kind ? <form className="gv-card gv-form" onSubmit={propose}>
          <h3>{names[kind]}</h3>
          {kind === 'confidence' ? <p>A aprovação renova o mandato. A rejeição deixa a presidência vaga.</p> : <>
            <label className="gv-field gv-deadline-field"><span id={officeLabelId}>Cargo visado</span>
              <select aria-labelledby={officeLabelId} required disabled={busy} value={officeId} autoFocus
                onChange={(event) => setOfficeId(event.target.value)}>
                <option value="">Escolher cargo</option>
                {offices.map((role) => <option value={role.id} key={role.id}>{role.title} · {
                  group.members.find(({ id }) => id === role.personId)?.name
                }</option>)}
              </select>
            </label>
            <label className="gv-field"><span>Fundamentação</span>
              <textarea required maxLength={3000} rows={4} disabled={busy} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
          </>}
          {error && !error.id && <p className="gv-error" role="alert">{error.message}</p>}
          <div className="gv-actions">
            <button type="submit" className="button button--primary" autoFocus={kind === 'confidence'}
              disabled={busy || !selected || (kind === 'censure' && !reason.trim())}>Registar moção</button>
            <button type="button" className="button button--quiet" disabled={busy} onClick={closeForm}>Cancelar</button>
          </div>
        </form> : (canPropose || !hasCurrentMotions) && <section className="gv-card motion-guide" aria-labelledby="motion-guide-heading">
          <div className="gv-card__heading">
            <h3 id="motion-guide-heading">{hasCurrentMotions ? 'Nova moção' : names[currentView]}</h3>
            {currentView === 'confidence' ? <p>O presidente em funções pode pedir que o grupo renove a confiança no seu mandato.</p>
              : <p>A censura pode destituir um titular. Precisa do apoio de dois outros membros para ir a voto.</p>}
            {!hasCurrentMotions && !canPropose && <p>Não há moções deste tipo em curso.</p>}
          </div>
          {canPropose && <button type="button" className="button button--primary gv-action" disabled={busy} onClick={() => setKind(currentView)}>
            <Plus size={17} aria-hidden="true" /> Propor {names[currentView].toLocaleLowerCase('pt-PT')}
          </button>}
        </section>}
        {currentView === 'confidence' && (state.nextElectionAt || state.nextElectionYear) &&
          <p className="gv-card gv-muted">{state.nextElectionAt ? <>A eleição presidencial regular pode abrir a partir de{' '}
            <time dateTime={state.nextElectionAt}>{localDate.format(new Date(state.nextElectionAt))}</time> (Lisboa).</>
            : `Próxima eleição presidencial regular prevista para ${state.nextElectionYear}.`}</p>}
      </>}
      {state && currentView === 'results' && <MotionHistory key={noticeId ?? 'results'} motions={closed} electionsHref={electionsHref} noticeId={noticeId} />}
    </section>
  );
}
