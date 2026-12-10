import { useCallback, useEffect, useRef, useState } from 'react';
import { getLisbonDate } from './activity';
import type { EventPost, GossipPost } from './activity';
import type { AccountClient } from './supabase';

export type SharedSocialState = { eventPosts?: Record<string, EventPost[]>; gossip?: GossipPost[]; hasGossiped?: boolean };
export type SharedSocialSection = 'agenda' | 'gossip';
export type EventPostAction = 'create' | 'edit' | 'delete';

export function useSharedSocial(client: AccountClient | undefined, groupId: string, section: SharedSocialSection) {
  const [data, setData] = useState<SharedSocialState & { quotaDay?: string }>();
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!client) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const quotaDay = section === 'gossip' ? getLisbonDate() : undefined;
    try {
      const { data, error } = await client.rpc('tz_group_shared_social', { p_group_id: groupId, p_section: section }).abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (error || !data) {
        setError(error?.code === 'PGRST202' ? 'As publicações partilhadas ainda não estão disponíveis.' : 'Não foi possível carregar as publicações.');
        return;
      }
      setData({ ...data, quotaDay });
      setError('');
    } catch {
      if (!request.signal.aborted) setError('Não foi possível carregar as publicações.');
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [client, groupId, section]);

  useEffect(() => {
    if (!client) return;
    function checkVisible() {
      if (!pending.current && document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    const timer = window.setInterval(checkVisible, 15_000);
    window.addEventListener('focus', checkVisible);
    document.addEventListener('visibilitychange', checkVisible);
    return () => {
      pending.current?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', checkVisible);
      document.removeEventListener('visibilitychange', checkVisible);
    };
  }, [client, refresh]);

  const fallback = 'Não foi possível guardar a publicação. Tenta novamente.';

  async function save(write: PromiseLike<{ error: { code?: string; message: string } | null }>) {
    try {
      const { error } = await write;
      await refresh();
      return error ? (['22023', '42501'].includes(error.code ?? '') ? error.message : fallback) : undefined;
    } catch {
      return fallback;
    }
  }

  if (!client) return undefined;
  return {
    data, error, refresh,
    writeEventPost: (eventId: string, postId: string, action: EventPostAction, text?: string) => save(client.rpc('tz_write_event_post', {
      p_group_id: groupId, p_event_id: eventId, p_post_id: postId, p_action: action, p_text: text ?? null,
    })),
    publishGossip: (text: string) => save(client.rpc('tz_publish_shared_gossip', { p_group_id: groupId, p_text: text })),
  };
}

export type SharedSocialActions = ReturnType<typeof useSharedSocial>;
