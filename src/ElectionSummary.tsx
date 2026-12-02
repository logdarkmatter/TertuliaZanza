import type { ReactNode } from 'react';
import { Vote } from 'lucide-react';
import { isGroupMember } from './domain';
import type { Group, Person } from './domain';
import { getElectionDeadline, getElectionSupport, getElectionTitle, getGovernanceState } from './governance';
import { getGroupElectionsHref } from './electionLinks';
import './election-summary.css';

const lisbonDateTime = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Lisbon',
});

type Summary = {
  id: string;
  status: string;
  title: string;
  description: ReactNode;
  action: string;
  actionable: boolean;
};

function getSummary(group: Group, actorId: string): Summary | undefined {
  const { elections, electionProposal } = getGovernanceState(group);
  const open = elections.find((election) => election.status === 'open');

  if (open) {
    const deadline = getElectionDeadline(open);
    const expired = deadline <= Date.now();
    const canVote = !expired && open.eligibleVoterIds.includes(actorId) && !open.participantIds.includes(actorId);
    const closingTime = Number.isFinite(deadline) ? new Date(deadline) : undefined;

    return {
      id: open.id,
      status: expired ? 'A apurar' : 'A votar',
      title: getElectionTitle(open),
      description: expired ? 'O prazo de votação terminou.' : closingTime ? (
        <>Votação aberta até <time dateTime={closingTime.toISOString()}>{lisbonDateTime.format(closingTime)}</time>, hora de Lisboa.</>
      ) : 'A votação termina quando a gestão a encerrar.',
      action: canVote ? 'Votar' : 'Ver votação',
      actionable: canVote,
    };
  }

  if (electionProposal) {
    const { supportCount, requiredCount } = getElectionSupport(group, electionProposal);
    const canSupport = !electionProposal.supporterIds.includes(actorId);

    return {
      id: electionProposal.id,
      status: 'A recolher apoios',
      title: getElectionTitle(electionProposal),
      description: `${supportCount} de ${requiredCount} apoios para abrir a votação.`,
      action: canSupport ? 'Apoiar abertura' : 'Ver proposta',
      actionable: canSupport,
    };
  }

  const latest = elections[0];
  if (!latest) return undefined;

  const winner = latest.options.find((option) => option.id === latest.winnerId);
  const result = latest.purpose === 'leadership' && winner ? `${winner.label} venceu a eleição.` : 'Mudança aprovada.';

  return {
    id: latest.id,
    status: 'Apurada',
    title: getElectionTitle(latest),
    description: latest.status === 'applied' ? result : 'A votação terminou sem alteração.',
    action: 'Ver resultado',
    actionable: false,
  };
}

export function ElectionSummary({ group, actor }: { group: Group; actor: Person }) {
  if (group.archived || !isGroupMember(group, actor.id)) return null;

  const summary = getSummary(group, actor.id);
  if (!summary) return null;

  return (
    <section className="election-summary" aria-label="Resumo da eleição">
      <span className="election-summary__icon"><Vote size={20} aria-hidden="true" /></span>
      <div className="election-summary__copy" aria-live="polite">
        <div className="election-summary__heading">
          <h2>{summary.title}</h2>
          <span className="election-summary__status">{summary.status}</span>
        </div>
        <p>{summary.description}</p>
      </div>
      <a className={`button ${summary.actionable ? 'button--primary' : 'button--quiet'}`} href={getGroupElectionsHref(group.id, undefined, summary.id)}>
        {summary.action}
      </a>
    </section>
  );
}
