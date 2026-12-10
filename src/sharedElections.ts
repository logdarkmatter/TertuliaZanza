import { useCallback, useEffect, useRef, useState } from 'react';
import type { ElectionDraft, GovernanceState } from './governance';
import type { AccountClient } from './supabase';

export type SharedElectionState = Pick<GovernanceState, 'electionProposal' | 'elections'> & {
  executiveRevision: number;
  nextPresidentialElectionYear?: number;
  presidentialRoster?: boolean;
  presidentialTermStartedAt?: string;
  presidentialElectionAt?: string;
  termMonths?: number;
  termStartedAt?: string;
  regularElectionAt?: string;
  initialCouncilRequired?: number;
};
type ActionResult = string | undefined | Promise<string | undefined>;
export type ElectionActions = {
  propose: (draft: ElectionDraft) => ActionResult;
  support: (electionId: string) => ActionResult;
  withdraw: (electionId: string) => ActionResult;
  vote: (electionId: string, optionId: string) => ActionResult;
  close?: (electionId: string) => ActionResult;
};

export function useSharedElections(client: AccountClient | undefined, groupId: string | undefined,
  executiveRevision: number | undefined, refreshGroups: () => Promise<void>, termMonths?: number) {
  const [snapshot, setSnapshot] = useState<{ groupId: string; data?: SharedElectionState; error?: boolean }>();
  const active = useRef<AbortController | null>(null);
  const data = snapshot?.groupId === groupId ? snapshot?.data : undefined;
  const failed = snapshot?.groupId === groupId && snapshot?.error;
  const closesAt = data?.elections.find(({ status }) => status === 'open')?.closesAt;

  const refresh = useCallback(async () => {
    if (!client || !groupId) return;
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    try {
      const { data, error } = await client.rpc('tz_group_elections', { p_group_id: groupId }).abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (error || !data) throw error ?? new Error('Empty elections');
      if (data.executiveRevision !== executiveRevision) await refreshGroups();
      if (!request.signal.aborted) setSnapshot({ groupId, data });
    } catch {
      if (!request.signal.aborted) setSnapshot((previous) => ({
        groupId, error: true, data: previous?.groupId === groupId ? previous.data : undefined,
      }));
    } finally {
      if (active.current === request) active.current = null;
    }
  }, [client, groupId, executiveRevision, refreshGroups, termMonths]);

  useEffect(() => {
    if (!client || !groupId) return;
    const check = () => {
      if (!active.current && document.visibilityState === 'visible') void refresh();
    };
    void refresh();
    const interval = window.setInterval(check, 15_000);
    window.addEventListener('focus', check);
    window.addEventListener('hashchange', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      active.current?.abort();
      active.current = null;
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
      window.removeEventListener('hashchange', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [client, groupId, refresh]);

  useEffect(() => {
    if (!closesAt) return;
    const delay = Date.parse(closesAt) - Date.now();
    if (delay < 0 || delay > 2_147_483_000) return;
    const timeout = window.setTimeout(() => void refresh(), delay + 250);
    return () => window.clearTimeout(timeout);
  }, [closesAt, refresh]);

  if (!client || !groupId) return undefined;
  const args = { p_group_id: groupId };
  async function write(action: PromiseLike<{ error: { code?: string; message: string } | null }>) {
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { error } = await action;
      await refresh();
      if (error) return ['22023', '42501', '40001'].includes(error.code ?? '') ? error.message : fallback;
    } catch {
      return fallback;
    }
  }
  const actions: ElectionActions = {
    propose: (draft) => write(client.rpc('tz_propose_election', { ...args, p_draft: draft })),
    support: (id) => write(client.rpc('tz_support_election', { ...args, p_election_id: id })),
    withdraw: (id) => write(client.rpc('tz_withdraw_election', { ...args, p_election_id: id })),
    vote: (id, optionId) => write(client.rpc('tz_vote_in_election', { ...args, p_election_id: id, p_option_id: optionId })),
  };
  return { data, failed, actions, refresh };
}

export type SharedElections = NonNullable<ReturnType<typeof useSharedElections>>;
