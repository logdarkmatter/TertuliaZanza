import { useCallback, useEffect, useRef, useState } from 'react';
import { isGroupActivity } from './activity';
import type { Group } from './domain';
import { isGroupRules } from './rules';
import type { AccountClient, SharedGroupWorkspace } from './supabase';

export function useSharedGroups(client?: AccountClient) {
  const [workspace, setWorkspace] = useState<SharedGroupWorkspace>();
  const [loadError, setLoadError] = useState<string>();
  const activeRequest = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!client) return;
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    try {
      const { data, error } = await client.rpc('tz_group_workspace').abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (error || !data) throw error ?? new Error('Empty group workspace');
      setWorkspace(data);
      setLoadError(undefined);
    } catch {
      if (!request.signal.aborted) setLoadError('Não foi possível carregar os grupos. Tenta novamente.');
    } finally {
      if (activeRequest.current === request) activeRequest.current = null;
    }
  }, [client]);

  useEffect(() => {
    if (!client) return;
    function refreshVisible() {
      if (document.visibilityState === 'visible' && !activeRequest.current) void refresh();
    }
    void refresh();
    window.addEventListener('focus', refreshVisible);
    window.addEventListener('hashchange', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
      window.removeEventListener('focus', refreshVisible);
      window.removeEventListener('hashchange', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [client, refresh]);

  return { workspace, loadError, refresh };
}

type BrowserGroupFeatures = Pick<Group, 'activity' | 'rules'>;
export type BrowserGroupFeatureState = Record<string, BrowserGroupFeatures>;

export function readBrowserGroupFeatures(storageKey?: string): BrowserGroupFeatureState {
  if (!storageKey) return {};
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([id, features]) =>
      /^[0-9a-f-]{36}$/i.test(id) && features && typeof features === 'object' && !Array.isArray(features))
      .map(([id, features]) => [id, {
        activity: isGroupActivity(features.activity) ? features.activity : undefined,
        rules: isGroupRules(features.rules) ? features.rules : undefined,
      }]));
  } catch {
    return {};
  }
}

export function saveBrowserGroupFeatures(storageKey: string, group: Group, features: BrowserGroupFeatures) {
  const next = { ...readBrowserGroupFeatures(storageKey), [group.id]: features };
  window.localStorage.setItem(storageKey, JSON.stringify(next));
  return next;
}
