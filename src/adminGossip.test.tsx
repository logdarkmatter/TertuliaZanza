import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useAdminGossip } from './adminGossip';
import type { AccountClient } from './supabase';

type RpcResponse = { data: unknown; error: { code?: string; message: string } | null };

function clientWith(rpc: (name: string, args: Record<string, unknown>) => Promise<RpcResponse>) {
  return { rpc } as unknown as AccountClient;
}

const post = {
  id: 'post-1',
  groupId: 'group-1',
  groupName: 'Grupo de teste',
  text: 'Uma publicação',
  publishedAt: '2026-12-13T10:00:00.000Z',
};

const hiddenPost = { ...post, hiddenAt: '2026-12-14T10:00:00.000Z', moderatorName: 'Administração' };

describe('useAdminGossip', () => {
  it('loads every publication and hides one through the admin RPC', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: [post], error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: [hiddenPost], error: null });

    const client = clientWith(rpc);
    const { result } = renderHook(() => useAdminGossip(client));

    await waitFor(() => expect(result.current.posts).toHaveLength(1));
    expect(rpc).toHaveBeenCalledWith('tz_admin_gossip_posts', { p_group_id: null });

    await act(async () => {
      await result.current.setHidden(result.current.posts![0], true);
    });

    expect(rpc).toHaveBeenCalledWith('tz_moderate_gossip', {
      p_post_id: 'post-1',
      p_hidden: true,
      p_reason: null,
    });
    await waitFor(() => expect(result.current.posts?.[0]?.hiddenAt).toBe('2026-12-14T10:00:00.000Z'));
    expect(result.current.error).toBe('');
  });

  it('explains when the account cannot moderate', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'A moderação está reservada à administração da plataforma.' },
    });

    const client = clientWith(rpc);
    const { result } = renderHook(() => useAdminGossip(client));

    await waitFor(() => expect(result.current.error)
      .toBe('A moderação está reservada à administração da plataforma.'));
    expect(result.current.posts).toBeUndefined();
  });

  it('does nothing without a hosted client', () => {
    const { result } = renderHook(() => useAdminGossip());

    expect(result.current.posts).toBeUndefined();
    expect(result.current.error).toBe('');
  });
});
