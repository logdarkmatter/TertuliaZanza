import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Megaphone, Plus } from 'lucide-react';
import { canManageGroup, canManageGroupOperations } from './domain';
import type { GroupFeatureProps } from './domain';
import { DecreesSection } from './GroupRulesPanel';
import type { DecreeView } from './GroupRulesPanel';
import { decideDecree, getOfficialContent, publishCommunication, submitDecree } from './officialContent';
import type { DecreeSubmission, OfficialContent, StateCommunication } from './officialContent';
import { FormattedRuleText, RuleTextEditor } from './RuleTextEditor';
import { decreeTextLimit, decreeTitleLimit } from './rules';
import type { Decree, DecreeDraft } from './rules';
import type { AccountClient } from './supabase';

const publicationDate = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function Communications({ canPublish, label, messages, onPublish }: {
  canPublish: boolean;
  label: string;
  messages: StateCommunication[];
  onPublish: (draft: DecreeDraft) => Promise<string | undefined>;
}) {
  const [draft, setDraft] = useState<DecreeDraft>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || pending) return;
    setPending(true);
    setError('');
    const failure = await onPublish(draft);
    setPending(false);
    if (failure) setError(failure);
    else setDraft(undefined);
  }

  return (
    <section className="rules-section" aria-labelledby="communications-heading">
      <header className="rules-section__heading">
        <h2 id="communications-heading"><Megaphone size={23} aria-hidden="true" /> {label}</h2>
        {canPublish && !draft && (
          <button type="button" className="button button--primary" onClick={() => setDraft({ title: '', text: '' })}>
            <Plus size={18} aria-hidden="true" /> Novo comunicado
          </button>
        )}
      </header>
      {canPublish && draft && (
        <form className="rules-card rules-editor" onSubmit={submit} onChange={() => setError('')}>
          <fieldset className="rules-editor__fields" disabled={pending}>
            <label className="rules-editor__field">
              <span>Título do comunicado</span>
              <input autoFocus required maxLength={decreeTitleLimit} value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
            </label>
            <RuleTextEditor label="Texto do comunicado" required rows={5} maxLength={decreeTextLimit} value={draft.text}
              onChange={(text) => setDraft({ ...draft, text })} />
          </fieldset>
          {error && <p className="rules-editor__error" role="alert">{error}</p>}
          <div className="rules-editor__actions">
            <button type="button" className="button button--quiet" disabled={pending} onClick={() => setDraft(undefined)}>Cancelar</button>
            <button type="submit" className="button button--primary" disabled={pending}>Publicar comunicado</button>
          </div>
        </form>
      )}
      {!messages.length && <p className="rules-card rules-section__empty">Ainda não há comunicados.</p>}
      {messages.map((message) => (
        <article className="rules-card rules-card--linked" key={message.id} id={`official-content-${message.id}`} tabIndex={-1}>
          <h3>{message.title}</h3>
          <p className="rules-version__byline">{message.authorName} ·{' '}
            <time dateTime={message.publishedAt}>{publicationDate.format(new Date(message.publishedAt))}</time>
          </p>
          <FormattedRuleText className="rules-version__text" value={message.text} />
        </article>
      ))}
    </section>
  );
}

export function GroupOfficialPanel({ group, actor, onUpdate, client, section, legacyDecrees, communicationsLabel, noticeId, decreeView }: GroupFeatureProps & {
  client?: AccountClient;
  section: 'decrees' | 'communications';
  legacyDecrees?: Decree[];
  communicationsLabel: string;
  noticeId?: string;
  decreeView?: DecreeView;
}) {
  const [shared, setShared] = useState<OfficialContent>();
  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState('');
  const request = useRef<AbortController | null>(null);
  const groupId = group.id;

  const refresh = useCallback(async () => {
    if (!client) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const { data, error } = await client.rpc('tz_group_official_content', { p_group_id: groupId }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (!data || error) throw error ?? new Error('Empty official content');
      setShared(data);
      setLoadError(false);
    } catch {
      if (!controller.signal.aborted) setLoadError(true);
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [client, groupId]);

  useEffect(() => {
    if (!client) return;
    void refresh();
    const onFocus = () => { if (!request.current) void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => {
      request.current?.abort();
      window.removeEventListener('focus', onFocus);
    };
  }, [client, refresh]);

  useEffect(() => {
    if (client && section === 'decrees' && noticeId && !request.current) void refresh();
  }, [client, section, noticeId, refresh]);

  async function write(action: PromiseLike<{ error: { code?: string; message: string } | null }>, message: string) {
    setNotice('');
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { error } = await action;
      await refresh();
      if (error) return ['22023', '42501', '40001'].includes(error.code ?? '') ? error.message : fallback;
      setNotice(message);
      return;
    } catch {
      return fallback;
    }
  }

  const canPublishDecrees = canManageGroup(group, actor.id);
  async function submit(draft: DecreeSubmission) {
    const message = draft.id ? 'Nova versão do decreto publicada.' : canPublishDecrees ? 'Decreto publicado.' : 'Proposta enviada para aprovação.';
    return client ? write(client.rpc('tz_submit_decree', {
      p_group_id: groupId, p_decree_id: draft.id ?? null, p_version: draft.version, p_title: draft.title, p_text: draft.text,
      p_proposal: !canPublishDecrees,
    }), message) : onUpdate((entry) => submitDecree(entry, actor, draft), message);
  }

  async function decide(id: string, approved: boolean) {
    const message = approved ? 'Decreto aprovado e publicado.' : 'Proposta rejeitada.';
    return client ? write(client.rpc('tz_decide_decree', {
      p_group_id: groupId, p_proposal_id: id, p_approved: approved,
    }), message) : onUpdate((entry) => decideDecree(entry, actor.id, id, approved), message);
  }

  async function publish(draft: DecreeDraft) {
    const message = 'Comunicado publicado.';
    return client ? write(client.rpc('tz_publish_communication', {
      p_group_id: groupId, p_title: draft.title, p_text: draft.text,
    }), message) : onUpdate((entry) => publishCommunication(entry, actor, draft), message);
  }

  const content = client ? shared : getOfficialContent(group, actor.id);
  const hasLinkedContent = section === 'communications' && Boolean(content?.communications.some(({ id }) => id === noticeId));

  useEffect(() => {
    if (!noticeId || !hasLinkedContent) return;
    const entry = document.getElementById(`official-content-${noticeId}`);
    entry?.focus({ preventScroll: true });
    entry?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, hasLinkedContent]);

  const previous = legacyDecrees?.filter((local) => {
    const published = content?.decrees.find(({ id }) => id === local.id);
    return !published || local.versions.some((version, index) => {
      const equivalent = published.versions[index];
      return !equivalent || version.title !== equivalent.title || version.text !== equivalent.text;
    });
  });
  return (
    <div className="rules-panel">
      {loadError && <p role="alert" className="rules-editor__error">Não foi possível carregar esta área.{' '}
        <button type="button" className="button button--quiet" onClick={() => void refresh()}>Tentar novamente</button>
      </p>}
      {!content && !loadError && <p role="status">A carregar…</p>}
      {notice && <p role="status">{notice}</p>}
      {content && (section === 'decrees'
        ? <DecreesSection group={group} actor={actor} content={content} legacyDecrees={previous} onSubmit={submit} onDecide={decide}
          view={decreeView} noticeId={noticeId} />
        : <Communications canPublish={canManageGroupOperations(group, actor.id)} label={communicationsLabel}
          messages={content.communications} onPublish={publish} />)}
    </div>
  );
}
