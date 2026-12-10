import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown, ClipboardList, Clock3, History, LockKeyhole, Plus, Vote } from 'lucide-react';
import { canManageGroup, formatGroupTermMonths, formatModel, governance, isGroupMember, maximumGroupTermMonths } from './domain';
import type { Group, GroupFeatureProps, Model } from './domain';
import {
  closeElection, defaultElectionDurationInMinutes, getElectionDeadline, getElectionSupport, getElectionTitle,
  getGovernanceState, proposeElection, supportElectionProposal, voteInElection, withdrawElectionProposal,
} from './governance';
import type { Election, ElectionProposal } from './governance';
import type { ElectionActions, SharedElections } from './sharedElections';
import { getGroupElectionsHref } from './electionLinks';
import type { ElectionView } from './electionLinks';
import { PersonAvatar } from './ProfileAvatar';
import './governance.css';
import './elections.css';

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});
const numberFormat = new Intl.NumberFormat('pt-PT');

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

function displayDuration(value: number) {
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  const hoursText = hours > 0 ? `${numberFormat.format(hours)} ${hours === 1 ? 'hora' : 'horas'}` : '';
  const minutesText = minutes > 0 ? `${numberFormat.format(minutes)} ${minutes === 1 ? 'minuto' : 'minutos'}` : '';
  return [hoursText, minutesText].filter(Boolean).join(' e ');
}

function getMemberName(group: Group, personId: string | undefined) {
  if (!personId) return 'Por preencher';
  return group.members.find((member) => member.id === personId)?.name ?? 'Antigo membro';
}

function ElectionProposalForm({ group, propose, presidentialRoster }: {
  group: Group; propose: ElectionActions['propose']; presidentialRoster?: boolean;
}) {
  const modelOptions = (Object.keys(governance) as Model[]).filter((entry) => entry !== group.model);
  const [purpose, setPurpose] = useState<Election['purpose']>(group.model === 'assembly' ? 'model' : 'leadership');
  const [model, setModel] = useState(modelOptions[0]);
  const [leaderId, setLeaderId] = useState('');
  const [candidateIds, setCandidateIds] = useState<string[]>([]);
  const [duration, setDuration] = useState(String(defaultElectionDurationInMinutes));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const candidateListId = useId();
  const eligibleCandidateIds = new Set(group.members.map((member) => member.id));
  const selectedCandidateIds = candidateIds.filter((id) => eligibleCandidateIds.has(id));
  const allCandidatesSelected = eligibleCandidateIds.size > 0 && selectedCandidateIds.length === eligibleCandidateIds.size;
  const someCandidatesSelected = selectedCandidateIds.length > 0 && !allCandidatesSelected;
  const automaticRoster = purpose === 'leadership' && presidentialRoster;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const durationMinutes = Number(duration);
    const draft = purpose === 'leadership'
      ? { purpose, candidateIds: selectedCandidateIds, durationMinutes }
      : { purpose, model, leaderId, durationMinutes };
    setSaving(true);
    setError(await propose(draft));
    setSaving(false);
  }

  return (
    <form className="gv-form election-fold__body" onSubmit={submit}>
      <p className="gv-muted">Ao propor uma eleição, registas o primeiro apoio. São necessários pelo menos 75% dos membros para abrir a votação.</p>
      <label className="gv-field">
        <span>Tipo de eleição</span>
        <select value={purpose} onChange={(event) => { setPurpose(event.target.value as Election['purpose']); setError(undefined); }}>
          {group.model !== 'assembly' && <option value="leadership">Eleger {group.model === 'monarchy' ? 'rei' : 'presidente'}</option>}
          <option value="model">Mudar o modelo de governação</option>
        </select>
      </label>
      {automaticRoster ? <p>O boletim inclui os membros elegíveis automaticamente. O mandato seguinte exige outro titular.</p> : purpose === 'leadership' ? (
        <fieldset className="gv-choices">
          <legend>Candidatos</legend>
          <label className="gv-choice election-candidates__select-all">
            <input type="checkbox" aria-controls={candidateListId} checked={allCandidatesSelected} disabled={eligibleCandidateIds.size === 0}
              ref={(input) => { if (input) input.indeterminate = someCandidatesSelected; }}
              onChange={(event) => {
                setCandidateIds(event.currentTarget.checked ? [...eligibleCandidateIds] : []);
                setError(undefined);
              }} />
            <span>Selecionar todos</span>
          </label>
          <div className="gv-candidates" id={candidateListId}>
            {group.members.map((member) => (
              <label className="gv-choice election-candidate" key={member.id}>
                <input type="checkbox" checked={candidateIds.includes(member.id)} onChange={(event) => {
                  const checked = event.target.checked;
                  setCandidateIds((previous) => checked ? [...previous, member.id] : previous.filter((id) => id !== member.id));
                  setError(undefined);
                }} />
                <PersonAvatar person={member} />
                <span>{member.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <div className="gv-form__columns">
          <label className="gv-field">
            <span>Novo modelo</span>
            <select value={model} onChange={(event) => setModel(event.target.value as Model)}>
              {modelOptions.map((option) => <option value={option} key={option}>{formatModel(option)}</option>)}
            </select>
          </label>
          {model !== 'assembly' && (
            <label className="gv-field">
              <span>{model === 'monarchy' ? 'Primeiro rei' : 'Primeiro presidente'}</span>
              <select value={leaderId} required onChange={(event) => setLeaderId(event.target.value)}>
                <option value="">Selecionar membro</option>
                {group.members.map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      <label className="gv-field gv-deadline-field">
        <span>Duração da votação (minutos)</span>
        <input type="number" min="1" step="1" inputMode="numeric" value={duration} required onChange={(event) => { setDuration(event.target.value); setError(undefined); }} />
        <small>O prazo começa quando a votação abre.{Number(duration) > 0 && ` Duração: ${displayDuration(Number(duration))}.`}</small>
      </label>
      {error && <p className="gv-error" role="alert">{error}</p>}
      <button className="button button--primary gv-action" type="submit" disabled={saving}><Vote aria-hidden="true" size={17} /> Propor eleição</button>
    </form>
  );
}

function PendingElectionCard({ group, actorId, actions, proposal, regularElectionAt }: {
  group: Group; actorId: string; actions: ElectionActions; proposal: ElectionProposal; regularElectionAt?: string;
}) {
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const { supportCount, requiredCount, memberCount } = getElectionSupport(group, proposal);
  const hasSupported = proposal.supporterIds.includes(actorId);

  async function change(action: ElectionActions['support']) {
    if (saving) return;
    setSaving(true);
    setError(await action(proposal.id));
    setSaving(false);
  }

  return (
    <article className="gv-card gv-card--ballot gv-notice-target" id={`election-${proposal.id}`} tabIndex={-1}>
      <div className="gv-card__heading">
        <div className="gv-card__title-row"><h3>{getElectionTitle(proposal)}</h3><span className="gv-tag">A recolher apoios</span></div>
        {proposal.automatic && <p>Eleição de substituição após uma moção.</p>}
        <p>{supportCount} de {requiredCount} apoios necessários · {memberCount} {memberCount === 1 ? 'membro' : 'membros'}</p>
        <progress className="election-support__progress" aria-label="Apoios necessários para abrir a votação" value={supportCount} max={requiredCount} />
        {(proposal.regularPresidential || proposal.regularRoyal) && regularElectionAt && Date.parse(regularElectionAt) > Date.now() &&
          <p>Com apoios suficientes, a votação abre a partir de <time dateTime={regularElectionAt}>{displayDate(regularElectionAt)}</time> (Lisboa).</p>}
        {proposal.purpose === 'leadership' && !proposal.regularPresidential &&
          <p>Candidatos <strong>{proposal.options.filter((option) => option.personId).map((option) => option.label).join(', ')}</strong></p>}
        {proposal.proposedLeaderId && <p>Primeiro titular proposto <strong>{getMemberName(group, proposal.proposedLeaderId)}</strong></p>}
        <p>A votação dura {displayDuration(proposal.durationMinutes)}, a partir da abertura.</p>
      </div>
      {hasSupported && <p className="gv-message" role="status"><CheckCircle2 size={18} aria-hidden="true" /> Já apoiaste esta proposta.</p>}
      <div className="gv-actions">
        {!hasSupported && <button className="button button--primary" type="button" disabled={saving}
          onClick={() => void change(actions.support)}>Apoiar abertura da votação</button>}
        {!proposal.automatic && proposal.creatorId === actorId && <button className="button button--quiet" type="button" disabled={saving}
          onClick={() => void change(actions.withdraw)}>Retirar proposta</button>}
      </div>
      {error && <p className="gv-error" role="alert">{error}</p>}
    </article>
  );
}

function Ballot({ group, actorId, actions, election }: {
  group: Group; actorId: string; actions: ElectionActions; election: Election;
}) {
  const [selection, setSelection] = useState('');
  const [error, setError] = useState<string>();
  const [closing, setClosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const canVote = election.eligibleVoterIds.includes(actorId);
  const hasVoted = election.participantIds.includes(actorId);
  const deadline = getElectionDeadline(election);
  const closesAt = Number.isFinite(deadline) ? new Date(deadline).toISOString() : undefined;
  const expired = deadline <= Date.now();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(await actions.vote(election.id, selection));
    setSaving(false);
  }

  return (
    <article className="gv-card gv-card--ballot gv-notice-target" id={`election-${election.id}`} tabIndex={-1}>
      <div className="gv-card__heading">
        <div className="gv-card__title-row"><h3>{getElectionTitle(election)}</h3><span className="gv-tag gv-tag--active">{expired ? 'A apurar' : 'Aberta'}</span></div>
        <p>Aberta a {displayDate(election.openedAt)} · {election.eligibleCount ?? election.eligibleVoterIds.length} membros elegíveis</p>
        {election.supportCount !== undefined && <p>Abertura apoiada por {election.supportCount} {election.supportCount === 1 ? 'membro' : 'membros'}.</p>}
        {closesAt ? (
          <p className="gv-deadline"><Clock3 size={16} aria-hidden="true" /> Apuramento previsto em <time dateTime={closesAt}>{displayDate(closesAt)}</time> (Lisboa)</p>
        ) : <p>A votação termina quando a gestão a encerrar.</p>}
        {election.proposedLeaderId && <p>Primeiro titular proposto <strong>{getMemberName(group, election.proposedLeaderId)}</strong></p>}
      </div>
      {hasVoted ? (
        <div className="gv-ballot-receipt" role="status">
          <CheckCircle2 size={20} aria-hidden="true" />
          <div><strong>Voto registado</strong><p>O teu voto é secreto. O resultado aparece aqui quando a votação for apurada.</p></div>
        </div>
      ) : expired ? <p className="gv-muted" role="status">O prazo terminou. A aguardar o apuramento.</p> : canVote ? (
        <form className="gv-form" onSubmit={submit}>
          <fieldset className="gv-choices" disabled={saving}>
            <legend>Boletim secreto</legend>
            <div className="gv-candidates">
              {election.options.map((option) => {
                const person = group.members.find(({ id }) => id === option.personId);
                return <label key={option.id} className="gv-choice election-candidate">
                  <input type="radio" name={`ballot-choice-${election.id}`} value={option.id} required checked={selection === option.id} onChange={() => { setSelection(option.id); setError(undefined); }} />
                  {person && <PersonAvatar person={person} />}
                  <span>{option.label}</span>
                </label>;
              })}
            </div>
          </fieldset>
          <button type="submit" className="button button--primary gv-action" disabled={!selection || saving}><LockKeyhole size={16} aria-hidden="true" /> Votar em segredo</button>
        </form>
      ) : <p className="gv-muted">O teu perfil entrou depois de a votação abrir. Podes acompanhar o resultado.</p>}
      {error && <p className="gv-error" role="alert">{error}</p>}
      {actions.close && (
        <div className="gv-card__footer">
          {closing ? (
            <>
              <p>O fecho antecipado termina a votação agora e publica o resultado.</p>
              <div className="gv-actions">
                <button type="button" className="button button--quiet" onClick={() => setClosing(false)}>Continuar votação</button>
                <button type="button" className="button button--primary" onClick={async () => setError(await actions.close?.(election.id))}>Encerrar e apurar</button>
              </div>
            </>
          ) : <button type="button" className="button button--quiet" onClick={() => setClosing(true)}>Encerrar votação</button>}
        </div>
      )}
    </article>
  );
}

function ElectionResult({ election, actorId, expanded }: { election: Election; actorId: string; expanded: boolean }) {
  const voteCount = election.options.reduce((total, option) => total + (election.tally[option.id] ?? 0), 0);
  const winner = election.options.find((option) => option.id === election.winnerId);
  return (
    <details className="gv-card election-fold gv-notice-target" id={`election-${election.id}`} tabIndex={-1} open={expanded || undefined}>
      <summary className="election-fold__summary election-result__summary">
        <span className="election-fold__label"><strong>{getElectionTitle(election)}</strong>
          {election.closedAt && <small><time dateTime={election.closedAt}>{displayDate(election.closedAt)}</time></small>}
        </span>
        <span className={`gv-tag ${election.status === 'applied' ? 'gv-tag--active' : ''}`}>{election.status === 'applied' ? 'Aprovada' : 'Sem alteração'}</span>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className="gv-list election-fold__body">
        <p className="gv-muted">{voteCount} {voteCount === 1 ? 'voto' : 'votos'}</p>
        {election.participantIds.includes(actorId) && <p className="gv-message"><CheckCircle2 size={18} aria-hidden="true" /> Participaste nesta votação. A tua escolha continua secreta.</p>}
        {winner && <p>Opção com maioria <strong>{winner.label}</strong></p>}
        {!winner && <p>{voteCount ? 'Nenhuma opção obteve a maioria.' : 'A votação terminou sem votos.'}</p>}
        <dl className="gv-stat-list">
          {election.options.map((option) => <div key={option.id}><dt>{option.label}</dt><dd>{election.tally[option.id] ?? 0}</dd></div>)}
        </dl>
      </div>
    </details>
  );
}

const electionTabs = [
  { view: 'proposals', label: 'Propostas', icon: ClipboardList },
  { view: 'voting', label: 'Em curso', icon: Vote },
  { view: 'results', label: 'Resultados', icon: History },
] as const;

export function ElectionsPanel({ group, actor, onUpdate, shared, councilHref, view, noticeId }: GroupFeatureProps & {
  shared?: SharedElections; councilHref: string; view?: ElectionView; noticeId?: string;
}) {
  const actions: ElectionActions = shared?.actions ?? {
    propose: (draft) => onUpdate((next) => proposeElection(next, actor.id, draft), 'Proposta registada.'),
    support: (id) => onUpdate((next) => supportElectionProposal(next, actor.id, id), 'Apoio registado.'),
    withdraw: (id) => onUpdate((next) => withdrawElectionProposal(next, actor.id, id), 'Proposta retirada.'),
    vote: (id, optionId) => onUpdate((next) => voteInElection(next, actor.id, id, optionId), 'Voto registado.'),
    close: canManageGroup(group, actor.id)
      ? (id) => onUpdate((next) => closeElection(next, actor.id, id), 'Votação apurada.') : undefined,
  };
  const ready = !shared || Boolean(shared.data);
  const { elections, electionProposal } = shared ? shared.data ?? { elections: [], electionProposal: undefined } : getGovernanceState(group);
  const open = elections.find((item) => item.status === 'open');
  const past = elections.filter((item) => item.status !== 'open');
  const regularElectionAt = shared?.data?.regularElectionAt ?? shared?.data?.presidentialElectionAt;
  const termStartedAt = shared?.data?.termStartedAt ?? shared?.data?.presidentialTermStartedAt;
  const termMonths = shared?.data?.termMonths ?? group.termMonths ?? maximumGroupTermMonths;
  const termNotice = group.model === 'monarchy' ? 'royal-term' : 'presidential-term';
  const linkedView: ElectionView | undefined = !noticeId ? undefined
    : noticeId === termNotice && termStartedAt && regularElectionAt ? 'proposals'
      : open?.id === noticeId ? 'voting'
        : electionProposal?.id === noticeId ? 'proposals'
          : past.some(({ id }) => id === noticeId) ? 'results' : undefined;
  const currentView = linkedView ?? view ?? (open ? 'voting' : electionProposal || !past.length ? 'proposals' : 'results');

  useEffect(() => {
    if (!noticeId || !linkedView) return;
    const linked = document.getElementById(`election-${noticeId}`);
    if (linked instanceof HTMLDetailsElement) linked.open = true;
    linked?.focus({ preventScroll: true });
    linked?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, linkedView]);

  if (!isGroupMember(group, actor.id)) return null;

  return (
    <section className="gv-panel" aria-labelledby="gv-election-title">
      <div className="gv-heading"><Vote size={24} aria-hidden="true" /><h2 id="gv-election-title">Eleições</h2></div>
      <nav className="gv-section-nav" aria-label="Secções das eleições">
        {electionTabs.map(({ view: tabView, label, icon: Icon }) => <a key={tabView}
          href={getGroupElectionsHref(group.id, tabView)} aria-current={currentView === tabView ? 'page' : undefined}>
          <Icon size={17} aria-hidden="true" /> {label}
        </a>)}
      </nav>
      {shared?.failed && <div className="gv-card"><p role="alert">Não foi possível carregar as eleições.</p>
        <button type="button" className="button button--quiet" onClick={() => void shared.refresh()}>Tentar novamente</button></div>}
      {!ready && !shared?.failed && <p role="status">A carregar as eleições…</p>}
      {ready && currentView === 'proposals' && <section className="gv-list" aria-label="Propostas de eleição">
        {open ? <div className="gv-card gv-card__heading">
          <h3>Já há uma votação em curso</h3>
          <a className="election-inline-link" href={getGroupElectionsHref(group.id, 'voting', open.id)}>Ver votação <ArrowRight size={16} aria-hidden="true" /></a>
        </div> : electionProposal ? <PendingElectionCard key={`${electionProposal.id}:${actor.id}`} group={group} actorId={actor.id}
          actions={actions} proposal={electionProposal} regularElectionAt={regularElectionAt} />
          : <details className="gv-card election-fold">
            <summary className="election-fold__summary"><Plus size={19} aria-hidden="true" /><strong>Propor eleição</strong><ChevronDown size={17} aria-hidden="true" /></summary>
            <ElectionProposalForm key={`${group.id}:${group.model}:${actor.id}`} group={group}
              propose={actions.propose} presidentialRoster={shared?.data?.presidentialRoster} />
          </details>}
        {termStartedAt && regularElectionAt ? <details className="gv-card election-fold gv-notice-target" id={`election-${termNotice}`} tabIndex={-1}>
          <summary className="election-fold__summary"><Clock3 size={18} aria-hidden="true" /><span className="election-fold__label">
            <strong>{group.model === 'monarchy' ? 'Reinado' : 'Mandato presidencial'} · {formatGroupTermMonths(termMonths)}</strong>
            <small>Abertura da eleição regular a partir de <time dateTime={regularElectionAt}>{displayDate(regularElectionAt)}</time> (Lisboa)</small>
          </span><ChevronDown size={17} aria-hidden="true" /></summary>
          <div className="gv-list election-fold__body">
            <p>Início em <time dateTime={termStartedAt}>{displayDate(termStartedAt)}</time> (Lisboa).</p>
            <p>O novo mandato começa quando for eleito um titular. Todos os membros elegíveis podem votar à distância.</p>
          </div>
        </details> : shared?.data?.nextPresidentialElectionYear &&
          <p className="gv-card gv-muted">Próxima eleição presidencial regular prevista para {shared.data.nextPresidentialElectionYear}.</p>}
        <details className="gv-card election-fold">
          <summary className="election-fold__summary"><strong>Como funcionam as eleições</strong><ChevronDown size={17} aria-hidden="true" /></summary>
          <p className="election-fold__body">A votação abre com o apoio de pelo menos 75% dos membros. Uma opção é aprovada com mais de metade dos votos secretos expressos.</p>
        </details>
      </section>}
      {ready && currentView === 'voting' && <section className="gv-list" aria-label="Votações em curso">
        {open ? <Ballot key={`${open.id}:${actor.id}`} group={group} actorId={actor.id} actions={actions} election={open} />
          : <div className="gv-card gv-card__heading">
            <h3>Nenhuma votação em curso</h3>
            {electionProposal ? <a className="election-inline-link" href={getGroupElectionsHref(group.id, 'proposals', electionProposal.id)}>Ver proposta <ArrowRight size={16} aria-hidden="true" /></a>
              : past[0] && <a className="election-inline-link" href={getGroupElectionsHref(group.id, 'results', past[0].id)}>Ver último resultado <ArrowRight size={16} aria-hidden="true" /></a>}
          </div>}
      </section>}
      {ready && currentView === 'results' && <section className="gv-list" aria-label="Resultados das eleições">
        {shared?.data?.initialCouncilRequired !== undefined && <div className="gv-card gv-card__heading">
          <h3>Conselho Zanza do novo mandato</h3>
          <div><a className="button button--quiet" href={councilHref}>Preparar a primeira proposta do Conselho</a></div>
        </div>}
        {past.length ? past.map((election) => <ElectionResult key={election.id} election={election} actorId={actor.id}
          expanded={election.id === noticeId} />) : <p className="gv-card gv-muted">Ainda não há resultados de eleições.</p>}
      </section>}
    </section>
  );
}
