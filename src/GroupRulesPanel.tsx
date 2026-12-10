import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronDown, FileCheck, FileText, History, Inbox, Pencil, Plus } from 'lucide-react';
import { FieldError, FieldLabel } from './AccountFields';
import { canManageGroup, canManageGroupOperations } from './domain';
import type { GroupFeatureProps } from './domain';
import { useFormValidation } from './formValidation';
import { FormattedRuleText, RuleTextEditor } from './RuleTextEditor';
import { decreeTextLimit, decreeTitleLimit } from './rules';
import type { Decree, RuleVersion } from './rules';
import type { DecreeProposal, DecreeSubmission, OfficialContent } from './officialContent';
import './governance.css';
import './rules.css';

export type DecreeView = 'current' | 'proposals' | 'history';

const decreeViews = [
  { view: 'current', label: 'Em vigor', Icon: FileCheck },
  { view: 'proposals', label: 'Propostas', Icon: Inbox },
  { view: 'history', label: 'Histórico', Icon: History },
] as const;
const proposalStatus = { pending: 'Pendente de aprovação', approved: 'Aprovada', rejected: 'Rejeitada' };

export function getGroupDecreesHref(groupId: string, view?: DecreeView, noticeId?: string) {
  const query = new URLSearchParams();
  if (view) query.set('view', view);
  if (noticeId) query.set('notice', noticeId);
  return `#/groups/${encodeURIComponent(groupId)}/decrees${query.size ? `?${query}` : ''}`;
}

const publishDate = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function PublicationTime({ at }: { at: string }) {
  return <time dateTime={at}>{publishDate.format(new Date(at))}</time>;
}

function VersionMetadata({ version }: { version: RuleVersion }) {
  return (
    <>
      Versão {version.version} <span aria-hidden="true">·</span> {version.authorName} <span aria-hidden="true">·</span>{' '}
      <PublicationTime at={version.publishedAt} />
    </>
  );
}

export function VersionByline({ version }: { version: RuleVersion }) {
  return <p className="rules-version__byline"><VersionMetadata version={version} /></p>;
}

export function VersionHistory({ versions }: { versions: (RuleVersion & { title?: string })[] }) {
  if (versions.length < 2) return null;

  return (
    <details className="rules-history">
      <summary>Histórico de versões</summary>
      <ol>
        {versions.slice(0, -1).reverse().map((version) => (
          <li key={version.version}>
            {version.title && <strong>{version.title}</strong>}
            <VersionByline version={version} />
            <FormattedRuleText className="rules-version__text" value={version.text} baseHeading={version.title ? 4 : 3} />
          </li>
        ))}
      </ol>
    </details>
  );
}

function DecreeVersionArchive({ decree, groupId }: { decree: Decree; groupId: string }) {
  const { id, versions } = decree;
  const latest = versions[versions.length - 1];
  const previous = versions.slice(0, -1).reverse();
  const [selectedVersion, setSelectedVersion] = useState<number>();
  const selected = previous.find(({ version }) => version === selectedVersion) ?? previous[0];
  const selectId = useId();

  return (
    <details className="rules-card rules-card--linked decree-card" id={`official-content-${id}`} tabIndex={-1}>
      <summary className="decree-summary">
        <span className="decree-summary__label">
          <strong>{latest.title}</strong>
          <span className="rules-version__byline">{previous.length} {previous.length === 1 ? 'versão anterior' : 'versões anteriores'}</span>
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="decree-card__body">
        {previous.length > 1 && <div className="rules-editor__field decree-card__versions">
          <label htmlFor={selectId}>Versão anterior</label>
          <select id={selectId} value={selected.version} onChange={(event) => setSelectedVersion(Number(event.target.value))}>
            {previous.map(({ version, publishedAt }) => (
              <option key={version} value={version}>Versão {version} · {publishDate.format(new Date(publishedAt))}</option>
            ))}
          </select>
        </div>}
        <div>
          <h4>{selected.title}</h4>
          <VersionByline version={selected} />
          <FormattedRuleText className="rules-version__text" value={selected.text} baseHeading={4} />
        </div>
        <div className="decree-card__links">
          <a className="button button--quiet" href={getGroupDecreesHref(groupId, 'current', id)}>
            <FileCheck size={16} aria-hidden="true" /> Ver decreto em vigor
          </a>
        </div>
      </div>
    </details>
  );
}

function DecreeProposalCard({ proposal, pending, error, onDecide }: {
  proposal: DecreeProposal;
  pending: boolean;
  error?: string;
  onDecide?: (approved: boolean) => void;
}) {
  return (
    <details className="rules-card rules-card--linked decree-card" id={`official-content-${proposal.id}`} tabIndex={-1}>
      <summary className="decree-summary">
        <span className="decree-summary__label">
          <strong>{proposal.title}</strong>
          <span className="rules-version__byline">{proposal.authorName} · <PublicationTime at={proposal.submittedAt} /></span>
        </span>
        <span className={`gv-tag${proposal.status === 'approved' ? ' gv-tag--active' : ''}`}>{proposalStatus[proposal.status]}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="decree-card__body">
        <FormattedRuleText className="rules-version__text" value={proposal.text} baseHeading={4} />
        {error && <p className="rules-editor__error" role="alert">{error}</p>}
        {onDecide && (
          <div className="rules-editor__actions decree-card__decision">
            <button type="button" className="button button--quiet" disabled={pending} onClick={() => onDecide(false)}>Rejeitar</button>
            <button type="button" className="button button--primary" disabled={pending} onClick={() => onDecide(true)}>Aprovar e publicar</button>
          </div>
        )}
      </div>
    </details>
  );
}

export function DecreesSection({ group, actor, content, legacyDecrees, view, noticeId, onSubmit, onDecide }: Pick<GroupFeatureProps, 'group' | 'actor'> & {
  content: OfficialContent;
  legacyDecrees?: Decree[];
  view?: DecreeView;
  noticeId?: string;
  onSubmit: (draft: DecreeSubmission) => Promise<string | undefined>;
  onDecide: (id: string, approved: boolean) => Promise<string | undefined>;
}) {
  const [editor, setEditor] = useState<DecreeSubmission | null>(null);
  const [error, setError] = useState('');
  const [decisionError, setDecisionError] = useState<{ id: string; message: string }>();
  const [pending, setPending] = useState(false);
  const headingId = useId();
  const viewId = useId();
  const titleId = useId();
  const { decrees, proposals } = content;
  const canEdit = canManageGroup(group, actor.id);
  const canPropose = canManageGroupOperations(group, actor.id);
  const pendingProposals = proposals.filter(({ status }) => status === 'pending');
  const decidedProposals = proposals.filter(({ status }) => status !== 'pending');
  const archivedDecrees = decrees.filter(({ versions }) => versions.length > 1);
  const linkedDecree = decrees.find(({ id }) => id === noticeId);
  const linkedProposal = proposals.find(({ id }) => id === noticeId);
  const linkedProposalStatus = linkedProposal?.status;
  const linkedView = linkedProposal ? 'proposals' : linkedDecree
    ? (view === 'history' && linkedDecree.versions.length > 1 ? 'history' : 'current')
    : undefined;
  const currentView = linkedView ?? view ?? 'current';
  const validation = useFormValidation({
    title: editor?.title.trim() ? undefined : 'Indica o título do decreto.',
    text: editor?.text.trim() ? undefined : 'Escreve o texto do decreto.',
  });
  const titleField = validation.field('title');

  useEffect(() => {
    if (!noticeId || !linkedView) return;
    const entry = document.getElementById(`official-content-${noticeId}`);
    const parent = entry?.parentElement?.closest('details');
    if (parent) parent.open = true;
    if (entry instanceof HTMLDetailsElement) entry.open = true;
    entry?.focus({ preventScroll: true });
    entry?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, linkedView, linkedProposalStatus]);

  function openEditor(next: DecreeSubmission) {
    setError('');
    validation.reset();
    setEditor(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending || !validation.check()) return;
    setPending(true);
    const failure = await onSubmit(editor);
    setPending(false);
    if (failure) setError(failure);
    else {
      setEditor(null);
      const destination = canEdit ? 'current' : 'proposals';
      if (currentView !== destination) window.location.hash = getGroupDecreesHref(group.id, destination);
    }
  }

  async function decide(id: string, approved: boolean) {
    if (pending) return;
    setPending(true);
    setDecisionError(undefined);
    const failure = await onDecide(id, approved);
    if (failure) setDecisionError({ id, message: failure });
    setPending(false);
  }

  return (
    <section className="rules-section" aria-labelledby={headingId}>
      <div className="rules-section__heading">
        <h2 id={headingId}><FileText size={23} aria-hidden="true" /> Decretos do grupo</h2>
        {canPropose && !editor && (
          <button type="button" className="button button--primary" disabled={pending} onClick={() => openEditor({ version: 0, title: '', text: '' })}>
            <Plus size={18} aria-hidden="true" /> {canEdit ? 'Novo decreto' : 'Propor decreto'}
          </button>
        )}
      </div>

      <nav className="gv-section-nav" aria-label="Secções dos decretos">
        {decreeViews.map(({ view: destination, label, Icon }) => (
          <a key={destination} href={getGroupDecreesHref(group.id, destination)} aria-current={currentView === destination ? 'page' : undefined}>
            <Icon size={17} aria-hidden="true" />
            <span className="decree-nav__label">
              {label}
              {destination === 'proposals' && pendingProposals.length > 0 && (
                <span className="decree-nav__count" aria-label={`${pendingProposals.length} pendentes`}>{pendingProposals.length}</span>
              )}
            </span>
          </a>
        ))}
      </nav>

      {canPropose && editor && (!editor.id || canEdit) && (
        <form className="rules-card rules-editor decree-editor" ref={validation.formRef} noValidate onSubmit={submit} onChange={() => setError('')}>
          <h3>{editor.id ? 'Editar decreto' : canEdit ? 'Novo decreto' : 'Proposta de decreto'}</h3>
          <fieldset className="rules-editor__fields" disabled={pending}>
            <div className="rules-editor__field">
              <FieldLabel htmlFor={titleId} required>Título do decreto</FieldLabel>
              <input id={titleId} autoFocus required maxLength={decreeTitleLimit} value={editor.title}
                onBlur={titleField.onBlur} aria-invalid={Boolean(titleField.error)} aria-describedby={titleField.error ? `${titleId}-error` : undefined}
                onChange={(event) => setEditor({ ...editor, title: event.target.value })} />
              <FieldError id={`${titleId}-error`} error={titleField.error} />
            </div>
            <RuleTextEditor label="Texto do decreto" required rows={5} maxLength={decreeTextLimit} value={editor.text}
              {...validation.field('text')} onChange={(text) => setEditor({ ...editor, text })} />
          </fieldset>
          {error && <p className="rules-editor__error" role="alert">{error}</p>}
          <div className="rules-editor__actions">
            <button type="button" className="button button--quiet" disabled={pending} onClick={() => setEditor(null)}>Cancelar</button>
            <button type="submit" className="button button--primary" disabled={pending}>
              {editor.id ? 'Publicar nova versão' : canEdit ? 'Publicar decreto' : 'Enviar para aprovação'}
            </button>
          </div>
        </form>
      )}

      {currentView === 'proposals' && (
        <section className="rules-section" aria-labelledby={viewId}>
          <h3 id={viewId}>Propostas pendentes</h3>
          {!pendingProposals.length && <p className="rules-card rules-section__empty">Não tens propostas pendentes para consultar.</p>}
          {pendingProposals.map((proposal) => (
            <DecreeProposalCard key={proposal.id} proposal={proposal} pending={pending}
              error={decisionError?.id === proposal.id ? decisionError.message : undefined}
              onDecide={canEdit ? (approved) => void decide(proposal.id, approved) : undefined} />
          ))}
          {decidedProposals.length > 0 && (
            <details className="rules-card decree-card">
              <summary className="decree-summary">
                <span className="decree-summary__label"><strong>Propostas decididas</strong></span>
                <ChevronDown size={18} aria-hidden="true" />
              </summary>
              <div className="decree-card__body">
                {decidedProposals.map((proposal) => <DecreeProposalCard key={proposal.id} proposal={proposal} pending={false} />)}
              </div>
            </details>
          )}
        </section>
      )}

      {currentView === 'current' && (
        <section className="rules-section" aria-labelledby={viewId}>
          <h3 id={viewId}>Decretos em vigor</h3>
          {!decrees.length && <p className="rules-card rules-section__empty">Ainda não há decretos publicados.</p>}
          {decrees.map(({ id, versions }) => {
            const latest = versions[versions.length - 1];
            return (
              <details className="rules-card rules-card--linked decree-card" key={id} id={`official-content-${id}`} tabIndex={-1}>
                <summary className="decree-summary">
                  <span className="decree-summary__label">
                    <strong>{latest.title}</strong>
                    <span className="rules-version__byline"><VersionMetadata version={latest} /></span>
                  </span>
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
                <div className="decree-card__body">
                  <FormattedRuleText className="rules-version__text" value={latest.text} />
                  <div className="decree-card__links">
                    {versions.length > 1 && <a className="button button--quiet" href={getGroupDecreesHref(group.id, 'history', id)}>
                      <History size={16} aria-hidden="true" /> Ver versões anteriores
                    </a>}
                    {canEdit && !editor && (
                      <button type="button" className="button button--quiet" aria-label={`Editar decreto ${latest.title}`}
                        onClick={() => openEditor({ id, title: latest.title, text: latest.text, version: latest.version })}>
                        <Pencil size={15} aria-hidden="true" /> Editar
                      </button>
                    )}
                  </div>
                </div>
              </details>
            );
          })}
        </section>
      )}

      {currentView === 'history' && (
        <section className="rules-section" aria-labelledby={viewId}>
          <h3 id={viewId}>Histórico de versões</h3>
          {!archivedDecrees.length && !legacyDecrees?.length && <p className="rules-card rules-section__empty">Ainda não há versões anteriores para consultar.</p>}
          {archivedDecrees.map((decree) => <DecreeVersionArchive key={decree.id} decree={decree} groupId={group.id} />)}
          {!!legacyDecrees?.length && (
            <details className="rules-card rules-history">
              <summary>Decretos guardados anteriormente neste navegador</summary>
              <ol>{legacyDecrees.map(({ id, versions }) => {
                const latest = versions[versions.length - 1];
                return <li key={id}><strong>{latest.title}</strong><VersionByline version={latest} />
                  <FormattedRuleText className="rules-version__text" value={latest.text} />
                  <VersionHistory versions={versions} /></li>;
              })}</ol>
            </details>
          )}
        </section>
      )}
    </section>
  );
}
