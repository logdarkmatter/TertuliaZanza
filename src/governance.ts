import { canAppointActingLeader, canEditExecutive, canManageGroup, formatModel, getGroupLeaderId,
  getGroupOfficeLimitMessage, isGroupMember, maximumGroupOffices } from './domain';
import type { Group, Model, Role } from './domain';

type ElectionOption = { id: string; label: string; personId?: string };
type ElectionStatus = 'open' | 'applied' | 'rejected';

type ElectionQuestion = {
  id: string;
  purpose: 'leadership' | 'model';
  fromModel: Model;
  proposedModel?: Model;
  proposedLeaderId?: string;
  regularPresidential?: boolean;
  regularRoyal?: boolean;
  options: ElectionOption[];
};

export type Election = ElectionQuestion & {
  status: ElectionStatus;
  openedAt: string;
  closesAt?: string;
  closedAt?: string;
  supportCount?: number;
  eligibleCount?: number;
  eligibleVoterIds: string[];
  participantIds: string[];
  tally: Record<string, number>;
  winnerId?: string;
};

export type ElectionProposal = ElectionQuestion & {
  creatorId: string;
  automatic?: boolean;
  durationMinutes: number;
  supporterIds: string[];
  supportCount?: number;
  memberCount?: number;
};

type ExecutiveChange = 'leadership-election' | 'model-election' | 'appointment' | 'new-office' | 'remove-office' | 'delegation'
  | 'handover' | 'confidence-removal' | 'censure-removal' | 'council-term-ended' | 'historical-record';

export type ExecutiveSnapshot = {
  id: string;
  mandateId?: string;
  sample?: boolean;
  model: Model;
  roles: Role[];
  delegateId?: string;
  startedAt?: string;
  endedAt: string;
  change: ExecutiveChange;
  memberNames?: Record<string, string>;
  presidentialNickname?: string;
};

export type GovernanceState = {
  delegateId?: string;
  mandateId?: string;
  executiveStartedAt?: string;
  electionProposal?: ElectionProposal;
  elections: Election[];
  history: ExecutiveSnapshot[];
};

export type ElectionDraft = (
  | { purpose: 'leadership'; candidateIds: string[] }
  | { purpose: 'model'; model: Model; leaderId?: string }
) & { durationMinutes?: number };

const electionStatuses: ElectionStatus[] = ['open', 'applied', 'rejected'];
const executiveChanges: ExecutiveChange[] = ['leadership-election', 'model-election', 'appointment', 'new-office',
  'remove-office', 'delegation', 'handover', 'confidence-removal', 'censure-removal', 'council-term-ended', 'historical-record'];
const minuteInMilliseconds = 60 * 1_000;
export const defaultElectionDurationInMinutes = 24 * 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isOptionalText(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
}

function isModel(value: unknown): value is Model {
  return value === 'assembly' || value === 'monarchy' || value === 'presidential';
}

function isElectionQuestion(value: Record<string, unknown>): boolean {
  if (typeof value.id !== 'string' || !isModel(value.fromModel)) return false;
  if (value.purpose !== 'leadership' && value.purpose !== 'model') return false;
  if (value.purpose === 'model' && !isModel(value.proposedModel)) return false;
  if (!isOptionalText(value.proposedLeaderId)) return false;
  return Array.isArray(value.options) && value.options.every((option) => (
    isRecord(option) && typeof option.id === 'string' && typeof option.label === 'string' && isOptionalText(option.personId)
  ));
}

function isElection(value: unknown): value is Election {
  if (!isRecord(value) || !isElectionQuestion(value) || typeof value.openedAt !== 'string') return false;
  if (!electionStatuses.some((status) => status === value.status)) return false;
  if (!isOptionalText(value.closesAt) || !isOptionalText(value.closedAt) || !isOptionalText(value.winnerId)) return false;
  if (!isStringList(value.eligibleVoterIds) || !isStringList(value.participantIds)) return false;
  if (value.supportCount !== undefined && (typeof value.supportCount !== 'number' || !Number.isSafeInteger(value.supportCount) || value.supportCount < 1)) return false;

  return isRecord(value.tally) && Object.values(value.tally).every((count) => (
    typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
  ));
}

function isElectionProposal(value: unknown): value is ElectionProposal {
  return isRecord(value) && isElectionQuestion(value) && typeof value.creatorId === 'string'
    && typeof value.durationMinutes === 'number' && Number.isFinite(value.durationMinutes) && value.durationMinutes > 0
    && isStringList(value.supporterIds);
}

function isSnapshot(value: unknown): value is ExecutiveSnapshot {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.endedAt !== 'string' || !isModel(value.model)) return false;
  if (!isOptionalText(value.startedAt) || !isOptionalText(value.delegateId) || !isOptionalText(value.mandateId)
    || !isOptionalText(value.presidentialNickname)) return false;
  if (value.sample !== undefined && typeof value.sample !== 'boolean') return false;
  return executiveChanges.some((change) => change === value.change) && Array.isArray(value.roles) && value.roles.every((role) => (
    isRecord(role) && typeof role.title === 'string' && isOptionalText(role.personId)
  ));
}

export function isGovernanceState(value: unknown): value is GovernanceState {
  return isRecord(value) && isOptionalText(value.delegateId) && isOptionalText(value.mandateId) && isOptionalText(value.executiveStartedAt)
    && (value.electionProposal === undefined || isElectionProposal(value.electionProposal))
    && Array.isArray(value.elections) && value.elections.every(isElection)
    && Array.isArray(value.history) && value.history.every(isSnapshot);
}

export function getGovernanceState(group: Group): GovernanceState {
  const data = group.governance ?? { elections: [], history: [], executiveStartedAt: group.createdAt };
  if (data.mandateId) return data;

  let mandateId = `founding-${group.id}`;
  const history: ExecutiveSnapshot[] = [];
  for (const snapshot of [...data.history].reverse()) {
    if (snapshot.change === 'historical-record') {
      history.push({ ...snapshot, mandateId: snapshot.id });
      continue;
    }
    history.push({ ...snapshot, mandateId });
    if (startsNewMandate(snapshot.change)) mandateId = `after-${snapshot.id}`;
  }
  return { ...data, history: history.reverse(), mandateId };
}

export function getElectionDeadline(election: Election): number {
  const deadline = election.closesAt ? Date.parse(election.closesAt) : NaN;
  return Number.isFinite(deadline) ? deadline : Infinity;
}

export function getNextElectionDeadline(groups: Group[]): number | undefined {
  let next = Infinity;
  for (const group of groups) {
    if (group.archived) continue;
    for (const election of group.governance?.elections ?? []) {
      const deadline = getElectionDeadline(election);
      if (election.status === 'open' && deadline < next) next = deadline;
    }
  }
  return Number.isFinite(next) ? next : undefined;
}

function ensureManager(group: Group, actorId: string) {
  if (!canManageGroup(group, actorId)) throw new Error('Só quem gere o grupo pode fazer esta alteração.');
}

function getOpenElection(group: Group, electionId: string): Election {
  const election = getGovernanceState(group).elections.find((entry) => entry.id === electionId);
  if (!election || election.status !== 'open') throw new Error('Esta votação está encerrada ou já não está disponível.');
  return election;
}

function replaceElection(data: GovernanceState, election: Election): GovernanceState {
  return { ...data, elections: data.elections.map((entry) => entry.id === election.id ? election : entry) };
}

function leaderRole(model: Model, personId: string): Role {
  return model === 'presidential'
    ? { id: crypto.randomUUID(), kind: 'president', title: 'Presidente', personId }
    : { id: crypto.randomUUID(), kind: 'king', title: 'Rei', personId };
}

export function isLeadershipRole(role: Role): boolean {
  if (role.kind) return role.kind === 'president' || role.kind === 'king';
  return role.title === 'Presidente' || role.title === 'Rei';
}

export function getElectionSupport(group: Group, proposal?: ElectionProposal) {
  const memberIds = new Set(group.members.map(({ id }) => id));
  const memberCount = proposal?.memberCount ?? memberIds.size;
  const supportCount = proposal?.supportCount ?? new Set(proposal?.supporterIds.filter((id) => memberIds.has(id))).size;
  return { memberCount, supportCount, requiredCount: Math.ceil(memberCount * 3 / 4) };
}

function ensureElectionMember(group: Group, actorId: string) {
  if (group.archived || !isGroupMember(group, actorId)) throw new Error('Só os membros do grupo podem propor ou apoiar uma eleição.');
}

function saveElectionProposal(group: Group, proposal: ElectionProposal, now: string): Group {
  const data = getGovernanceState(group);
  const { supportCount, requiredCount } = getElectionSupport(group, proposal);
  if (supportCount < requiredCount) return { ...group, governance: { ...data, electionProposal: proposal } };

  const closesAt = new Date(Date.parse(now) + proposal.durationMinutes * minuteInMilliseconds);
  if (!Number.isFinite(closesAt.getTime())) throw new Error('Escolhe uma duração válida para a votação.');
  const election: Election = {
    id: proposal.id,
    purpose: proposal.purpose,
    fromModel: proposal.fromModel,
    proposedModel: proposal.proposedModel,
    proposedLeaderId: proposal.proposedLeaderId,
    options: proposal.options,
    status: 'open',
    openedAt: now,
    closesAt: closesAt.toISOString(),
    supportCount,
    eligibleVoterIds: [...new Set(group.members.map((member) => member.id))],
    participantIds: [],
    tally: Object.fromEntries(proposal.options.map(({ id }) => [id, 0])),
  };
  return { ...group, governance: { ...data, electionProposal: undefined, elections: [election, ...data.elections] } };
}

export function proposeElection(group: Group, actorId: string, draft: ElectionDraft, now = new Date().toISOString()): Group {
  ensureElectionMember(group, actorId);
  const data = getGovernanceState(group);
  if (data.electionProposal || data.elections.some((election) => election.status === 'open')) {
    throw new Error('Já existe uma proposta ou votação em curso.');
  }
  const proposedAt = Date.parse(now);
  const durationMinutes = draft.durationMinutes ?? defaultElectionDurationInMinutes;
  if (!Number.isSafeInteger(durationMinutes) || durationMinutes <= 0 || !Number.isFinite(new Date(proposedAt + durationMinutes * minuteInMilliseconds).getTime())) {
    throw new Error('Escolhe uma duração válida para a votação.');
  }

  let options: ElectionOption[];
  if (draft.purpose === 'leadership') {
    if (group.model === 'assembly') throw new Error('A Anarquia funciona em assembleia.');
    const candidates = [...new Set(draft.candidateIds)];
    if (candidates.length === 0) throw new Error('Escolhe pelo menos um candidato.');
    options = candidates.map((personId) => {
      const candidate = group.members.find((member) => member.id === personId);
      if (!candidate) throw new Error('Escolhe candidatos entre os membros do grupo.');
      return { id: crypto.randomUUID(), label: candidate.name, personId };
    });
    options.push({ id: 'none', label: 'Nenhum dos candidatos' });
  } else {
    if (draft.model === group.model) throw new Error('Escolhe um modelo diferente do atual.');
    if (draft.model !== 'assembly' && (!draft.leaderId || !isGroupMember(group, draft.leaderId))) {
      throw new Error('Escolhe um membro para assumir o primeiro cargo.');
    }
    options = [{ id: 'approve', label: 'A favor' }, { id: 'reject', label: 'Contra' }];
  }

  const proposal: ElectionProposal = {
    id: crypto.randomUUID(),
    purpose: draft.purpose,
    fromModel: group.model,
    proposedModel: draft.purpose === 'model' ? draft.model : undefined,
    proposedLeaderId: draft.purpose === 'model' && draft.model !== 'assembly' ? draft.leaderId : undefined,
    options,
    creatorId: actorId,
    durationMinutes,
    supporterIds: [actorId],
  };
  return saveElectionProposal(group, proposal, now);
}

export function supportElectionProposal(group: Group, actorId: string, proposalId: string, now = new Date().toISOString()): Group {
  ensureElectionMember(group, actorId);
  const proposal = getGovernanceState(group).electionProposal;
  if (!proposal || proposal.id !== proposalId) throw new Error('A proposta já não está aberta a apoios.');
  if (proposal.supporterIds.includes(actorId)) return group;
  return saveElectionProposal(group, { ...proposal, supporterIds: [...proposal.supporterIds, actorId].sort() }, now);
}

export function withdrawElectionProposal(group: Group, actorId: string, proposalId: string): Group {
  ensureElectionMember(group, actorId);
  const data = getGovernanceState(group);
  if (!data.electionProposal || data.electionProposal.id !== proposalId || data.electionProposal.creatorId !== actorId) {
    throw new Error('A proposta já não pode ser retirada por este perfil.');
  }
  return { ...group, governance: { ...data, electionProposal: undefined } };
}

export function voteInElection(group: Group, actorId: string, electionId: string, optionId: string, now = Date.now()): Group {
  const election = getOpenElection(group, electionId);
  if (getElectionDeadline(election) <= now) throw new Error('O prazo desta votação terminou.');
  if (!isGroupMember(group, actorId) || !election.eligibleVoterIds.includes(actorId)) {
    throw new Error('O teu perfil não pertence ao eleitorado desta votação.');
  }
  if (election.participantIds.includes(actorId)) throw new Error('O teu voto já foi registado.');
  if (!election.options.some((option) => option.id === optionId)) throw new Error('Escolhe uma opção válida.');

  const updated = {
    ...election,
    participantIds: [...election.participantIds, actorId].sort(),
    tally: { ...election.tally, [optionId]: (election.tally[optionId] ?? 0) + 1 },
  };
  return { ...group, governance: replaceElection(getGovernanceState(group), updated) };
}

function startsNewMandate(change: ExecutiveChange): boolean {
  return change === 'leadership-election' || change === 'model-election' || change === 'handover' ||
    change === 'confidence-removal' || change === 'censure-removal';
}

function saveExecutiveChange(previous: Group, next: Group, change: ExecutiveChange, now: string): Group {
  const previousData = getGovernanceState(previous);
  const nextData = getGovernanceState(next);
  const snapshot: ExecutiveSnapshot = {
    id: crypto.randomUUID(),
    mandateId: previousData.mandateId,
    model: previous.model,
    roles: previous.roles,
    delegateId: previousData.delegateId,
    startedAt: previousData.executiveStartedAt,
    endedAt: now,
    change,
    memberNames: change === 'handover' ? Object.fromEntries(previous.members.map(({ id, name }) => [id, name])) : undefined,
  };
  return {
    ...next,
    governance: {
      ...nextData,
      mandateId: startsNewMandate(change) ? crypto.randomUUID() : previousData.mandateId,
      executiveStartedAt: now,
      history: [snapshot, ...previousData.history],
    },
  };
}

export function handoverExecutive(group: Group, actorId: string, successorId: string, now = new Date().toISOString()): Group {
  if (group.archived || group.model === 'assembly' || !isGroupMember(group, actorId) || getGroupLeaderId(group) !== actorId) {
    throw new Error('Só o titular em funções pode passar o cargo.');
  }
  if (successorId === actorId || !isGroupMember(group, successorId)) throw new Error('Escolhe outro membro do grupo.');

  const roles = group.roles.map((role) => {
    if (isLeadershipRole(role)) return { ...role, personId: successorId };
    return role.personId === successorId ? { ...role, personId: undefined } : role;
  });
  return saveExecutiveChange(group, {
    ...group, roles, governance: { ...getGovernanceState(group), delegateId: undefined },
  }, 'handover', now);
}

function applyElectionResult(group: Group, election: Election, closedAt: string): Group {
  const voteCount = election.options.reduce((total, option) => total + (election.tally[option.id] ?? 0), 0);
  const winner = election.options.find(({ id }) => (election.tally[id] ?? 0) * 2 > voteCount);
  const choice = election.purpose === 'leadership' ? winner?.personId : election.proposedLeaderId;
  const winnerIsMember = choice !== undefined && isGroupMember(group, choice);
  const model = election.purpose === 'model' ? election.proposedModel : group.model;
  const approved = election.fromModel === group.model && model && (election.purpose === 'leadership'
    ? winnerIsMember
    : winner?.id === 'approve' && (model === 'assembly' || winnerIsMember));

  const closed: Election = {
    ...election,
    status: approved ? 'applied' : 'rejected',
    closedAt,
    winnerId: winner?.id,
  };
  const data = replaceElection(getGovernanceState(group), closed);
  if (!approved || !model) return { ...group, governance: data };

  const roles: Role[] = [];
  if (model !== 'assembly' && choice) roles.push(leaderRole(model, choice));
  if (model === group.model) roles.push(...group.roles.filter((role) => !isLeadershipRole(role)));
  const next: Group = { ...group, model, roles, governance: { ...data, delegateId: undefined } };
  return saveExecutiveChange(group, next, election.purpose === 'leadership' ? 'leadership-election' : 'model-election', closedAt);
}

export function closeElection(group: Group, actorId: string, electionId: string, now = new Date().toISOString()): Group {
  ensureManager(group, actorId);
  const election = getOpenElection(group, electionId);
  const deadline = getElectionDeadline(election);
  return applyElectionResult(group, election, deadline <= Date.parse(now) ? new Date(deadline).toISOString() : now);
}

export function settleDueElections(group: Group, now = Date.now()): Group {
  if (group.archived) return group;
  let settled = group;
  for (const election of group.governance?.elections ?? []) {
    const deadline = getElectionDeadline(election);
    if (election.status === 'open' && deadline <= now) {
      settled = applyElectionResult(settled, election, new Date(deadline).toISOString());
    }
  }
  return settled;
}

export function delegateExecutive(group: Group, actorId: string, personId?: string, now = new Date().toISOString()): Group {
  if (!canAppointActingLeader(group, actorId)) {
    throw new Error('Só o titular do cargo pode nomear ou substituir quem o representa.');
  }
  if (personId && (personId === getGroupLeaderId(group) || !isGroupMember(group, personId))) throw new Error('Escolhe outro membro do grupo.');
  const data = getGovernanceState(group);
  if (data.delegateId === personId) return group;
  return saveExecutiveChange(group, { ...group, governance: { ...data, delegateId: personId } }, 'delegation', now);
}

function editableOffice(group: Group, actorId: string, officeId: string | number, administrator?: boolean) {
  if (!canEditExecutive(group, actorId, administrator)) throw new Error('O teu perfil só pode consultar o executivo.');
  const index = typeof officeId === 'string' ? group.roles.findIndex((entry) => entry.id === officeId) : officeId;
  const role = group.roles[index];
  if (!role) throw new Error('Este cargo já não está disponível.');
  if (isLeadershipRole(role)) throw new Error('Este cargo é definido por eleição.');
  return { role, index };
}

export function appointOffice(group: Group, actorId: string, officeId: string | number, personId?: string, now = new Date().toISOString(), administrator?: boolean): Group {
  const { role, index } = editableOffice(group, actorId, officeId, administrator);
  if (personId && !isGroupMember(group, personId)) throw new Error('Escolhe um membro do grupo.');
  if (role.personId === personId) return group;

  const roles = group.roles.map((entry, position) => position === index ? { ...entry, personId } : entry);
  return saveExecutiveChange(group, { ...group, roles }, 'appointment', now);
}

export function addOffice(group: Group, actorId: string, name: string, now = new Date().toISOString(), parentRoleId?: string, administrator?: boolean): Group {
  if (group.model === 'assembly') throw new Error('A Anarquia funciona em assembleia.');
  if (!canEditExecutive(group, actorId, administrator)) throw new Error('O teu perfil só pode consultar o executivo.');
  if (group.roles.filter((role) => !isLeadershipRole(role)).length >= maximumGroupOffices) {
    throw new Error(getGroupOfficeLimitMessage(group.model));
  }
  const area = name.trim();
  if (!area) throw new Error('Escreve um nome para o cargo.');

  const presidential = group.model === 'presidential';
  const parent = parentRoleId ? group.roles.find((role) => role.id === parentRoleId) : undefined;
  if (parentRoleId && (!presidential || !parent || (parent.kind ? parent.kind !== 'minister' : isLeadershipRole(parent)))) {
    throw new Error('Escolhe um ministério válido para supervisionar este cargo.');
  }
  const office: Role = {
    id: crypto.randomUUID(),
    kind: presidential ? 'minister' : 'councilor',
    title: `${presidential ? 'Ministro' : 'Conselheiro'} · ${area}`,
    parentRoleId,
  };
  return saveExecutiveChange(group, { ...group, roles: [...group.roles, office] }, 'new-office', now);
}

export function removeOffice(group: Group, actorId: string, officeId: string | number,
  now = new Date().toISOString(), administrator?: boolean): Group {
  const { index, role } = editableOffice(group, actorId, officeId, administrator);
  const roles = group.roles.filter((_, position) => position !== index).map((entry) =>
    role.id && entry.parentRoleId === role.id ? { ...entry, parentRoleId: role.parentRoleId } : entry);
  return saveExecutiveChange(group, { ...group, roles }, 'remove-office', now);
}

export function getElectionTitle(election: ElectionQuestion): string {
  if (election.purpose === 'model' && election.proposedModel) return `Mudança para ${formatModel(election.proposedModel)}`;
  if (election.regularPresidential) return 'Eleição presidencial regular';
  if (election.regularRoyal) return 'Eleição regular para rei';
  return election.fromModel === 'monarchy' ? 'Eleição para rei' : 'Eleição presidencial';
}
