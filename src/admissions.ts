import { getGroupLeaderId, isGroupMember } from './domain';
import type { Group, Person } from './domain';

type AdmissionVote = 'yes' | 'no';
type AdmissionStatus = 'pending' | 'approved' | 'rejected';

export type AdmissionRequest = {
  id: string;
  applicant: Person;
  requestedAt: string;
  status: AdmissionStatus;
  votes: Record<string, AdmissionVote>;
  resolvedAt?: string;
  resolvedById?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function isAdmissionRequest(value: unknown): value is AdmissionRequest {
  if (!isRecord(value) || typeof value.id !== 'string' || !isTimestamp(value.requestedAt)) return false;
  if (value.status !== 'pending' && value.status !== 'approved' && value.status !== 'rejected') return false;
  if (value.resolvedAt !== undefined && !isTimestamp(value.resolvedAt)) return false;
  if (value.resolvedById !== undefined && typeof value.resolvedById !== 'string') return false;

  const { applicant, votes } = value;
  return isRecord(applicant) && typeof applicant.id === 'string' && typeof applicant.name === 'string' &&
    typeof applicant.initials === 'string' && typeof applicant.color === 'string' &&
    isRecord(votes) && Object.values(votes).every((vote) => vote === 'yes' || vote === 'no');
}

export function getApplicantRequest(group: Group, actorId: string): AdmissionRequest | undefined {
  return group.admissionRequests?.find((request) => request.applicant.id === actorId);
}

export function getAdmissionProgress(group: Group, request: AdmissionRequest) {
  const members = new Set(group.members.map(({ id }) => id));
  let yes = 0;
  let no = 0;
  for (const [voterId, vote] of Object.entries(request.votes)) {
    if (!members.has(voterId)) continue;
    if (vote === 'yes') yes += 1;
    else no += 1;
  }
  return { yes, no, required: Math.ceil(members.size * 51 / 100), total: members.size };
}

export function requiresAdmissionApproval(group: Pick<Group, 'visibility' | 'model'>): boolean {
  return group.visibility === 'private' && group.model !== 'assembly';
}

export function getAdmissionAction(group: Group, request: AdmissionRequest, actorId: string): 'vote' | 'decide' | undefined {
  if (!requiresAdmissionApproval(group) || request.status !== 'pending' || request.applicant.id === actorId || !isGroupMember(group, actorId)) return;
  if (getGroupLeaderId(group) === actorId) {
    const { yes, required } = getAdmissionProgress(group, request);
    if (yes >= required) return 'decide';
  }
  if (!request.votes[actorId]) return 'vote';
}

function ensureAdmissionsOpen(group: Group) {
  if (group.archived) throw new Error('Este grupo está encerrado.');
  if (!requiresAdmissionApproval(group)) throw new Error('A entrada neste grupo é direta.');
}

export function requestAdmission(group: Group, actor: Person): Group {
  ensureAdmissionsOpen(group);
  if (isGroupMember(group, actor.id) || getApplicantRequest(group, actor.id)?.status === 'pending') return group;

  const { id, name, initials, color } = actor;
  const request: AdmissionRequest = {
    id: crypto.randomUUID(),
    applicant: { id, name, initials, color },
    requestedAt: new Date().toISOString(),
    status: 'pending',
    votes: {},
  };
  return { ...group, admissionRequests: [request, ...(group.admissionRequests ?? [])] };
}

function getPendingRequest(group: Group, requestId: string): AdmissionRequest {
  const request = group.admissionRequests?.find((entry) => entry.id === requestId);
  if (!request || request.status !== 'pending') throw new Error('Este pedido já não está pendente.');
  return request;
}

function replaceRequest(group: Group, request: AdmissionRequest): Group {
  return { ...group, admissionRequests: group.admissionRequests?.map((entry) => entry.id === request.id ? request : entry) };
}

function resolveRequest(request: AdmissionRequest, status: 'approved' | 'rejected', resolvedById?: string): AdmissionRequest {
  return { ...request, status, resolvedAt: new Date().toISOString(), resolvedById };
}

export function voteOnAdmission(group: Group, actorId: string, requestId: string, response: AdmissionVote): Group {
  ensureAdmissionsOpen(group);
  if (!isGroupMember(group, actorId)) throw new Error('Só os membros do grupo podem votar neste pedido.');
  const request = getPendingRequest(group, requestId);
  if (request.applicant.id === actorId) throw new Error('Não podes votar no teu próprio pedido.');
  if (request.votes[actorId] === response) return group;
  if (request.votes[actorId]) throw new Error('Já registaste o teu voto. O voto fica fechado após a confirmação.');

  const updated = { ...request, votes: { ...request.votes, [actorId]: response } };
  const { no, required } = getAdmissionProgress(group, updated);
  return replaceRequest(group, no >= required ? resolveRequest(updated, 'rejected') : updated);
}

export function decideAdmission(group: Group, actorId: string, requestId: string, approved: boolean): Group {
  ensureAdmissionsOpen(group);
  if (!isGroupMember(group, actorId) || getGroupLeaderId(group) !== actorId) {
    throw new Error('A decisão final cabe ao titular em funções.');
  }
  const request = getPendingRequest(group, requestId);
  const { yes, required } = getAdmissionProgress(group, request);
  if (yes < required) throw new Error('O pedido precisa do apoio de pelo menos 51% dos membros.');

  const updated = replaceRequest(group, resolveRequest(request, approved ? 'approved' : 'rejected', actorId));
  return approved && !isGroupMember(updated, request.applicant.id)
    ? { ...updated, members: [...updated.members, request.applicant] }
    : updated;
}

export function approveDirectAdmission(group: Group, actorId: string): Group {
  if (group.archived || requiresAdmissionApproval(group) || !isGroupMember(group, actorId)) return group;
  const request = getApplicantRequest(group, actorId);
  return request?.status === 'pending' ? replaceRequest(group, resolveRequest(request, 'approved')) : group;
}
