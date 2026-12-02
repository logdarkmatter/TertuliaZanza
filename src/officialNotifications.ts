import { useCallback, useEffect, useRef, useState } from 'react';
import { canManageGroup, isGroupMember } from './domain';
import type { Group } from './domain';
import type { AccountClient } from './supabase';

export type OfficialNotification = {
  kind: 'communication' | 'decree' | 'proposal';
  groupId: string;
  groupName: string;
  contentId: string;
  title: string;
  publishedAt: string;
};

const labels: Record<OfficialNotification['kind'], string> = {
  communication: 'Novo comunicado',
  decree: 'Novo decreto',
  proposal: 'Proposta de decreto para aprovação',
};

export function getOfficialNotificationLink(notice: OfficialNotification) {
  const section = notice.kind === 'communication' ? 'communications' : 'decrees';
  return {
    ...notice,
    id: `official:${notice.kind}:${notice.groupId}:${notice.contentId}`,
    label: labels[notice.kind],
    href: `#/groups/${notice.groupId}/${section}?${new URLSearchParams({ notice: notice.contentId })}`,
  };
}

export function getDemoOfficialNotifications(groups: Group[], actorId: string): OfficialNotification[] {
  return groups.flatMap((group) => {
    if (group.archived || !isGroupMember(group, actorId)) return [];
    const base = { groupId: group.id, groupName: group.name };
    const notices: OfficialNotification[] = (group.communications ?? []).map(({ id, title, publishedAt }) =>
      ({ ...base, kind: 'communication', contentId: id, title, publishedAt }));
    for (const { id, versions } of group.rules?.decrees ?? []) {
      const first = versions[0];
      if (first && group.createdAt && Date.parse(first.publishedAt) > Date.parse(group.createdAt)) {
        notices.push({ ...base, kind: 'decree', contentId: id, title: first.title, publishedAt: first.publishedAt });
      }
    }
    if (group.model !== 'assembly' && canManageGroup(group, actorId)) {
      for (const { id, title, submittedAt, status } of group.decreeProposals ?? []) {
        if (status === 'pending') notices.push({ ...base, kind: 'proposal', contentId: id, title, publishedAt: submittedAt });
      }
    }
    return notices;
  });
}

export function useOfficialNotifications(client?: AccountClient) {
  const [notices, setNotices] = useState<OfficialNotification[]>([]);
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!client || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    try {
      const { data, error } = await client.rpc('tz_official_notifications').abortSignal(request.signal);
      if (!request.signal.aborted && !error && data) setNotices(data);
    } catch {
      // The next refresh can retry without clearing the inbox.
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [client]);

  useEffect(() => {
    if (!client) return;
    function checkVisible() {
      if (document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    const interval = window.setInterval(checkVisible, 60_000);
    window.addEventListener('focus', checkVisible);
    document.addEventListener('visibilitychange', checkVisible);
    return () => {
      pending.current?.abort();
      pending.current = null;
      window.clearInterval(interval);
      window.removeEventListener('focus', checkVisible);
      document.removeEventListener('visibilitychange', checkVisible);
    };
  }, [client, refresh]);

  return { notices, refresh };
}
