import { useCallback, useEffect, useRef, useState } from 'react';
import { getGroupAgendaPollsHref, getGroupEventHref } from './activity';
import { canManageGroup, isGroupMember } from './domain';
import type { Group } from './domain';
import type { AccountClient } from './supabase';

export type OfficialNotification = {
  kind: 'communication' | 'decree' | 'proposal' | 'zanza-award-open' | 'zanza-award-winner' | 'zanza-award-closed' | 'zanza-award-decide' | 'expulsion-open' | 'expulsion-result'
    | 'motion-support' | 'confidence-open' | 'censure-open' | 'confidence-result' | 'censure-result'
    | 'constitution-open' | 'constitution-result' | 'admission-vote' | 'admission-president' | 'admission-king'
    | 'admission-approved' | 'admission-rejected' | 'member-joined'
    | 'presidential-term-ending' | 'presidential-election-open' | 'presidential-election-result'
    | 'council-election-open' | 'council-election-result' | 'council-term-ended' | 'council-nominations-needed'
    | 'royal-term-ending' | 'royal-election-open' | 'royal-election-result' | 'agenda-poll-open' | 'agenda-poll-result'
    | 'model-election-open' | 'model-election-result'
    | 'nickname-nominations' | 'nickname-vote' | 'nickname-result';
  groupId: string;
  groupName: string;
  contentId: string;
  targetId?: string;
  eventId?: string;
  needsAdmissionVote?: boolean;
  ownAdmissionResult?: boolean;
  title: string;
  publishedAt: string;
};

const destinations: Record<OfficialNotification['kind'], { label: string; section: string }> = {
  communication: { label: 'Novo comunicado', section: 'communications' },
  decree: { label: 'Novo decreto', section: 'decrees' },
  proposal: { label: 'Proposta de decreto para aprovação', section: 'decrees' },
  'zanza-award-open': { label: 'Votação do Zanza de Ouro aberta', section: 'zanza-award' },
  'zanza-award-winner': { label: 'Vencedor do Zanza de Ouro', section: 'zanza-award' },
  'zanza-award-closed': { label: 'Resultado do Zanza de Ouro', section: 'zanza-award' },
  'zanza-award-decide': { label: 'Resultado do Zanza de Ouro por anunciar', section: 'zanza-award' },
  'expulsion-open': { label: 'Votação de expulsão aberta', section: 'members/expulsions' },
  'expulsion-result': { label: 'Resultado da expulsão', section: 'members/expulsions' },
  'motion-support': { label: 'Moção de censura à procura de apoios', section: 'motions' },
  'confidence-open': { label: 'Votação da moção de confiança aberta', section: 'motions' },
  'censure-open': { label: 'Votação da moção de censura aberta', section: 'motions' },
  'confidence-result': { label: 'Resultado da moção de confiança', section: 'motions' },
  'censure-result': { label: 'Resultado da moção de censura', section: 'motions' },
  'constitution-open': { label: 'Votação da constituição aberta', section: 'constitution' },
  'constitution-result': { label: 'Resultado da votação da constituição', section: 'constitution' },
  'admission-vote': { label: 'Pedido de entrada em votação', section: 'admissions' },
  'admission-president': { label: 'Pedido de entrada aguarda decisão do presidente', section: 'admissions' },
  'admission-king': { label: 'Pedido de entrada aguarda decisão do rei', section: 'admissions' },
  'admission-approved': { label: 'Pedido de entrada aprovado', section: 'admissions' },
  'admission-rejected': { label: 'Pedido de entrada rejeitado', section: 'admissions' },
  'member-joined': { label: 'Novo membro no grupo', section: 'members' },
  'presidential-term-ending': { label: 'Mandato presidencial a terminar', section: 'elections' },
  'presidential-election-open': { label: 'Eleição presidencial aberta', section: 'elections' },
  'presidential-election-result': { label: 'Resultado da eleição presidencial', section: 'elections' },
  'council-election-open': { label: 'Votação do Conselho Zanza aberta', section: 'executive/council' },
  'council-election-result': { label: 'Resultado da votação do Conselho Zanza', section: 'executive/council' },
  'council-term-ended': { label: 'Mandato do Conselho Zanza terminado', section: 'executive/council' },
  'council-nominations-needed': { label: 'Propõe o próximo Conselho Zanza', section: 'executive/council' },
  'royal-term-ending': { label: 'Reinado a terminar', section: 'elections' },
  'royal-election-open': { label: 'Eleição para rei aberta', section: 'elections' },
  'royal-election-result': { label: 'Resultado da eleição para rei', section: 'elections' },
  'agenda-poll-open': { label: 'Nova votação na agenda', section: 'agenda' },
  'agenda-poll-result': { label: 'Resultado da votação da agenda', section: 'agenda' },
  'model-election-open': { label: 'Votação para mudar o modelo aberta', section: 'elections' },
  'model-election-result': { label: 'Resultado da votação para mudar o modelo', section: 'elections' },
  'nickname-nominations': { label: 'Propõe a alcunha do presidente cessante', section: 'executive/history' },
  'nickname-vote': { label: 'Votação da alcunha aberta', section: 'executive/history' },
  'nickname-result': { label: 'Resultado da alcunha do mandato', section: 'executive/history' },
};

export function getOfficialNotificationLink(notice: OfficialNotification) {
  const { label, section } = destinations[notice.kind];
  const path = section === 'agenda' ? getGroupEventHref(notice.groupId, notice.eventId)
    : `#/groups/${notice.groupId}${section === 'overview' ? '' : `/${section}`}`;
  const noticeId = notice.targetId ?? notice.contentId;
  return {
    ...notice,
    id: `official:${notice.kind}:${notice.groupId}:${notice.contentId}`,
    label: notice.needsAdmissionVote && (notice.kind === 'admission-president' || notice.kind === 'admission-king')
      ? 'Pedido de entrada aguarda o teu voto ou decisão' : label,
    href: section === 'agenda' && !notice.eventId ? getGroupAgendaPollsHref(notice.groupId, noticeId)
      : `${path}?${new URLSearchParams({ notice: noticeId })}`,
  };
}

export function isAdmissionActionNotice(kind: string) {
  return kind === 'admission-vote' || kind === 'admission-president' || kind === 'admission-king';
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
      let { data, error } = await client.rpc('tz_official_notifications_with_zanza_awards').abortSignal(request.signal);
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_presidential_nicknames').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_admission_inbox').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_model_changes').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_agenda_polls').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_council_terms').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_term_settings').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_elections').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_admissions').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_motions').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications_with_expulsions').abortSignal(request.signal));
      }
      if (!request.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_official_notifications').abortSignal(request.signal));
      }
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
    const interval = window.setInterval(checkVisible, 15_000);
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
