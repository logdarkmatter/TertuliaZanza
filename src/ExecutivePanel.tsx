import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { History, Landmark, Network, Plus, Trash2, Users } from 'lucide-react';
import { canAppointActingLeader, canEditExecutive, formatModel, getGroupLeaderId, getGroupOfficeLimitMessage,
  governance, isGroupMember, isPlatformAdmin, maximumGroupOffices } from './domain';
import type { Group, GroupFeatureProps, Model, Role } from './domain';
import { addOffice, appointOffice, delegateExecutive, getGovernanceState, handoverExecutive, isLeadershipRole, removeOffice } from './governance';
import type { ExecutiveSnapshot } from './governance';
import { GroupConfirmationDialog } from './GroupDialogs';
import { GroupTermSettings } from './GroupTermSettings';
import { ZanzaCouncilPanel } from './ZanzaCouncilPanel';
import type { AccountClient } from './supabase';
import { PersonAvatar } from './ProfileAvatar';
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

function ExecutiveManagement({ group, actor, onUpdate, administrator, onSaveExecutive, onHandover, onSaveTerm, motionsHref, client }: GroupFeatureProps &
  Pick<ExecutivePanelProps, 'administrator' | 'onSaveExecutive' | 'onHandover' | 'onSaveTerm' | 'motionsHref' | 'client'>) {
  const { delegateId, executiveStartedAt } = getGovernanceState(group);
  const canEdit = canEditExecutive(group, actor.id, administrator);
  const isPresidential = group.model === 'presidential';
  const electedMinistries = Boolean(client && isPresidential);
  const canDelegate = canAppointActingLeader(group, actor.id);
  const actingTitle = isPresidential ? 'Presidente interino' : 'Regente';
  const leaderId = getGroupLeaderId(group);
  const [officeName, setOfficeName] = useState('');
  const [parentRoleId, setParentRoleId] = useState('');
  const [delegate, setDelegate] = useState<string>();
  const [error, setError] = useState<string>();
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

  async function saveExecutive(edit: (current: Group) => Group, success: string) {
    if (pending) return false;
    setPending(true);
    try {
      const failure = onSaveExecutive ? await onSaveExecutive(edit(group), success) : onUpdate(edit, success);
      setError(failure);
      return !failure;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Não foi possível guardar a alteração.');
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
    const saved = await saveExecutive((current) => delegateExecutive(current, actor.id, delegateValue || undefined), `${actingTitle}: nomeação atualizada.`);
    if (saved) setDelegate(undefined);
  }

  return (
    <div className="tz-executive__stack">
      <section className="tz-executive__card" aria-labelledby="tz-executive-current">
        <div className="tz-executive__card-header">
          <div>
            <h3 id="tz-executive-current"><Network size={20} aria-hidden="true" /> Organograma atual</h3>
            <p>{governance[group.model].description}</p>
            {executiveStartedAt && <p>Composição em vigor desde <time dateTime={executiveStartedAt}>{displayDate(executiveStartedAt)}</time></p>}
          </div>
          <span className="tz-executive__model">{formatModel(group.model)}</span>
        </div>
        <Organogram group={group} model={group.model} roles={group.roles} label="Organograma do executivo atual" />
        {delegateId && <p className="tz-executive__delegate">{actingTitle}: <strong>{memberName(group, delegateId)}</strong></p>}
        {client && isPresidential && leaderId === actor.id &&
          <div className="tz-executive__actions"><a className="button button--quiet" href={motionsHref}>Moção de confiança</a></div>}
      </section>

      {onSaveTerm && <GroupTermSettings group={group} canEdit={canDelegate} onSave={onSaveTerm} />}

      {canEdit && group.model !== 'assembly' && (
        <section className="tz-executive__card tz-executive__actions" aria-labelledby="tz-executive-offices" aria-busy={pending}>
          <div>
            <h3 id="tz-executive-offices">Cargos e titulares</h3>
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
            ) : <p className="tz-executive__muted">Ainda não há cargos para nomear.</p>}
          </div>
          <form className="tz-executive__form" onSubmit={submitOffice}>
            <p className="tz-executive__muted">
              {getGroupOfficeLimitMessage(group.model)}{aboveOfficeLimit && ' Podes escolher que cargos retirar para respeitar o limite.'}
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
          </form>
          {removing && <GroupConfirmationDialog title="Remover cargo"
            description={`«${removing.role.title}» será retirado do executivo.${reassignsReports ? ' Os ministérios que lhe respondem passam a responder ao nível acima.' : ''}`}
            confirmLabel="Confirmar remoção" pendingMessage="A remover o cargo…"
            failureMessage="Não foi possível remover o cargo. Tenta novamente." icon={<Trash2 size={22} />}
            onClose={() => setOfficeToRemove(undefined)} onConfirm={confirmOfficeRemoval} />}
          {canDelegate && (
            <form className="tz-executive__form tz-executive__form--delegate" onSubmit={submitDelegate}>
              <label className="tz-executive__field">
                <span>{actingTitle}</span>
                <select value={delegateValue} disabled={pending} onChange={(event) => setDelegate(event.target.value)}>
                  <option value="">Sem nomeação</option>
                  {group.members.filter((member) => member.id !== leaderId).map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
                </select>
              </label>
              <button type="submit" className="button button--quiet" disabled={pending || delegateValue === (delegateId ?? '')}>Guardar nomeação</button>
            </form>
          )}
          {leaderId === actor.id && (
            <section className="tz-executive__form tz-executive__form--delegate" aria-label="Passagem do cargo">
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
          )}
          {error && <p className="tz-executive__error" role="alert">{error}</p>}
        </section>
      )}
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

function GovernmentRecord({ group, snapshots }: { group: Group; snapshots: ExecutiveSnapshot[] }) {
  const [last, ...earlier] = snapshots;
  const first = snapshots.at(-1)!;
  const leader = last.roles.find(isLeadershipRole);
  const historicalGroup = last.memberNames ? {
    ...group,
    members: Object.entries(last.memberNames).map(([id, name]) => ({ id, name, initials: name.slice(0, 1), color: '#d7e3ca' })),
  } : group;
  const title = last.model === 'assembly' ? 'Assembleia do grupo' : leader?.personId ? `Governo de ${memberName(historicalGroup, leader.personId)}` : 'Governo anterior';

  return (
    <article className="tz-executive__card">
      <div className="tz-executive__card-header">
        <div>
          <h4>{title}</h4>
          {last.change === 'council-term-ended' && <p>{historyLabels[last.change]}</p>}
          <p>{first.startedAt ? <><time dateTime={first.startedAt}>{displayDate(first.startedAt)}</time> – </> : 'Até '}<time dateTime={last.endedAt}>{displayDate(last.endedAt)}</time></p>
        </div>
        <div className="tz-executive__badges">
          {last.sample && <span className="tz-executive__sample">Demonstração</span>}
          <span className="tz-executive__model">{formatModel(last.model)}</span>
        </div>
      </div>
      <Organogram group={historicalGroup} model={last.model} roles={last.roles} label={`Organograma do ${title.toLocaleLowerCase('pt-PT')}`} />
      {last.delegateId && <p className="tz-executive__delegate">Gestão delegada a <strong>{memberName(historicalGroup, last.delegateId)}</strong>.</p>}
      {earlier.length > 0 && (
        <details className="tz-executive__versions">
          <summary>Composições anteriores</summary>
          {earlier.map((snapshot) => (
            <div className="tz-executive__version" key={snapshot.id}>
              <p>{historyLabels[snapshot.change]} · <time dateTime={snapshot.endedAt}>{displayDate(snapshot.endedAt)}</time></p>
              <Organogram group={group} model={snapshot.model} roles={snapshot.roles} label="Organograma da composição anterior" />
              {snapshot.delegateId && <p className="tz-executive__delegate">Gestão delegada a <strong>{memberName(group, snapshot.delegateId)}</strong>.</p>}
            </div>
          ))}
        </details>
      )}
    </article>
  );
}

function ExecutiveHistory({ group }: { group: Group }) {
  const { mandateId, history } = getGovernanceState(group);
  const governments = groupCompositions(history);
  const current = governments.find(([snapshot]) => snapshot.mandateId && snapshot.mandateId === mandateId);
  const previous = governments.filter((entries) => entries !== current);
  return (
    <div className="tz-executive__stack">
      <section className="tz-executive__stack" aria-labelledby="tz-executive-history">
        <h3 id="tz-executive-history"><History size={21} aria-hidden="true" /> Governos anteriores</h3>
        {previous.length ? previous.map((snapshots) => <GovernmentRecord key={snapshots[0].id} group={group} snapshots={snapshots} />)
          : <p className="tz-executive__card tz-executive__muted">O primeiro governo anterior aparece aqui depois de uma mudança de mandato.</p>}
      </section>
      {current && (
        <section className="tz-executive__stack" aria-labelledby="tz-executive-current-history">
          <h3 id="tz-executive-current-history">Composições anteriores do governo atual</h3>
          <GovernmentRecord group={group} snapshots={current} />
        </section>
      )}
    </div>
  );
}

export function ExecutivePanel({ section, managementHref, historyHref, councilHref, motionsHref, client, onRefreshGroup, noticeId, ...props }: ExecutivePanelProps) {
  const { group, actor, administrator = isPlatformAdmin(actor.id) } = props;
  const [history, setHistory] = useState<{ startedAt: string; history: ExecutiveSnapshot[] }>();
  const [historyError, setHistoryError] = useState(false);
  const groupId = group.id;
  const revision = group.executiveRevision;
  useEffect(() => {
    if (!client) return;
    const request = new AbortController();
    void client.rpc('tz_group_handover_history', { p_group_id: groupId }).abortSignal(request.signal).then(({ data, error }) => {
      if (request.signal.aborted) return;
      setHistory(data ?? undefined);
      setHistoryError(Boolean(error));
    });
    return () => request.abort();
  }, [client, groupId, revision]);
  if (!isGroupMember(group, actor.id) && !administrator) return null;
  const canSeeCouncil = group.model === 'presidential' && isGroupMember(group, actor.id);
  const linkedCouncilHistory = Boolean(noticeId && isGroupMember(group, actor.id));
  const currentGroup = history ? {
    ...group, governance: { ...getGovernanceState(group), executiveStartedAt: history.startedAt, history: history.history },
  } : group;

  return (
    <section className="tz-executive" aria-labelledby="tz-executive-title">
      <div className="tz-executive__heading">
        <Landmark size={24} aria-hidden="true" />
        <h2 id="tz-executive-title">Executivo</h2>
      </div>
      <nav className="tz-executive__tabs" aria-label="Secções do executivo">
        <a href={managementHref} aria-current={section === 'management' ? 'page' : undefined}>Gestão do executivo</a>
        {canSeeCouncil && <a href={councilHref} aria-current={section === 'council' ? 'page' : undefined}>Conselho Zanza</a>}
        <a href={historyHref} aria-current={section === 'history' ? 'page' : undefined}>Histórico</a>
      </nav>
      {section === 'history'
        ? historyError ? <p className="tz-executive__error" role="alert">Não foi possível carregar o histórico.</p>
          : client && !history ? <p role="status">A carregar o histórico…</p> : <ExecutiveHistory group={currentGroup} />
        : section === 'council'
          ? canSeeCouncil || linkedCouncilHistory ? <ZanzaCouncilPanel group={group} client={client} onRefreshGroup={onRefreshGroup} noticeId={noticeId} /> :
            <p className="tz-executive__muted">O Conselho Zanza está disponível nos grupos presidenciais.</p>
          : <ExecutiveManagement key={`${group.id}:${group.model}:${actor.id}`} {...props} group={currentGroup}
            client={client} motionsHref={motionsHref} />}
    </section>
  );
}
