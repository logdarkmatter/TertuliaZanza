import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { FileText, Pencil, Plus } from 'lucide-react';
import { canManageGroup, canManageGroupOperations } from './domain';
import type { GroupFeatureProps } from './domain';
import { FormattedRuleText, RuleTextEditor } from './RuleTextEditor';
import { decreeTextLimit, decreeTitleLimit } from './rules';
import type { Decree, RuleVersion } from './rules';
import type { DecreeSubmission, OfficialContent } from './officialContent';
import './rules.css';

const publishDate = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

export function VersionByline({ version }: { version: RuleVersion }) {
  return (
    <p className="rules-version__byline">
      Versão {version.version} <span aria-hidden="true">·</span> {version.authorName} <span aria-hidden="true">·</span>{' '}
      <time dateTime={version.publishedAt}>{publishDate.format(new Date(version.publishedAt))}</time>
    </p>
  );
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

export function DecreesSection({ group, actor, content, legacyDecrees, onSubmit, onDecide }: Pick<GroupFeatureProps, 'group' | 'actor'> & {
  content: OfficialContent;
  legacyDecrees?: Decree[];
  onSubmit: (draft: DecreeSubmission) => Promise<string | undefined>;
  onDecide: (id: string, approved: boolean) => Promise<string | undefined>;
}) {
  const [editor, setEditor] = useState<DecreeSubmission | null>(null);
  const [error, setError] = useState('');
  const [decisionError, setDecisionError] = useState('');
  const [pending, setPending] = useState(false);
  const headingId = useId();
  const { decrees, proposals } = content;
  const canEdit = canManageGroup(group, actor.id);
  const canPropose = canManageGroupOperations(group, actor.id);

  function openEditor(next: DecreeSubmission) {
    setError('');
    setEditor(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending) return;
    setPending(true);
    const failure = await onSubmit(editor);
    setPending(false);
    if (failure) setError(failure);
    else setEditor(null);
  }

  async function decide(id: string, approved: boolean) {
    if (pending) return;
    setPending(true);
    setDecisionError(await onDecide(id, approved) ?? '');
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

      {canPropose && editor && (!editor.id || canEdit) && (
        <form className="rules-card rules-editor" onSubmit={submit} onChange={() => setError('')}>
          <h3>{editor.id ? 'Editar decreto' : canEdit ? 'Novo decreto' : 'Proposta de decreto'}</h3>
          <fieldset className="rules-editor__fields" disabled={pending}>
            <label className="rules-editor__field">
              <span>Título do decreto</span>
              <input autoFocus required maxLength={decreeTitleLimit} value={editor.title}
                onChange={(event) => setEditor({ ...editor, title: event.target.value })} />
            </label>
            <RuleTextEditor label="Texto do decreto" required rows={5} maxLength={decreeTextLimit} value={editor.text}
              onChange={(text) => setEditor({ ...editor, text })} />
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

      {proposals.length > 0 && (
        <section className="rules-section" aria-label="Propostas de decreto">
          <h3>Propostas de decreto</h3>
          {decisionError && <p className="rules-editor__error" role="alert">{decisionError}</p>}
          {proposals.map((proposal) => (
            <article className="rules-card rules-card--linked" key={proposal.id} id={`official-content-${proposal.id}`}
              tabIndex={-1} aria-labelledby={`proposal-${proposal.id}`}>
              <h4 id={`proposal-${proposal.id}`}>{proposal.title}</h4>
              <p className="rules-version__byline">
                {proposal.authorName} · {proposal.status === 'pending' ? 'Pendente de aprovação' : proposal.status === 'approved' ? 'Aprovada' : 'Rejeitada'}
              </p>
              <FormattedRuleText className="rules-version__text" value={proposal.text} baseHeading={4} />
              {canEdit && proposal.status === 'pending' && (
                <div className="rules-editor__actions">
                  <button className="button button--quiet" type="button" disabled={pending} onClick={() => void decide(proposal.id, false)}>Rejeitar</button>
                  <button className="button button--primary" type="button" disabled={pending} onClick={() => void decide(proposal.id, true)}>Aprovar e publicar</button>
                </div>
              )}
            </article>
          ))}
        </section>
      )}

      {!decrees.length && <p className="rules-card rules-section__empty">Ainda não há decretos publicados.</p>}

      {decrees.map((decree) => {
        const latest = decree.versions[decree.versions.length - 1];
        return (
          <article className="rules-card rules-card--linked" key={decree.id} id={`official-content-${decree.id}`} tabIndex={-1}>
            <div className="rules-card__heading">
              <div><h3>{latest.title}</h3><VersionByline version={latest} /></div>
              {canEdit && !editor && (
                <button type="button" className="button button--quiet" aria-label={`Editar decreto ${latest.title}`}
                  onClick={() => openEditor({ id: decree.id, title: latest.title, text: latest.text, version: latest.version })}>
                  <Pencil size={15} aria-hidden="true" /> Editar
                </button>
              )}
            </div>
            <FormattedRuleText className="rules-version__text" value={latest.text} />
            <VersionHistory versions={decree.versions} />
          </article>
        );
      })}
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
  );
}
