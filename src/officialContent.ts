import { canManageGroup, canManageGroupOperations } from './domain';
import type { Group, Person } from './domain';
import { normalizeDecree, publishDecree, reviseDecree } from './rules';
import type { Decree, DecreeDraft } from './rules';

type AuthoredContent = DecreeDraft & { id: string; authorId: string; authorName: string };
export const reopenCommunicationEvent = 'tz:reopen-communication';
export type DecreeProposal = AuthoredContent & {
  submittedAt: string;
  status: 'pending' | 'approved' | 'rejected';
};
export type StateCommunication = AuthoredContent & { publishedAt: string };
export type OfficialContent = {
  decrees: Decree[];
  proposals: DecreeProposal[];
  communications: StateCommunication[];
};
export type DecreeSubmission = DecreeDraft & { id?: string; version: number };

export function getOfficialContent(group: Group, actorId: string): OfficialContent {
  const canReview = canManageGroup(group, actorId);
  return {
    decrees: group.rules?.decrees ?? [],
    proposals: (group.decreeProposals ?? []).filter(({ authorId }) => authorId === actorId || canReview),
    communications: group.communications ?? [],
  };
}

export function submitDecree(group: Group, actor: Person, draft: DecreeSubmission) {
  if (!canManageGroupOperations(group, actor.id)) throw new Error('O teu cargo não permite propor decretos.');
  if (canManageGroup(group, actor.id)) {
    return { ...group, rules: draft.id
      ? reviseDecree(group.rules, draft.id, draft.version, draft, actor)
      : publishDecree(group.rules, draft, actor) };
  }
  if (draft.id) throw new Error('Só quem lidera o grupo pode alterar decretos publicados.');
  const proposal: DecreeProposal = {
    ...normalizeDecree(draft), id: crypto.randomUUID(), status: 'pending', submittedAt: new Date().toISOString(),
    authorId: actor.id, authorName: actor.name,
  };
  return { ...group, decreeProposals: [...(group.decreeProposals ?? []), proposal] };
}

export function decideDecree(group: Group, actorId: string, proposalId: string, approved: boolean) {
  if (!canManageGroup(group, actorId)) throw new Error('Só quem lidera o grupo pode decidir sobre propostas.');
  const proposals = group.decreeProposals ?? [];
  const proposal = proposals.find(({ id, status }) => id === proposalId && status === 'pending');
  if (!proposal) throw new Error('Esta proposta já foi decidida.');
  return {
    ...group,
    rules: approved ? publishDecree(group.rules, proposal, { id: proposal.authorId, name: proposal.authorName }) : group.rules,
    decreeProposals: proposals.map((entry): DecreeProposal =>
      entry.id === proposalId ? { ...entry, status: approved ? 'approved' : 'rejected' } : entry),
  };
}

export function publishCommunication(group: Group, actor: Person, draft: DecreeDraft) {
  if (!canManageGroupOperations(group, actor.id)) throw new Error('O teu cargo não permite publicar comunicados.');
  const communication: StateCommunication = {
    ...normalizeDecree(draft), id: crypto.randomUUID(), authorId: actor.id, authorName: actor.name,
    publishedAt: new Date().toISOString(),
  };
  return { ...group, communications: [communication, ...(group.communications ?? [])] };
}
