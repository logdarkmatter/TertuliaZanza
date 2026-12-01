import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { BookOpen, FileText, Pencil, Plus } from 'lucide-react';
import { canManageGroup, isGroupMember } from './domain';
import type { Group, GroupFeatureProps, Person } from './domain';
import { FormattedRuleText, RuleTextEditor } from './RuleTextEditor';
import {
  constitutionTextLimit, decreeTextLimit, decreeTitleLimit, publishConstitution, publishDecree, reviseDecree,
} from './rules';
import type { DecreeDraft, GroupRules, RuleVersion } from './rules';
import './rules.css';

type UpdateRules = (apply: (rules: GroupRules | undefined) => GroupRules, message: string) => string | undefined;
type RulesSectionProps = { rules?: GroupRules; canEdit: boolean; actor: Person; updateRules: UpdateRules };
type DecreeEditor = DecreeDraft & { id?: string; version: number };

const publishDate = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function editingAccess(model: Group['model']) {
  if (model === 'monarchy') return 'O rei publica e edita as regras deste grupo.';
  return 'O presidente e os membros com poderes delegados publicam e editam as regras deste grupo.';
}

function VersionByline({ version }: { version: RuleVersion }) {
  return (
    <p className="rules-version__byline">
      Versão {version.version} <span aria-hidden="true">·</span> {version.authorName} <span aria-hidden="true">·</span>{' '}
      <time dateTime={version.publishedAt}>{publishDate.format(new Date(version.publishedAt))}</time>
    </p>
  );
}

function VersionHistory({ versions }: { versions: (RuleVersion & { title?: string })[] }) {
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

function DecreesSection({ rules, canEdit, actor, updateRules }: RulesSectionProps) {
  const [editor, setEditor] = useState<DecreeEditor | null>(null);
  const [error, setError] = useState('');
  const headingId = useId();
  const decrees = rules?.decrees ?? [];

  function openEditor(next: DecreeEditor) {
    setError('');
    setEditor(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;

    const { id, version, title, text } = editor;
    const draft = { title, text };
    const failure = updateRules(
      (latest) => id ? reviseDecree(latest, id, version, draft, actor) : publishDecree(latest, draft, actor),
      id ? 'Nova versão do decreto publicada.' : 'Decreto publicado.',
    );
    if (failure) {
      setError(failure);
      return;
    }
    setEditor(null);
  }

  return (
    <section className="rules-section" aria-labelledby={headingId}>
      <div className="rules-section__heading">
        <h2 id={headingId}><FileText size={23} aria-hidden="true" /> Decretos do grupo</h2>
        {canEdit && !editor && (
          <button type="button" className="button button--primary" onClick={() => openEditor({ version: 0, title: '', text: '' })}>
            <Plus size={18} aria-hidden="true" /> Novo decreto
          </button>
        )}
      </div>

      {canEdit && editor && (
        <form className="rules-card rules-editor" onSubmit={submit} onChange={() => setError('')}>
          <h3>{editor.id ? 'Editar decreto' : 'Novo decreto'}</h3>
          <label className="rules-editor__field">
            <span>Título do decreto</span>
            <input autoFocus required maxLength={decreeTitleLimit} value={editor.title}
              onChange={(event) => setEditor({ ...editor, title: event.target.value })} />
          </label>
          <RuleTextEditor label="Texto do decreto" required rows={5} maxLength={decreeTextLimit} value={editor.text}
            onChange={(text) => setEditor({ ...editor, text })} />
          {error && <p className="rules-editor__error" role="alert">{error}</p>}
          <div className="rules-editor__actions">
            <button type="button" className="button button--quiet" onClick={() => setEditor(null)}>Cancelar</button>
            <button type="submit" className="button button--primary">{editor.id ? 'Publicar nova versão' : 'Publicar decreto'}</button>
          </div>
        </form>
      )}

      {!decrees.length && <p className="rules-card rules-section__empty">Ainda não há decretos publicados.</p>}

      {decrees.map((decree) => {
        const latest = decree.versions[decree.versions.length - 1];
        return (
          <article className="rules-card" key={decree.id}>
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
    </section>
  );
}

function ConstitutionSection({ rules, canEdit, actor, updateRules }: RulesSectionProps) {
  const [editor, setEditor] = useState<{ text: string; version: number } | null>(null);
  const [error, setError] = useState('');
  const headingId = useId();
  const versions = rules?.constitution ?? [];
  const latest = versions.at(-1);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;

    const failure = updateRules(
      (previous) => publishConstitution(previous, editor.text, editor.version, actor),
      'Constituição publicada.',
    );
    if (failure) {
      setError(failure);
      return;
    }
    setEditor(null);
  }

  return (
    <section className="rules-section" aria-labelledby={headingId}>
      <div className="rules-section__heading">
        <h2 id={headingId}><BookOpen size={23} aria-hidden="true" /> Constituição</h2>
        {canEdit && !editor && (
          <button type="button" className="button button--primary" onClick={() => {
            setError('');
            setEditor({ text: latest?.text ?? '', version: latest?.version ?? 0 });
          }}>
            {latest ? <Pencil size={15} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
            {latest ? 'Editar constituição' : 'Criar constituição'}
          </button>
        )}
      </div>

      {canEdit && editor && (
        <form className="rules-card rules-editor" onSubmit={submit} onChange={() => setError('')}>
          <RuleTextEditor label="Texto da constituição" autoFocus required rows={8} maxLength={constitutionTextLimit} value={editor.text}
            onChange={(text) => setEditor({ ...editor, text })} />
          {error && <p className="rules-editor__error" role="alert">{error}</p>}
          <div className="rules-editor__actions">
            <button type="button" className="button button--quiet" onClick={() => setEditor(null)}>Cancelar</button>
            <button type="submit" className="button button--primary">{latest ? 'Publicar nova versão' : 'Publicar constituição'}</button>
          </div>
        </form>
      )}

      {latest ? (
        <article className="rules-card">
          <VersionByline version={latest} />
          <FormattedRuleText className="rules-version__text" value={latest.text} baseHeading={3} />
          <VersionHistory versions={versions} />
        </article>
      ) : <p className="rules-card rules-section__empty">O grupo ainda não publicou uma constituição.</p>}
    </section>
  );
}

export function GroupRulesPanel({ group, actor, onUpdate, section }: GroupFeatureProps & { section: 'decrees' | 'constitution' }) {
  if (!isGroupMember(group, actor.id)) return null;

  const canEdit = canManageGroup(group, actor.id);
  const updateRules: UpdateRules = (apply, message) => onUpdate((latest) => {
    if (!canManageGroup(latest, actor.id)) throw new Error('O teu papel atual permite consultar as regras do grupo.');
    return { ...latest, rules: apply(latest.rules) };
  }, message);
  const props = { rules: group.rules, canEdit, actor, updateRules };

  return (
    <div className="rules-panel">
      {section === 'decrees' ? <DecreesSection {...props} /> : <ConstitutionSection {...props} />}
      {!canEdit && <p className="rules-section__access">{editingAccess(group.model)}</p>}
    </div>
  );
}
