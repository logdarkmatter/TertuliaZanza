import { useCallback, useEffect, useRef, useState } from 'react';
import { canManageGroup, canManageGroupOperations } from './domain';
import type { GroupFeatureProps } from './domain';
import { GroupCommunications } from './GroupCommunications';
import { DecreesSection } from './GroupRulesPanel';
import type { DecreeView } from './GroupRulesPanel';
import { decideDecree, getOfficialContent, publishCommunication, submitDecree } from './officialContent';
import type { DecreeSubmission, OfficialContent } from './officialContent';
import type { Decree, DecreeDraft } from './rules';
import type { AccountClient } from './supabase';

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
    if (client && noticeId && !request.current) void refresh();
  }, [client, noticeId, refresh]);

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
        : <GroupCommunications canPublish={canManageGroupOperations(group, actor.id)} sendsEmail={Boolean(client)} label={communicationsLabel}
          messages={content.communications} noticeId={noticeId} onPublish={publish} />)}
    </div>
  );
}
