import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CheckCircle2, ChevronDown, Clock3, History, LockKeyhole, RefreshCw, UserRoundPlus, XCircle } from 'lucide-react';
import { decideAdmission, getAdmissionAction, getAdmissionProgress, getApplicantRequest, requiresAdmissionApproval, voteOnAdmission } from './admissions';
import type { AdmissionRequest } from './admissions';
import { getGroupLeaderId, isGroupMember } from './domain';
import type { Group, GroupFeatureProps } from './domain';
import { PersonAvatar } from './ProfileAvatar';
import './admissions.css';

const requestDateTime = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function RequestTime({ value }: { value: string }) {
  const date = new Date(value);
  return <time dateTime={value}>{Number.isNaN(date.getTime()) ? value : requestDateTime.format(date)}</time>;
}

function leaderTitle(group: Group) {
  return group.model === 'monarchy' ? 'rei' : 'presidente';
}

type HostedAdmissionActions = {
  onVote?: (requestId: string, value: 'yes' | 'no') => Promise<string | undefined>;
  onDecide?: (requestId: string, approved: boolean) => Promise<string | undefined>;
};

const voteLabels = { yes: 'Sim', no: 'Não' };

function PendingRequest({ group, actor, onUpdate, request, onVote, onDecide }: GroupFeatureProps & HostedAdmissionActions & { request: AdmissionRequest }) {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [choice, setChoice] = useState<'yes' | 'no'>();
  const [savedVote, setSavedVote] = useState<'yes' | 'no'>();
  const receipt = useRef<HTMLParagraphElement>(null);
  const { yes, no, required, total } = getAdmissionProgress(group, request);
  const readyForDecision = yes >= required;
  const isLeader = getGroupLeaderId(group) === actor.id;
  const recordedVote = request.votes[actor.id] ?? savedVote;
  const title = leaderTitle(group);

  useEffect(() => {
    if (savedVote) receipt.current?.focus({ preventScroll: true });
  }, [savedVote]);

  async function submit(action: () => string | undefined | Promise<string | undefined>) {
    if (pending) return false;
    setError(undefined);
    setPending(true);
    try {
      const failure = await action();
      setError(failure);
      return !failure;
    } catch {
      setError('Não foi possível guardar a alteração. Tenta novamente.');
      return false;
    } finally {
      setPending(false);
    }
  }

  async function recordVote() {
    if (!choice || recordedVote) return;
    const saved = await submit(() => onVote ? onVote(request.id, choice) :
      onUpdate((current) => voteOnAdmission(current, actor.id, request.id, choice), 'Voto registado.'));
    if (saved) setSavedVote(choice);
  }

  function finish(approved: boolean) {
    void submit(() => onDecide ? onDecide(request.id, approved) :
      onUpdate((current) => decideAdmission(current, actor.id, request.id, approved),
        approved ? 'Entrada aprovada.' : 'Pedido de entrada rejeitado.'));
  }

  return (
    <article className="admission-request admission-notice-target" id={`admission-${request.id}`} tabIndex={-1}>
      <header className="admission-request__header">
        <div className="admission-request__person">
          <PersonAvatar className="avatar avatar--profile" person={request.applicant} />
          <div>
            <h3>{request.applicant.name}</h3>
            <p>Pedido em <RequestTime value={request.requestedAt} /></p>
          </div>
        </div>
        <span className="admission-badge" data-stage={readyForDecision ? 'decision' : 'voting'}>
          {readyForDecision ? `Aguarda o ${title}` : 'Em votação'}
        </span>
      </header>

      <div className="admission-request__progress" aria-live="polite">
        <p><strong>{yes} {yes === 1 ? 'voto a favor' : 'votos a favor'}</strong> · mínimo de {required}</p>
        <progress value={Math.min(yes, required)} max={Math.max(1, required)} aria-label="Votos a favor para a decisão final" />
        <p>{no} {no === 1 ? 'voto contra' : 'votos contra'} · {total} {total === 1 ? 'membro' : 'membros'}</p>
      </div>

      {recordedVote ? <p className="admission-request__receipt" ref={receipt} tabIndex={-1} role="status">
        <CheckCircle2 size={18} aria-hidden="true" /><span>Voto registado <strong>· {voteLabels[recordedVote]}</strong></span>
        <LockKeyhole size={15} aria-hidden="true" />
      </p> : <form className="admission-request__vote" onSubmit={(event) => { event.preventDefault(); void recordVote(); }}>
        <fieldset className="admission-request__choices" disabled={pending}>
          <legend>O teu voto</legend>
          <div className="admission-request__actions">
            {(['yes', 'no'] as const).map((value) => <label className="admission-choice" key={value}>
              <input type="radio" name={`admission-vote-${request.id}`} value={value} checked={choice === value} onChange={() => setChoice(value)} />
              {voteLabels[value]}
            </label>)}
          </div>
        </fieldset>
        <div className="admission-request__actions">
          <button type="submit" className="button button--primary" disabled={!choice || pending}>Confirmar voto</button>
          <small>O voto fica fechado após a confirmação.</small>
        </div>
      </form>}

      {readyForDecision && (
        <div className="admission-request__decision">
          {isLeader ? (
            <>
              <h4>A tua decisão final</h4>
              <p>O pedido já reuniu o apoio necessário.</p>
              <div className="admission-request__actions" role="group" aria-label={`Decisão final para ${request.applicant.name}`}>
                <button type="button" className="button button--primary" disabled={pending} onClick={() => finish(true)}>Aprovar entrada</button>
                <button type="button" className="button activity-danger" disabled={pending} onClick={() => finish(false)}>Rejeitar entrada</button>
              </div>
            </>
          ) : <p>O pedido aguarda a decisão do {title} em funções.</p>}
        </div>
      )}
      <p className="admission-request__status" role="status">{pending && 'A guardar a alteração…'}</p>
      {error && <p className="admission-error" role="alert">{error}</p>}
    </article>
  );
}

export function GroupAdmissionsPanel({ group, actor, onUpdate, invitation, onVote, onDecide, onRefresh, noticeId }:
  GroupFeatureProps & HostedAdmissionActions & { invitation?: ReactNode; onRefresh?: () => Promise<void>; noticeId?: string }) {
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const requests = group.admissionRequests ?? [];
  const requiresApproval = requiresAdmissionApproval(group);
  const visible = !group.archived && isGroupMember(group, actor.id);
  const linkedStatus = requests.find(({ id }) => id === noticeId)?.status;
  const refresh = useCallback(async (manual = false) => {
    if (refreshingRef.current || !onRefresh) return;
    refreshingRef.current = true;
    if (manual) setRefreshing(true);
    try { await onRefresh(); }
    finally {
      refreshingRef.current = false;
      if (manual) setRefreshing(false);
    }
  }, [onRefresh]);

  useEffect(() => {
    if (!onRefresh || !requiresApproval || !visible) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [onRefresh, refresh, requiresApproval, visible]);

  useEffect(() => {
    if (!noticeId && window.matchMedia('(max-width: 580px)').matches) panel.current?.scrollIntoView({ block: 'start' });
  }, [noticeId]);

  useEffect(() => {
    if (!noticeId || !linkedStatus) return;
    const linked = document.getElementById(`admission-${noticeId}`);
    const details = linked?.closest('details');
    if (details) details.open = true;
    linked?.focus({ preventScroll: true });
    linked?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, linkedStatus]);

  if (!visible) return null;
  if (group.visibility === 'public') return invitation ?? null;

  const priority = { decide: 2, vote: 1, watch: 0 };
  const pending = requests.filter((request) => request.status === 'pending').map((request) =>
    ({ request, action: getAdmissionAction(group, request, actor.id) ?? ('watch' as const) })).sort((a, b) => priority[b.action] - priority[a.action]);
  const actionCount = pending.filter(({ action }) => action !== 'watch').length;
  const resolved = requests.filter((request) => request.status !== 'pending').sort((a, b) =>
    Date.parse(b.resolvedAt ?? b.requestedAt) - Date.parse(a.resolvedAt ?? a.requestedAt));

  return (
    <div className="admission-panel" ref={panel}>
      {pending.length === 0 && invitation}
      <section className="admission-panel__requests" aria-labelledby="admission-requests-title">
        <header className="admission-panel__heading">
          <div className="admission-panel__title">
            <span className="admission-panel__icon"><UserRoundPlus size={21} aria-hidden="true" /></span>
            <div>
              <h2 id="admission-requests-title">Pedidos de entrada</h2>
              {requiresApproval ? <p>O pedido precisa do apoio de 51% dos membros e da decisão final do {leaderTitle(group)}.</p>
                : <p>Quem tiver o código de convite pode aderir diretamente.</p>}
            </div>
          </div>
          {requiresApproval && onRefresh && <button type="button" className="button button--quiet" disabled={refreshing} onClick={() => void refresh(true)}>
            <RefreshCw size={16} aria-hidden="true" /> {refreshing ? 'A atualizar…' : 'Atualizar pedidos'}
          </button>}
        </header>

        {requiresApproval && (pending.length ? <>
          <div className="admission-panel__queue" aria-live="polite">
            <h3>Em aberto <span>{pending.length}</span></h3>
            {actionCount > 0 && <span className="admission-badge" data-stage="decision">{actionCount} à tua espera</span>}
          </div>
          {pending.map(({ request }) => <PendingRequest key={`${request.id}:${actor.id}`} group={group} actor={actor} onUpdate={onUpdate}
            request={request} onVote={onVote} onDecide={onDecide} />)}
        </> : <p className="admission-empty">Ainda não há pedidos por decidir.</p>)}

        {resolved.length > 0 && (
          <details className="admission-decisions" open={resolved.some(({ id }) => id === noticeId) || undefined}>
            <summary><History size={17} aria-hidden="true" /><strong>Pedidos decididos</strong> <span>{resolved.length}</span>
              <ChevronDown size={17} className="admission-decisions__chevron" aria-hidden="true" /></summary>
            <ul aria-label="Pedidos decididos">
              {resolved.map((request) => (
                <li key={request.id} id={`admission-${request.id}`} tabIndex={-1} className="admission-notice-target">
                  <div>
                    <strong>{request.applicant.name}</strong>
                    <p><RequestTime value={request.resolvedAt ?? request.requestedAt} /></p>
                    {request.votes[actor.id] && <p>O teu voto · {voteLabels[request.votes[actor.id]]}</p>}
                  </div>
                  <span className={`admission-badge${request.status === 'rejected' ? ' admission-badge--rejected' : ''}`}>
                    {request.status === 'approved' ? 'Aprovado' : 'Rejeitado'}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      {pending.length > 0 && invitation}
    </div>
  );
}

export function AdmissionApplicantView({ group, request, onRetry, onRefresh, noticeId }: {
  group: Group; request: AdmissionRequest; onRetry: () => void; onRefresh?: () => Promise<void>; noticeId?: string;
}) {
  const direct = !requiresAdmissionApproval(group);
  const rejected = request.status === 'rejected';
  const accepted = request.status === 'approved';
  const showDirect = direct && (noticeId !== request.id || request.status === 'pending');
  const Icon = showDirect ? UserRoundPlus : rejected ? XCircle : accepted ? CheckCircle2 : Clock3;

  return (
    <div className="admission-applicant">
      <div className="page-heading"><h1>{group.name}</h1></div>
      <section className="admission-applicant__card admission-notice-target" id={`admission-${request.id}`} tabIndex={-1} aria-labelledby="admission-applicant-title">
        <span className="admission-panel__icon"><Icon size={21} aria-hidden="true" /></span>
        <div>
          <h2 id="admission-applicant-title">{showDirect ? 'Entrada disponível' : rejected ? 'Pedido de entrada rejeitado' : accepted ? 'Pedido de entrada aprovado' : 'Pedido de entrada pendente'}</h2>
          {showDirect ? <p>Usa o código de convite para aderir ao grupo.</p> : rejected ? (
            <p>Podes fazer um novo pedido de entrada.</p>
          ) : accepted ? <p>O teu pedido de entrada foi aprovado.</p> : (
            <p>O grupo vai votar o teu pedido. Depois de reunido o apoio necessário, o {leaderTitle(group)} em funções toma a decisão final.</p>
          )}
          {!showDirect && !rejected && !accepted && <ol className="admission-applicant__steps" aria-label="Progresso do pedido">
            <li data-stage="done"><CheckCircle2 size={16} aria-hidden="true" /> Pedido enviado</li>
            <li aria-current="step"><Clock3 size={16} aria-hidden="true" /> Em avaliação</li>
            <li>Decisão final</li>
          </ol>}
          {(direct || rejected) && (
            <button type="button" className="button button--primary" onClick={onRetry}>{direct ? 'Entrar no grupo' : 'Pedir entrada novamente'}</button>
          )}
        </div>
      </section>
      {onRefresh && !direct && !rejected && <button type="button" className="button button--quiet" onClick={() => void onRefresh()}>
        Atualizar pedido
      </button>}
      <a className="button button--quiet" href="#/">Voltar aos meus grupos</a>
    </div>
  );
}

export function MyAdmissionRequests({ groups, actorId }: { groups: Group[]; actorId: string }) {
  const requests = groups.flatMap((group) => {
    if (group.archived || group.visibility === 'public' || isGroupMember(group, actorId)) return [];
    const request = getApplicantRequest(group, actorId);
    return request && request.status !== 'approved' ? [{ group, request, direct: !requiresAdmissionApproval(group) }] : [];
  }).sort((first, second) => second.request.requestedAt.localeCompare(first.request.requestedAt));

  if (requests.length === 0) return null;

  return (
    <section className="home-section" aria-labelledby="my-admission-requests-title">
      <div className="section-heading"><h2 id="my-admission-requests-title">Os meus pedidos de entrada</h2></div>
      <ul className="my-admissions" aria-label="Os meus pedidos de entrada">
        {requests.map(({ group, request, direct }) => (
          <li key={group.id}>
            <a href={`#/groups/${encodeURIComponent(group.id)}`}>
              <div>
                <strong>{group.name}</strong>
                <p>Pedido em <RequestTime value={request.requestedAt} /></p>
              </div>
              <span className={`admission-badge${!direct && request.status === 'rejected' ? ' admission-badge--rejected' : ''}`}>
                {direct ? 'Entrada direta' : request.status === 'rejected' ? 'Rejeitado' : 'Pendente'}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
