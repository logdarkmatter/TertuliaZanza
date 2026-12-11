import { useCallback, useEffect, useRef, useState } from 'react';
import type { EventInput, EventResponse, EventScope, SharedCalendar } from './activity';
import type { AccountClient } from './supabase';

export type HostedCalendarActions = {
  unavailable: boolean;
  onSave: (event: EventInput, id: string, create: boolean) => Promise<string | undefined>;
  onRespond: (id: string, response: EventResponse) => Promise<string | undefined>;
  onCancel: (id: string, scope?: EventScope) => Promise<string | undefined>;
};

export function useSharedCalendars(client?: AccountClient) {
  const [calendars, setCalendars] = useState<Record<string, SharedCalendar>>({});
  const [calendarError, setCalendarError] = useState(false);
  const pending = useRef<AbortController | null>(null);

  const refreshCalendars = useCallback(async () => {
    if (!client) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    try {
      const { data, error } = await client.rpc('tz_shared_calendars').abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (error || !data) throw error;
      setCalendars(data);
      setCalendarError(false);
    } catch {
      if (!request.signal.aborted) setCalendarError(true);
    }
  }, [client]);

  useEffect(() => {
    if (!client) return;
    const check = () => {
      if (document.visibilityState === 'visible') void refreshCalendars();
    };
    void refreshCalendars();
    const interval = window.setInterval(check, 60_000);
    window.addEventListener('focus', check);
    window.addEventListener('hashchange', check);
    return () => {
      pending.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
      window.removeEventListener('hashchange', check);
    };
  }, [client, refreshCalendars]);

  return { calendars, calendarError, refreshCalendars };
}
