import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, LockKeyhole, Scale } from 'lucide-react';
import { getGroupLeaderId } from './domain';
import type { Group } from './domain';
import type { AccountClient } from './supabase';
import './governance.css';

export type MotionKind = 'confidence' | 'censure';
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
const outcomes: Record<Motion['status'], string> = {
  pending: 'Pendente', open: 'Em votação', approved: 'Aprovada', rejected: 'Rejeitada',
  inconclusive: 'Sem decisão', 'no-quorum': 'Sem quórum', cancelled: 'Cancelada',
};
const localDate = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function MotionHeading({ motion }: { motion: Motion }) {
  return (
    <div className="gv-card__heading">
      <h3>{names[motion.kind]}</h3>
      <p>{motion.subjectName} · {motion.officeTitle}</p>
      {motion.reason && <p className="gv-text">{motion.reason}</p>}
    </div>
  );
}

function PendingMotion({ group, motion, quorum, actions, busy }: {
  group: Group; motion: Motion; quorum: number; actions: MotionActions; busy: boolean;
}) {
  const [opening, setOpening] = useState(false);
  const [present, setPresent] = useState<string[]>([]);
  const [duration, setDuration] = useState('15');
  const confirmed = present.filter((id) => group.members.some((member) => member.id === id));
  const ready = motion.kind === 'confidence' || (motion.supportCount ?? 0) >= 2;

  function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) actions.open(motion.id, confirmed, Number(duration));
  }

  return (
    <article className="gv-card gv-card--ballot gv-notice-target" id={`motion-${motion.id}`} tabIndex={-1}>
      <MotionHeading motion={motion} />
      {motion.kind === 'censure' && <p>{motion.supportCount ?? 0} de 2 apoios necessários. O proponente fica fora da contagem de apoios.</p>}
      <div className="gv-actions">
        {motion.kind === 'censure' && !motion.isProposer && !motion.hasSupported &&
          <button type="button" className="button button--primary" disabled={busy} onClick={() => actions.support(motion.id)}>Apoiar moção</button>}
        {motion.hasSupported && <p className="gv-message">Apoio registado</p>}
        {motion.isProposer && ready && !opening &&
          <button type="button" className="button button--primary" disabled={busy} onClick={() => setOpening(true)}>Preparar votação</button>}
        {motion.isProposer && <button type="button" className="button button--quiet" disabled={busy}
          onClick={() => actions.cancel(motion.id)}>Retirar moção</button>}
      </div>
      {motion.isProposer && ready && opening && <form className="gv-form" onSubmit={open}>
        <p>Com os membros atuais, o resultado precisa de pelo menos {quorum} votos para ter quórum.</p>
        <label className="gv-field gv-deadline-field"><span>Duração da votação (minutos)</span>
          <input type="number" value={duration} required min="1" max="2147483647" step="1" disabled={busy}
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
        <button type="submit" className="button button--primary gv-action" disabled={busy}>Abrir votação</button>
      </form>}
    </article>
  );
}

function MotionBallot({ motion, actions, busy }: { motion: Motion; actions: MotionActions; busy: boolean }) {
  const [choice, setChoice] = useState<boolean>();
  return (
    <article className="gv-card gv-card--ballot gv-notice-target" id={`motion-${motion.id}`} tabIndex={-1}>
      <MotionHeading motion={motion} />
      {motion.requiredVotes !== undefined && <p>Quórum de {motion.requiredVotes} votos.</p>}
      {motion.presentCount !== undefined && <p className="gv-muted">Presenças físicas registadas: {motion.presentCount}</p>}
      {motion.closesAt && <p>Votação aberta até <time dateTime={motion.closesAt}>
        {localDate.format(new Date(motion.closesAt))}</time> (Lisboa).</p>}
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
        </form> : <p className="gv-muted">O teu perfil entrou depois de a votação abrir. Podes acompanhar o resultado.</p>}
    </article>
  );
}

function MotionHistory({ motions, electionsHref, noticeId }: { motions: Motion[]; electionsHref: string; noticeId?: string }) {
  return (
    <section className="gv-list" aria-label="Histórico de moções">
      <h3>Histórico de moções</h3>
      {motions.length === 0 && <p className="gv-card gv-muted">Ainda não há decisões.</p>}
      {motions.map((motion, index) => (
        <details key={motion.id} id={`motion-${motion.id}`} className="gv-card gv-card--fold gv-notice-target"
          tabIndex={-1} open={index === 0 || motion.id === noticeId || undefined}>
          <summary className="gv-summary"><strong>{names[motion.kind]} · {motion.subjectName}</strong>
            <span>{outcomes[motion.status]}</span></summary>
          <div className="gv-fold__body">
            <p>{motion.officeTitle}
              {motion.closedAt && <> · <time dateTime={motion.closedAt}>{localDate.format(new Date(motion.closedAt))}</time></>}</p>
            {motion.reason && <p className="gv-text">{motion.reason}</p>}
            {motion.yes !== undefined && <p>{motion.yes} Sim · {motion.no ?? 0} Não</p>}
            {motion.yes !== undefined && motion.requiredVotes !== undefined && <p className="gv-muted">
              Quórum de {motion.requiredVotes} votos.
            </p>}
            {motion.presentCount !== undefined && <p className="gv-muted">Presenças físicas registadas: {motion.presentCount}</p>}
            {motion.effect === 'renewed' && <p>Mandato renovado. A eleição regular pode abrir a partir de {motion.nextElectionAt ?
              localDate.format(new Date(motion.nextElectionAt)) : motion.nextElectionYear}.</p>}
            {motion.effect === 'dismissed-president' && <p>Presidente destituído. <a className="gv-inline-link" href={electionsHref}>Ver a eleição de substituição</a></p>}
            {motion.effect === 'dismissed-council' && <p>Titular destituído deste cargo do Conselho Zanza.</p>}
          </div>
        </details>
      ))}
    </section>
  );
}

export function GroupMotionsPanel({ group, client, refreshGroups, electionsHref, noticeId }: {
  group: Group; client?: AccountClient; refreshGroups: () => Promise<void>; electionsHref: string;
  noticeId?: string;
}) {
  const [state, setState] = useState<GroupMotionsState>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<MotionKind>();
  const [officeId, setOfficeId] = useState('');
  const [reason, setReason] = useState('');
  const officeLabelId = useId();
  const activeRequest = useRef<AbortController | null>(null);
  const groupId = group.id;
  const revision = group.executiveRevision;
  const active = state?.motions.filter(({ status }) => status === 'pending' || status === 'open') ?? [];
  const closed = state?.motions.filter(({ status }) => status !== 'pending' && status !== 'open') ?? [];
  const linkedStatus = state?.motions.find(({ id }) => id === noticeId)?.status;
  const deadline = Math.min(...active.map(({ closesAt }) => closesAt ? Date.parse(closesAt) : Infinity));
  const offices = group.roles.filter((role) => role.id && role.personId && (role.kind === 'president' || role.kind === 'minister') &&
    !active.some((motion) => motion.officeId === role.id));
  const president = offices.find(({ kind }) => kind === 'president');
  const selected = kind === 'confidence' ? president : offices.find(({ id }) => id === officeId);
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
    if (!noticeId || !linkedStatus) return;
    const linked = document.getElementById(`motion-${noticeId}`);
    linked?.focus({ preventScroll: true });
    linked?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, linkedStatus]);

  async function write(action: PromiseLike<{ error: { code?: string; message: string } | null }>) {
    if (busy) return false;
    setBusy(true);
    setError('');
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { error } = await action;
      await refresh();
      if (!error) return true;
      setError(['22023', '42501'].includes(error.code ?? '') ? error.message : fallback);
      return false;
    } catch {
      setError(fallback);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !kind || !selected?.id) return;
    const saved = await write(client.rpc('tz_propose_group_motion', {
      ...args, p_kind: kind, p_office_id: selected.id, p_reason: reason,
    }));
    if (saved) {
      setKind(undefined);
      setOfficeId('');
      setReason('');
    }
  }

  const actions: MotionActions | undefined = client ? {
    support: (id) => { void write(client.rpc('tz_support_group_motion', { ...args, p_motion_id: id })); },
    cancel: (id) => { void write(client.rpc('tz_cancel_group_motion', { ...args, p_motion_id: id })); },
    open: (id, ids, minutes) => { void write(client.rpc('tz_open_group_motion', {
      ...args, p_motion_id: id, p_present_ids: ids, p_duration_minutes: minutes,
    })); },
    vote: (id, approved) => { void write(client.rpc('tz_vote_group_motion', { ...args, p_motion_id: id, p_approved: approved })); },
  } : undefined;

  return (
    <section className="gv-panel" aria-labelledby="motions-heading">
      <header className="gv-heading"><Scale size={23} aria-hidden="true" />
        <div><h2 id="motions-heading">Moções</h2>
          <p>O presidente titular pode propor uma moção de confiança. O voto é online e secreto. Para haver uma decisão, tem de votar mais de metade dos membros elegíveis.</p>
        </div>
      </header>
      {group.model === 'presidential' && !getGroupLeaderId(group) && <p className="gv-card gv-muted">
        A presidência está vaga. <a className="gv-inline-link" href={electionsHref}>Acompanhar a eleição</a>
      </p>}
      {state?.nextElectionAt ? <p className="gv-card gv-muted">A eleição presidencial regular pode abrir a partir de{' '}
        <time dateTime={state.nextElectionAt}>{localDate.format(new Date(state.nextElectionAt))}</time> (Lisboa).</p> :
        state?.nextElectionYear && <p className="gv-card gv-muted">Próxima eleição presidencial regular prevista para {state.nextElectionYear}.</p>}
      {!client && <p className="gv-card gv-muted">As moções estão disponíveis nos grupos partilhados com sessão iniciada.</p>}
      {client && !state && !failed && <p role="status">A carregar as moções…</p>}
      {failed && <div className="gv-card"><p role="alert">Não foi possível carregar as moções.</p>
        <button type="button" className="button button--quiet" onClick={() => void refresh()}>Tentar novamente</button></div>}
      {error && <p className="gv-error" role="alert">{error}</p>}
      {state?.canProposeConfidence && active.some((motion) => motion.officeId === group.roles.find(({ kind }) => kind === 'president')?.id) &&
        <p className="gv-muted">Já há uma moção em curso para a presidência.</p>}
      {state && group.model === 'presidential' && offices.length > 0 && !kind && <div className="gv-actions">
        {state.canProposeConfidence && president && <button type="button" className="button button--primary"
          disabled={busy} onClick={() => setKind('confidence')}>Propor moção de confiança</button>}
        <button type="button" className="button button--primary" disabled={busy} onClick={() => setKind('censure')}>Propor moção de censura</button>
      </div>}
      {state && kind && <form className="gv-card gv-form" onSubmit={propose}>
        <h3>{names[kind]}</h3>
        {kind === 'confidence' ? <p>Se a moção for aprovada, o mandato é renovado. Se for rejeitada, a presidência fica vaga.</p> : <>
          <p>São necessários dois apoios além do proponente. A aprovação destitui o titular do cargo selecionado.</p>
          <label className="gv-field gv-deadline-field"><span id={officeLabelId}>Cargo visado</span>
            <select aria-labelledby={officeLabelId} required disabled={busy} value={officeId}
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
        <div className="gv-actions">
          <button type="button" className="button button--quiet" disabled={busy} onClick={() => setKind(undefined)}>Cancelar</button>
          <button type="submit" className="button button--primary" disabled={busy || !selected || (kind === 'censure' && !reason.trim())}>Registar moção</button>
        </div>
      </form>}
      {state && actions && active.map((motion) => motion.status === 'pending'
        ? <PendingMotion key={motion.id} group={group} motion={motion} quorum={state.requiredVotes} actions={actions} busy={busy} />
        : <MotionBallot key={motion.id} motion={motion} actions={actions} busy={busy} />)}
      {state && <MotionHistory motions={closed} electionsHref={electionsHref} noticeId={noticeId} />}
    </section>
  );
}
