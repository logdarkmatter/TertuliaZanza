import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, ChevronDown, History, Landmark, Network, Plus, Tag, Trash2, Users } from 'lucide-react';
import { canAppointActingLeader, canEditExecutive, formatGroupTermMonths, formatModel, getGroupLeaderId, getGroupOfficeLimitMessage,
  isGroupMember, isPlatformAdmin, maximumGroupOffices, maximumGroupTermMonths } from './domain';
import type { Group, GroupFeatureProps, Model, Role } from './domain';
import { addOffice, appointOffice, delegateExecutive, getGovernanceState, handoverExecutive, isLeadershipRole, removeOffice } from './governance';
import type { ExecutiveSnapshot } from './governance';
import { GroupConfirmationDialog } from './GroupDialogs';
import { GroupTermSettings } from './GroupTermSettings';
import { ZanzaCouncilPanel } from './ZanzaCouncilPanel';
import type { AccountClient } from './supabase';
import { PersonAvatar } from './ProfileAvatar';
import { profileInitials } from './accounts';
import { PresidentialNickname, usePresidentialNicknames } from './PresidentialNickname';
import type { PresidentialNicknameRound } from './PresidentialNickname';
import './executive.css';

type ExecutivePanelProps = GroupFeatureProps & {
  section: 'management' | 'history' | 'council';
  managementHref: string;
  historyHref: string;
  councilHref: string;
  motionsHref: string;
  noticeId?: string;
  onRefreshGroup?: () => Promise<void>;
  administrator?: boolean;
  onSaveExecutive?: (group: Group, success?: string) => Promise<string | undefined>;
  onHandover?: (successorId: string) => Promise<string | undefined>;
  onSaveTerm?: (months: number) => Promise<string | undefined>;
  client?: AccountClient;
};

type OfficeBranch = { role: Role; index: number; children: OfficeBranch[] };

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});
const historicalDateFormat = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'medium', timeZone: 'Europe/Lisbon' });

const historyLabels: Record<ExecutiveSnapshot['change'], string> = {
  'leadership-election': 'Eleição de titular',
  'model-election': 'Mudança de modelo',
  appointment: 'Alteração de titular',
  'new-office': 'Criação de cargo',
  'remove-office': 'Remoção de cargo',
  delegation: 'Alteração da delegação',
  handover: 'Passagem do cargo',
  'confidence-removal': 'Destituição após moção de confiança',
  'censure-removal': 'Destituição após moção de censura',
  'council-term-ended': 'Fim do mandato do Conselho',
  'historical-record': 'Mandato registado no histórico',
};

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

function memberName(group: Group, personId: string | undefined) {
  if (!personId) return 'Por preencher';
  return group.members.find((member) => member.id === personId)?.name ?? 'Antigo membro';
}

function makeOfficeTree(roles: Role[]): OfficeBranch[] {
  const nodes: OfficeBranch[] = roles.map((role, index) => ({ role, index, children: [] }));
  const byId = new Map(nodes.flatMap((node) => node.role.id ? [[node.role.id, node] as const] : []));
  const leader = nodes.find((node) => isLeadershipRole(node.role));

  function parentOf(node: OfficeBranch) {
    if (isLeadershipRole(node.role)) return undefined;
    return (node.role.parentRoleId && byId.get(node.role.parentRoleId)) || leader;
  }

  const roots: OfficeBranch[] = [];
  for (const node of nodes) {
    const parent = parentOf(node);
    const seen = new Set([node.index]);
    let ancestor = parent;
    while (ancestor && !seen.has(ancestor.index)) {
      seen.add(ancestor.index);
      ancestor = parentOf(ancestor);
    }
    if (parent && !ancestor) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

function ChartBranch({ group, node, depth }: { group: Group; node: OfficeBranch; depth: number }) {
  const { role, children } = node;
  const leader = isLeadershipRole(role);
  const person = group.members.find((member) => member.id === role.personId);
  return (
    <li className="tz-org__branch">
      <div className={`tz-org__node${leader ? ' tz-org__node--leader' : ''}`}>
        {person && <PersonAvatar person={person} />}
        <div>
          <strong>{role.title}</strong>
          <span>{memberName(group, role.personId)}</span>
        </div>
      </div>
      {children.length > 0 && (
        <ul role="list" className={`tz-org__children${depth === 0 && leader && children.length <= 4 ? ' tz-org__children--branches' : ''}${depth >= 4 ? ' tz-org__children--compact' : ''}`}>
          {children.map((child) => <ChartBranch key={child.index} group={group} node={child} depth={depth + 1} />)}
        </ul>
      )}
    </li>
  );
}

function Organogram({ group, model, roles, label }: { group: Group; model: Model; roles: Role[]; label: string }) {
  if (model === 'assembly') {
    return (
      <div className="tz-org__node tz-org__node--leader" aria-label={label}>
        <Users size={20} aria-hidden="true" />
        <div><strong>Assembleia do grupo</strong><span>Gestão pelos membros</span></div>
      </div>
    );
  }
  const roots = makeOfficeTree(roles);
  if (!roots.length) return <p className="tz-executive__muted">Ainda não há cargos registados.</p>;
  return (
    <ul className="tz-org" role="list" aria-label={label}>
      {roots.map((node) => <ChartBranch key={node.index} group={group} node={node} depth={0} />)}
    </ul>
  );
}

function managementLabel(group: Group) {
  return group.model === 'presidential' ? 'ministério' : 'lugar de conselheiro';
}

function ExecutiveManagement({ group, actor, onUpdate, administrator, onSaveExecutive, onHandover, onSaveTerm, motionsHref, councilHref, client }: GroupFeatureProps &
  Pick<ExecutivePanelProps, 'administrator' | 'onSaveExecutive' | 'onHandover' | 'onSaveTerm' | 'motionsHref' | 'councilHref' | 'client'>) {
  const { delegateId, executiveStartedAt } = getGovernanceState(group);
  const canEdit = canEditExecutive(group, actor.id, administrator);
  const isPresidential = group.model === 'presidential';
  const electedMinistries = Boolean(client && isPresidential);
  const canDelegate = canAppointActingLeader(group, actor.id);
  const actingTitle = isPresidential ? 'Presidente interino' : 'Regente';
  const leaderId = getGroupLeaderId(group);
  const delegatePerson = group.members.find(({ id }) => id === delegateId);
  const [officeName, setOfficeName] = useState('');
  const [parentRoleId, setParentRoleId] = useState('');
  const [delegate, setDelegate] = useState<string>();
  const [error, setError] = useState<{ area: 'office' | 'delegate'; message: string }>();
  const [pending, setPending] = useState(false);
  const [successorId, setSuccessorId] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [officeToRemove, setOfficeToRemove] = useState<string | number>();
  const otherMembers = group.members.filter((member) => member.id !== actor.id);
  const successor = otherMembers.find((member) => member.id === successorId);
  const handoverTitle = isPresidential ? 'Passar a presidência' : 'Passar o cargo de rei';
  const delegateValue = delegate ?? delegateId ?? '';
  const offices = group.roles.map((role, index) => ({ role, index })).filter(({ role }) => !isLeadershipRole(role));
  const atOfficeLimit = offices.length >= maximumGroupOffices;
  const aboveOfficeLimit = offices.length > maximumGroupOffices;
  const removing = offices.find(({ role, index }) => (role.id ?? index) === officeToRemove);
  const reassignsReports = Boolean(removing?.role.id && offices.some(({ role }) => role.parentRoleId === removing.role.id));
  const parentOptions = offices.filter(({ role }) => role.id);

  async function saveExecutive(edit: (current: Group) => Group, success: string, area: 'office' | 'delegate' = 'office') {
    if (pending) return false;
    setPending(true);
    setError(undefined);
    try {
      const failure = onSaveExecutive ? await onSaveExecutive(edit(group), success) : onUpdate(edit, success);
      if (failure) setError({ area, message: failure });
      return !failure;
    } catch (error) {
      setError({ area, message: error instanceof Error ? error.message : 'Não foi possível guardar a alteração.' });
      return false;
    } finally {
      setPending(false);
    }
  }

  async function submitOffice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (atOfficeLimit) return;
    const saved = await saveExecutive((current) => addOffice(current, actor.id, officeName, undefined, parentRoleId || undefined, administrator), 'Cargo criado.');
    if (saved) setOfficeName('');
  }

  async function confirmOfficeRemoval() {
    if (!removing) return;
    const { role, index } = removing;
    const saved = await saveExecutive((current) =>
      removeOffice(current, actor.id, role.id ?? index, undefined, administrator), 'Cargo removido.');
    if (!saved) return 'Não foi possível remover este cargo. Atualiza o executivo e tenta novamente.';
    setParentRoleId((id) => id === role.id ? '' : id);
    setOfficeToRemove(undefined);
  }

  async function submitDelegate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await saveExecutive((current) => delegateExecutive(current, actor.id, delegateValue || undefined), `${actingTitle}: nomeação atualizada.`, 'delegate');
    if (saved) setDelegate(undefined);
  }

  return (
    <div className="tz-executive__stack">
      <section className="tz-executive__card" aria-labelledby="tz-executive-current">
        <div className="tz-executive__card-header">
          <div>
            <h3 id="tz-executive-current"><Network size={20} aria-hidden="true" /> Organograma atual</h3>
            {executiveStartedAt && <p>Composição em vigor desde <time dateTime={executiveStartedAt}>{displayDate(executiveStartedAt)}</time></p>}
            {group.model !== 'assembly' && <p>{isPresidential ? 'Duração do mandato' : 'Duração do reinado'} · {formatGroupTermMonths(group.termMonths ?? maximumGroupTermMonths)}</p>}
          </div>
          <span className="tz-executive__model">{formatModel(group.model)}</span>
        </div>
        <Organogram group={group} model={group.model} roles={group.roles} label="Organograma do executivo atual" />
        {delegateId && <p className="tz-executive__delegate tz-executive__delegate--current">
          {delegatePerson && <PersonAvatar person={delegatePerson} />}
          <span>{actingTitle} · <strong>{memberName(group, delegateId)}</strong></span>
        </p>}
        {electedMinistries && isGroupMember(group, actor.id) && <a className="tz-executive__inline-link" href={councilHref}>
          Ver Conselho Zanza <ArrowRight size={16} aria-hidden="true" />
        </a>}
      </section>

      {canEdit && group.model !== 'assembly' && (
        <details className="tz-executive__card tz-executive__fold" aria-busy={pending}>
          <summary className="tz-executive__summary">
            <span><strong>Gerir cargos</strong><small>{offices.length} / {maximumGroupOffices} {isPresidential ? 'ministérios' : 'lugares de conselheiro'}</small></span>
            <ChevronDown size={18} aria-hidden="true" />
          </summary>
          <div className="tz-executive__actions tz-executive__fold-body">
            <div>
              <h3>{isPresidential ? 'Ministérios' : 'Cargos e titulares'}</h3>
              {offices.length ? (
                <div className="tz-executive__appointments">
                  {offices.map(({ role, index }) => (
                    <div key={role.id ?? index} className={aboveOfficeLimit ? 'tz-executive__appointment-row' : undefined}>
                      {electedMinistries ? <div className="tz-executive__field tz-executive__appointment">
                        <strong>{role.title}</strong><span>{role.personId ? memberName(group, role.personId) : 'Por preencher'}</span>
                      </div> : <label className="tz-executive__field tz-executive__appointment">
                        <span>{role.title}</span>
                        <select value={role.personId ?? ''} aria-label={`Titular de ${role.title}`} disabled={pending} onChange={(event) => {
                          const personId = event.target.value || undefined;
                          void saveExecutive((current) => appointOffice(current, actor.id, role.id ?? index, personId, undefined, administrator), 'Titular atualizado.');
                        }}>
                          <option value="">Por preencher</option>
                          {group.members.map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
                        </select>
                      </label>}
                      {aboveOfficeLimit && <button className="button button--quiet tz-executive__remove-office" type="button" disabled={pending}
                        aria-label={`Remover ${role.title}`} onClick={() => setOfficeToRemove(role.id ?? index)}>
                        <Trash2 size={17} aria-hidden="true" />
                      </button>}
                    </div>
                  ))}
                </div>
              ) : <p className="tz-executive__muted">Ainda não foram criados cargos.</p>}
              {electedMinistries && offices.length > 0 && isGroupMember(group, actor.id) &&
                <a className="tz-executive__inline-link" href={councilHref}>Nomeações e votação no Conselho <ArrowRight size={16} aria-hidden="true" /></a>}
            </div>
            {aboveOfficeLimit && <p className="tz-executive__muted">Escolhe que cargos retirar para respeitar o limite de {maximumGroupOffices}.</p>}
            {!atOfficeLimit && <form className="tz-executive__form" onSubmit={submitOffice}>
              <p className="tz-executive__muted">
                {getGroupOfficeLimitMessage(group.model)}
              </p>
              <label className="tz-executive__field">
                <span>Nome do {managementLabel(group)}</span>
                <input value={officeName} onChange={(event) => setOfficeName(event.target.value)} disabled={pending || atOfficeLimit}
                  required placeholder="Ex. Cultura" maxLength={240} />
              </label>
              {isPresidential && (
                <label className="tz-executive__field">
                  <span>Integra</span>
                  <select value={parentRoleId} disabled={pending || atOfficeLimit} onChange={(event) => setParentRoleId(event.target.value)}>
                    <option value="">Presidência</option>
                    {parentOptions.map(({ role }) => <option value={role.id} key={role.id}>{role.title}</option>)}
                  </select>
                </label>
              )}
              <button type="submit" className="button button--primary" disabled={pending || atOfficeLimit}>
                <Plus size={17} aria-hidden="true" /> Adicionar {managementLabel(group)}
              </button>
            </form>}
            {removing && <GroupConfirmationDialog title="Remover cargo"
              description={`«${removing.role.title}» será retirado do executivo.${reassignsReports ? ' Os ministérios que lhe respondem passam a responder ao nível acima.' : ''}`}
              confirmLabel="Confirmar remoção" pendingMessage="A remover o cargo…"
              failureMessage="Não foi possível remover o cargo. Tenta novamente." icon={<Trash2 size={22} />}
              onClose={() => setOfficeToRemove(undefined)} onConfirm={confirmOfficeRemoval} />}
            {error?.area === 'office' && <p className="tz-executive__error" role="alert">{error.message}</p>}
          </div>
        </details>
      )}

      {canDelegate && <details className="tz-executive__card tz-executive__fold" aria-busy={pending}>
        <summary className="tz-executive__summary">
          <span><strong>Delegar funções</strong><small>{actingTitle}</small></span><ChevronDown size={18} aria-hidden="true" />
        </summary>
        <div className="tz-executive__fold-body">
          <p className="tz-executive__muted">A pessoa nomeada pode gerir o grupo enquanto a delegação estiver ativa.</p>
          <form className="tz-executive__form tz-executive__form--inline" onSubmit={submitDelegate}>
            <label className="tz-executive__field">
              <span>{actingTitle}</span>
              <select value={delegateValue} disabled={pending} onChange={(event) => setDelegate(event.target.value)}>
                <option value="">Sem nomeação</option>
                {group.members.filter((member) => member.id !== leaderId).map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
              </select>
            </label>
            <button type="submit" className="button button--quiet" disabled={pending || delegateValue === (delegateId ?? '')}>Guardar nomeação</button>
          </form>
          {error?.area === 'delegate' && <p className="tz-executive__error" role="alert">{error.message}</p>}
        </div>
      </details>}

      {onSaveTerm && canDelegate && <GroupTermSettings group={group} onSave={onSaveTerm} />}

      {canEdit && leaderId === actor.id && (
        <details className="tz-executive__card tz-executive__fold">
          <summary className="tz-executive__summary">
            <span><strong>Passagem do cargo</strong><small>Escolher um novo titular</small></span><ChevronDown size={18} aria-hidden="true" />
          </summary>
          <section className="tz-executive__form tz-executive__form--inline tz-executive__fold-body" aria-label="Passagem do cargo">
            {otherMembers.length ? (
              <>
                <label className="tz-executive__field">
                  <span>Novo titular</span>
                  <select value={successor ? successorId : ''} aria-label="Novo titular" disabled={pending} onChange={(event) => setSuccessorId(event.target.value)}>
                    <option value="">Escolhe um membro</option>
                    {otherMembers.map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
                  </select>
                </label>
                <button type="button" className="button button--quiet" disabled={pending || !successor} onClick={() => setConfirming(true)}>
                  {handoverTitle}
                </button>
              </>
            ) : <p className="tz-executive__muted">É preciso outro membro para passar o cargo.</p>}
            {confirming && successor && <GroupConfirmationDialog title={handoverTitle}
              description={`${successor.name} vai assumir o cargo. Continuas no grupo como membro e podes sair pela Visão geral.`}
              confirmLabel="Confirmar passagem do cargo" pendingMessage="A passar o cargo…"
              failureMessage="Não foi possível passar o cargo. Tenta novamente." icon={<Landmark size={22} />}
              onClose={() => setConfirming(false)}
              onConfirm={() => onHandover ? onHandover(successor.id) : onUpdate((current) => handoverExecutive(current, actor.id, successor.id), 'Cargo passado.')} />}
          </section>
        </details>
      )}
      {client && isPresidential && leaderId === actor.id &&
        <a className="tz-executive__inline-link" href={motionsHref}>Moção de confiança <ArrowRight size={16} aria-hidden="true" /></a>}
    </div>
  );
}

function groupCompositions(history: ExecutiveSnapshot[]) {
  const governments = new Map<string, ExecutiveSnapshot[]>();
  for (const snapshot of history) {
    const key = snapshot.mandateId ?? snapshot.id;
    const entries = governments.get(key);
    if (entries) entries.push(snapshot);
    else governments.set(key, [snapshot]);
  }
  return Array.from(governments.values());
}

function groupAtSnapshot(group: Group, snapshot: ExecutiveSnapshot): Group {
  if (!snapshot.memberNames) return group;
  return {
    ...group,
    members: Object.entries(snapshot.memberNames).map(([id, name]) => {
      const current = group.members.find((member) => member.id === id);
      return current ? { ...current, name } : { id, name, initials: profileInitials(name), color: '#d7e3ca' };
    }),
  };
}

function GovernmentRecord({ group, snapshots, current = false, client, round, refreshNicknames, linked }: {
  group: Group;
  snapshots: ExecutiveSnapshot[];
  current?: boolean;
  client?: AccountClient;
  round?: PresidentialNicknameRound;
  refreshNicknames?: () => Promise<void>;
  linked?: boolean;
}) {
  const [last, ...earlier] = snapshots;
  const first = snapshots.at(-1)!;
  const start = first.startedAt && Date.parse(first.startedAt) <= Date.parse(last.endedAt) ? first.startedAt : undefined;
  const leader = last.roles.find(isLeadershipRole);
  const historicalGroup = groupAtSnapshot(group, last);
  const title = last.model === 'assembly' ? 'Assembleia do grupo' : leader?.personId ? `Governo de ${memberName(historicalGroup, leader.personId)}` : 'Governo anterior';
  const nickname = round?.winner ?? last.presidentialNickname;
  const historical = last.change === 'historical-record';
  const formatMandateDate = historical ? (value: string) => historicalDateFormat.format(new Date(value)) : displayDate;
  const record = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (!linked || !round || !record.current) return;
    record.current.open = true;
    record.current.focus({ preventScroll: true });
    record.current.scrollIntoView({ block: 'nearest' });
  }, [linked, round?.handoverId]);

  return (
    <details ref={record} className="tz-executive__card tz-executive__fold tz-executive__mandate gv-notice-target"
      tabIndex={-1} id={`government-${last.id}`}>
      <summary className="tz-executive__summary">
        <span className="tz-executive__summary-copy">
          <strong>{title}</strong>
          <small>{start ? <><time dateTime={start}>{formatMandateDate(start)}</time> – </> : 'Até '}<time dateTime={last.endedAt}>{formatMandateDate(last.endedAt)}</time></small>
          {nickname && <span className="tz-executive__nickname"><Tag size={14} aria-hidden="true" /> «{nickname}»</span>}
          {round && round.phase !== 'closed' && <span className="tz-executive__nickname"><Tag size={14} aria-hidden="true" />
            {round.phase === 'nominations' ? 'Alcunha · A receber propostas' : 'Alcunha · Em votação'}
          </span>}
        </span>
        <span className="tz-executive__badges">
          {last.sample && <span className="tz-executive__sample">Demonstração</span>}
          <span className="tz-executive__model">{formatModel(last.model)}</span>
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="tz-executive__fold-body">
        {client && round && refreshNicknames && <PresidentialNickname groupId={group.id} client={client} round={round} onRefresh={refreshNicknames} />}
        <div>
          <h4>{current ? 'Última composição anterior' : 'Composição no fim do mandato'}</h4>
          <p className="tz-executive__muted">{historyLabels[last.change]}</p>
        </div>
        <Organogram group={historicalGroup} model={last.model} roles={last.roles} label={`Organograma do ${title.toLocaleLowerCase('pt-PT')}`} />
        {last.delegateId && <p className="tz-executive__delegate">Gestão delegada a <strong>{memberName(historicalGroup, last.delegateId)}</strong>.</p>}
        {earlier.length > 0 && (
          <details className="tz-executive__versions">
            <summary>Composições anteriores <span>({earlier.length})</span></summary>
            {earlier.map((snapshot) => {
              const previousGroup = groupAtSnapshot(group, snapshot);
              return <div className="tz-executive__version" key={snapshot.id}>
                <p>{historyLabels[snapshot.change]} · <time dateTime={snapshot.endedAt}>{displayDate(snapshot.endedAt)}</time></p>
                <Organogram group={previousGroup} model={snapshot.model} roles={snapshot.roles} label="Organograma da composição anterior" />
                {snapshot.delegateId && <p className="tz-executive__delegate">Gestão delegada a <strong>{memberName(previousGroup, snapshot.delegateId)}</strong>.</p>}
              </div>;
            })}
          </details>
        )}
      </div>
    </details>
  );
}

function ExecutiveHistory({ group, client, rounds, refreshNicknames, noticeId }: {
  group: Group; client?: AccountClient; rounds: PresidentialNicknameRound[]; refreshNicknames: () => Promise<void>; noticeId?: string;
}) {
  const { mandateId, history } = getGovernanceState(group);
  const governments = groupCompositions(history);
  const current = governments.find(([snapshot]) => snapshot.mandateId && snapshot.mandateId === mandateId);
  const previous = governments.filter((entries) => entries !== current);
  return (
    <div className="tz-executive__stack">
      <section className="tz-executive__stack" aria-labelledby="tz-executive-history">
        <h3 id="tz-executive-history"><History size={21} aria-hidden="true" /> Governos anteriores</h3>
        {previous.length ? previous.map((snapshots) => <GovernmentRecord key={snapshots[0].id} group={group} snapshots={snapshots}
          client={client} round={rounds.find(({ handoverId }) => handoverId === snapshots[0].id)}
          refreshNicknames={refreshNicknames} linked={noticeId === snapshots[0].id} />)
          : <p className="tz-executive__card tz-executive__muted">O primeiro governo anterior aparece aqui depois de uma mudança de mandato.</p>}
      </section>
      {current && (
        <section className="tz-executive__stack" aria-labelledby="tz-executive-current-history">
          <h3 id="tz-executive-current-history">Alterações no mandato atual</h3>
          <GovernmentRecord group={group} snapshots={current} current />
        </section>
      )}
    </div>
  );
}

export function ExecutivePanel({ section, managementHref, historyHref, councilHref, motionsHref, client, onRefreshGroup, noticeId, ...props }: ExecutivePanelProps) {
  const { group, actor, administrator = isPlatformAdmin(actor.id) } = props;
  const [history, setHistory] = useState<{ startedAt: string; history: ExecutiveSnapshot[] }>();
  const [historyError, setHistoryError] = useState(false);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const groupId = group.id;
  const revision = group.executiveRevision;
  const isMember = isGroupMember(group, actor.id);
  const nicknames = usePresidentialNicknames(client, groupId, revision, section !== 'council' && (isMember || administrator));
  const openNickname = nicknames.rounds.find(({ phase, canParticipate }) => phase !== 'closed' && canParticipate);
  useEffect(() => {
    if (!client || section === 'council') return;
    const request = new AbortController();
    void Promise.resolve(client.rpc('tz_group_handover_history', { p_group_id: groupId }).abortSignal(request.signal)).then(({ data, error }) => {
      if (request.signal.aborted) return;
      setHistory(data ?? undefined);
      setHistoryError(Boolean(error));
    }).catch(() => { if (!request.signal.aborted) setHistoryError(true); });
    return () => request.abort();
  }, [client, groupId, revision, section, historyAttempt]);
  if (!isGroupMember(group, actor.id) && !administrator) return null;
  const canSeeCouncil = group.model === 'presidential' && isGroupMember(group, actor.id);
  const linkedCouncilHistory = Boolean(noticeId && isGroupMember(group, actor.id));
  const showCouncilTab = canSeeCouncil || (section === 'council' && linkedCouncilHistory);
  const currentGroup = history ? {
    ...group, governance: { ...getGovernanceState(group), mandateId: undefined, executiveStartedAt: history.startedAt, history: history.history },
  } : group;

  return (
    <section className="tz-executive" aria-labelledby="tz-executive-title">
      <div className="tz-executive__heading">
        <Landmark size={24} aria-hidden="true" />
        <h2 id="tz-executive-title">Executivo</h2>
      </div>
      <nav className="tz-executive__tabs" aria-label="Secções do executivo" data-council={showCouncilTab || undefined}>
        <a href={managementHref} aria-current={section === 'management' ? 'page' : undefined}><Network size={17} aria-hidden="true" /> Em funções</a>
        {showCouncilTab && <a href={councilHref} aria-current={section === 'council' ? 'page' : undefined}><Users size={17} aria-hidden="true" /> Conselho Zanza</a>}
        <a href={historyHref} aria-current={section === 'history' ? 'page' : undefined}><History size={17} aria-hidden="true" /> Histórico</a>
      </nav>
      {section === 'management' && openNickname && <a className="tz-executive__inline-link"
        href={`${historyHref}?${new URLSearchParams({ notice: openNickname.handoverId })}`}>
        <Tag size={17} aria-hidden="true" /> Alcunha do mandato anterior <ArrowRight size={16} aria-hidden="true" />
      </a>}
      {section === 'history' && nicknames.failed && <div className="tz-executive__card">
        <p className="tz-executive__error" role="alert">Não foi possível carregar as alcunhas dos mandatos.</p>
        <button type="button" className="button button--quiet" onClick={() => void nicknames.refresh()}>Tentar novamente</button>
      </div>}
      {section === 'history'
        ? historyError ? <div className="tz-executive__card"><p className="tz-executive__error" role="alert">Não foi possível carregar o histórico.</p>
            <button type="button" className="button button--quiet" onClick={() => { setHistoryError(false); setHistoryAttempt((attempt) => attempt + 1); }}>
              Tentar novamente
            </button></div>
          : client && !history ? <p role="status">A carregar o histórico…</p> : <ExecutiveHistory group={currentGroup}
            client={client} rounds={nicknames.rounds} refreshNicknames={nicknames.refresh} noticeId={noticeId} />
        : section === 'council'
          ? showCouncilTab ? <ZanzaCouncilPanel group={group} client={client} onRefreshGroup={onRefreshGroup} noticeId={noticeId} managementHref={managementHref} /> :
            <p className="tz-executive__muted">O Conselho Zanza está disponível nos grupos presidenciais.</p>
          : <ExecutiveManagement key={`${group.id}:${group.model}:${actor.id}`} {...props} group={currentGroup}
            client={client} motionsHref={motionsHref} councilHref={councilHref} />}
    </section>
  );
}
