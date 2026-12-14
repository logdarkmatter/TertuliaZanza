import { useCallback, useEffect, useState } from 'react';
import type { AccountClient } from './supabase';

export type AdminGossipPost = {
  id: string;
  groupId: string;
  groupName: string;
  text: string;
  publishedAt: string;
  hiddenAt?: string;
  moderatorName?: string;
  moderationReason?: string;
};

const loadError = 'Não foi possível carregar as publicações.';
const writeError = 'Não foi possível moderar a publicação. Tenta novamente.';

export function useAdminGossip(client?: AccountClient) {
  const [posts, setPosts] = useState<AdminGossipPost[]>();
  const [error, setError] = useState('');
  const [pendingId, setPendingId] = useState<string>();

  const refresh = useCallback(async () => {
    if (!client) return;
    try {
      const { data, error: rpcError } = await client.rpc('tz_admin_gossip_posts', { p_group_id: null });
      if (rpcError) {
        setError(rpcError.code === 'PGRST202'
          ? 'A moderação de gossip ainda não está disponível.'
          : rpcError.code === '42501' ? 'A moderação está reservada à administração da plataforma.' : loadError);
        return;
      }
      setPosts(Array.isArray(data) ? data : []);
      setError('');
    } catch {
      setError(loadError);
    }
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function setHidden(post: AdminGossipPost, hidden: boolean) {
    if (!client || pendingId) return;
    setPendingId(post.id);
    setError('');
    try {
      const { error: rpcError } = await client.rpc('tz_moderate_gossip', {
        p_post_id: post.id,
        p_hidden: hidden,
        p_reason: null,
      });
      if (rpcError) {
        setError(['22023', '42501'].includes(rpcError.code ?? '') ? rpcError.message : writeError);
        return;
      }
      await refresh();
    } catch {
      setError(writeError);
    } finally {
      setPendingId(undefined);
    }
  }

  return { posts, error, pendingId, refresh, setHidden };
}
