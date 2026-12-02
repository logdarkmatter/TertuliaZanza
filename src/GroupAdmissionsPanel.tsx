import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { CheckCircle2, Clock3, UserRoundPlus, XCircle } from 'lucide-react';
import { decideAdmission, getAdmissionProgress, getApplicantRequest, requiresAdmissionApproval, voteOnAdmission } from './admissions';
import type { AdmissionRequest } from './admissions';
import { getGroupLeaderId, isGroupMember } from './domain';
import type { Group, GroupFeatureProps } from './domain';
import { AvatarInitials } from './ProfileAvatar';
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

function PendingRequest({ group, actor, onUpdate, request, onVote, onDecide }: GroupFeatureProps & HostedAdmissionActions & { request: AdmissionRequest }) {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const { yes, no, required, total } = getAdmissionProgress(group, request);
  const readyForDecision = yes >= required;
  const isLeader = getGroupLeaderId(group) === actor.id;
  const recordedVote = request.votes[actor.id];
  const title = leaderTitle(group);

  async function submit(action: () => string | undefined | Promise<string | undefined>) {
    if (pending) return;
    setError(undefined);
    setPending(true);
    try {
      setError(await action());
    } catch {
      setError('Não foi possível guardar a alteração. Tenta novamente.');
    } finally {
      setPending(false);
    }
  }

  function recordVote(vote: 'yes' | 'no') {
    void submit(() => onVote ? onVote(request.id, vote) :
      onUpdate((current) => voteOnAdmission(current, actor.id, request.id, vote), 'Voto registado.'));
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
          <span className="avatar avatar--profile" style={{ backgroundColor: request.applicant.color }} aria-hidden="true">
            <AvatarInitials initials={request.applicant.initials} />
          </span>
          <div>
            <h3>{request.applicant.name}</h3>
            <p>Pedido em <RequestTime value={request.requestedAt} /></p>
          </div>
        </div>
        <span className="admission-badge">{readyForDecision ? `Decisão do ${title}` : 'A recolher votos'}</span>
      </header>

      <div className="admission-request__progress" aria-live="polite">
        <p><strong>{yes} de {required} votos a favor necessários</strong> · {total} {total === 1 ? 'membro' : 'membros'}</p>
        <progress value={Math.min(yes, required)} max={Math.max(1, required)} aria-label="Votos a favor para a decisão final" />
        <p>{no} {no === 1 ? 'voto contra' : 'votos contra'}</p>
      </div>

      <div className="admission-request__actions" role="group" aria-label={`Votar no pedido de ${request.applicant.name}`}>
        <button type="button" className={`button ${recordedVote === 'yes' ? 'button--primary' : 'button--quiet'}`}
          disabled={pending} aria-pressed={recordedVote === 'yes'} onClick={() => recordVote('yes')}>Votar sim</button>
        <button type="button" className={`button ${recordedVote === 'no' ? 'button--primary' : 'button--quiet'}`}
          disabled={pending} aria-pressed={recordedVote === 'no'} onClick={() => recordVote('no')}>Votar não</button>
      </div>

      {readyForDecision && (
        <div className="admission-request__decision">
          {isLeader ? (
            <>
              <p>O pedido já tem o apoio necessário. A decisão final é tua.</p>
              <div className="admission-request__actions" role="group" aria-label={`Decisão final para ${request.applicant.name}`}>
                <button type="button" className="button button--primary" disabled={pending} onClick={() => finish(true)}>Aprovar entrada</button>
                <button type="button" className="button button--quiet" disabled={pending} onClick={() => finish(false)}>Rejeitar entrada</button>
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
  const requests = group.admissionRequests ?? [];
  const linkedStatus = requests.find(({ id }) => id === noticeId)?.status;
  useEffect(() => {
    if (!noticeId || !linkedStatus) return;
    const linked = document.getElementById(`admission-${noticeId}`);
    linked?.focus({ preventScroll: true });
    linked?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, linkedStatus]);

  if (group.archived || !isGroupMember(group, actor.id)) return null;
  if (group.visibility === 'public') return invitation ?? null;

  const requiresApproval = requiresAdmissionApproval(group);
  const pending = requests.filter((request) => request.status === 'pending');
  const resolved = requests.filter((request) => request.status !== 'pending');

  return (
    <div className="admission-panel">
      {invitation}
      <section className="admission-panel__requests" aria-labelledby="admission-requests-title">
        <header className="admission-panel__heading">
          <span className="admission-panel__icon"><UserRoundPlus size={21} aria-hidden="true" /></span>
          <div>
            <h2 id="admission-requests-title">Pedidos de entrada</h2>
            {requiresApproval ? (
              <p>O pedido precisa de votos a favor de pelo menos 51% dos membros. Depois, o {leaderTitle(group)} em funções toma a decisão final.</p>
            ) : <p>Quem tiver o código de convite pode aderir diretamente.</p>}
          </div>
        </header>

        {requiresApproval && onRefresh && <button type="button" className="button button--quiet" onClick={() => void onRefresh()}>
          Atualizar pedidos
        </button>}
        {requiresApproval && (pending.length ? pending.map((request) => (
          <PendingRequest key={`${request.id}:${actor.id}`} group={group} actor={actor} onUpdate={onUpdate} request={request}
            onVote={onVote} onDecide={onDecide} />
        )) : <p className="admission-empty">Ainda não há pedidos por decidir.</p>)}

        {resolved.length > 0 && (
          <details className="admission-decisions" open={resolved.some(({ id }) => id === noticeId) || undefined}>
            <summary>Pedidos decididos <span>{resolved.length}</span></summary>
            <ul aria-label="Pedidos decididos">
              {resolved.map((request) => (
                <li key={request.id} id={`admission-${request.id}`} tabIndex={-1} className="admission-notice-target">
                  <div>
                    <strong>{request.applicant.name}</strong>
                    <p><RequestTime value={request.resolvedAt ?? request.requestedAt} /></p>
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
      <section className="admission-applicant__card" aria-labelledby="admission-applicant-title">
        <span className="admission-panel__icon"><Icon size={21} aria-hidden="true" /></span>
        <div>
          <h2 id="admission-applicant-title">{showDirect ? 'Entrada disponível' : rejected ? 'Pedido de entrada rejeitado' : accepted ? 'Pedido de entrada aprovado' : 'Pedido de entrada pendente'}</h2>
          {showDirect ? <p>Usa o código de convite para aderir ao grupo.</p> : rejected ? (
            <p>Podes fazer um novo pedido de entrada.</p>
          ) : accepted ? <p>O teu pedido de entrada foi aprovado.</p> : (
            <p>O grupo vai votar o teu pedido. Depois de reunido o apoio necessário, o {leaderTitle(group)} em funções toma a decisão final.</p>
          )}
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
