import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, History, Search, Users } from 'lucide-react';
import type { Group, Person } from './domain';
import { getGovernanceState } from './governance';
import { PersonAvatar } from './ProfileAvatar';
import type { AccountClient } from './supabase';

type JourneyEvent = {
  id: string;
  kind: 'joined' | 'left' | 'office-assigned' | 'office-ended' | 'office-recorded' | 'first-president-confirmed'
    | 'founding-president' | 'president-elected' | 'president-model-election' | 'president-handover'
    | 'minister-approved' | 'minister-recorded' | 'presidential-nickname';
  title?: string;
  occurredAt?: string;
};

type MemberJourney = { joinedAt?: string; events: JourneyEvent[] };
export type GroupMemberJourneys = Record<string, MemberJourney>;

const dateFormat = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'medium', timeZone: 'Europe/Lisbon' });
const nameOrder = new Intl.Collator('pt-PT', { sensitivity: 'base' });
const journeyLabels: Record<JourneyEvent['kind'], string> = {
  joined: 'Entrada no grupo', left: 'Saída do grupo', 'office-assigned': 'Início do cargo',
  'office-ended': 'Fim do cargo', 'office-recorded': 'Cargo no executivo que terminou nesta data',
  'first-president-confirmed': 'Nomeação confirmada na criação do grupo', 'founding-president': 'Primeiro presidente do grupo',
  'president-elected': 'Eleito pelo grupo', 'president-model-election': 'Eleito na mudança de modelo',
  'president-handover': 'Assumiu por passagem do cargo', 'minister-approved': 'Nomeação aprovada pelo grupo',
  'minister-recorded': 'Nomeação recuperada para o percurso',
  'presidential-nickname': 'Alcunha do mandato presidencial',
};

function MemberDate({ value }: { value: string }) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

function searchKey(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-PT');
}

function useMemberJourneys(client: AccountClient | undefined, group: Group) {
  const [data, setData] = useState<GroupMemberJourneys>();
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const groupId = group.id;
  const version = group.executiveRevision;
  const roster = group.members.map(({ id }) => id).join(' ');

  const refresh = useCallback(async () => {
    if (!client) return;
    request.current?.abort();
    const active = new AbortController();
    request.current = active;
    try {
      const args = { p_group_id: groupId };
      let { data, error } = await client.rpc('tz_group_member_journeys_with_current_ministers', args).abortSignal(active.signal);
      if (!active.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_group_member_journeys_with_appointments', args).abortSignal(active.signal));
      }
      if (!active.signal.aborted && error?.code === 'PGRST202') {
        ({ data, error } = await client.rpc('tz_group_member_journeys', args).abortSignal(active.signal));
      }
      if (active.signal.aborted) return;
      if (error || !data) setFailed(true);
      else { setData(data); setFailed(false); }
    } catch {
      if (!active.signal.aborted) setFailed(true);
    } finally {
      if (request.current === active) request.current = null;
    }
  }, [client, groupId]);

  useEffect(() => {
    if (!client) return;
    function checkVisible() {
      if (!request.current && document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    window.addEventListener('focus', checkVisible);
    document.addEventListener('visibilitychange', checkVisible);
    return () => {
      request.current?.abort();
      window.removeEventListener('focus', checkVisible);
      document.removeEventListener('visibilitychange', checkVisible);
    };
  }, [client, refresh, roster, version]);

  return { data, failed, refresh };
}

function MemberTimeline({ journey }: { journey?: MemberJourney }) {
  const events = journey?.events ?? [];
  if (events.length === 0) return <p className="gv-muted">Ainda não há registos de percurso.</p>;
  return <ol className="member-timeline">
    {events.map((event) => <li key={event.id}>
      <div><strong>{event.kind === 'presidential-nickname' ? `«${event.title}»` : event.title ?? journeyLabels[event.kind]}</strong>
        {event.title && <p>{journeyLabels[event.kind]}</p>}
      </div>
      {event.occurredAt && <MemberDate value={event.occurredAt} />}
    </li>)}
  </ol>;
}

export function GroupMemberDirectory({ group, actor, client, noticeId }: {
  group: Group; actor: Person; client?: AccountClient; noticeId?: string;
}) {
  const [query, setQuery] = useState('');
  const [officesOnly, setOfficesOnly] = useState(false);
  const { data, failed, refresh } = useMemberJourneys(client, group);
  const governance = getGovernanceState(group);
  const queryKey = searchKey(query.trim());
  const members = [...group.members].sort((a, b) => nameOrder.compare(a.name, b.name)).map((person) => {
    const offices = group.roles.filter((role) => role.personId === person.id).map(({ title }) => title);
    if (governance.delegateId === person.id) offices.push(group.model === 'monarchy' ? 'Regente' : 'Presidente interino');
    return { person, offices: [...new Set(offices)] };
  });
  const officeholders = members.filter(({ offices }) => offices.length > 0).length;
  const visible = members.filter(({ person, offices }) => (!officesOnly || offices.length > 0) &&
    (!queryKey || [person.name, ...offices].some((value) => searchKey(value).includes(queryKey))));
  const linked = visible.some(({ person }) => person.id === noticeId);

  useEffect(() => {
    if (!noticeId) return;
    setQuery('');
    setOfficesOnly(false);
  }, [noticeId]);

  useEffect(() => {
    if (!linked) return;
    const target = document.getElementById(`group-member-${noticeId}`);
    if (!(target instanceof HTMLDetailsElement)) return;
    target.open = true;
    target.querySelector('summary')?.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  }, [noticeId, linked]);

  function journeyFor(memberId: string): MemberJourney | undefined {
    if (client) return data?.[memberId];
    const events = governance.history.flatMap((snapshot) => snapshot.roles.flatMap((role, index) =>
      role.personId === memberId ? [{ id: `${snapshot.id}:${index}`, title: role.title, kind: 'office-recorded' as const, occurredAt: snapshot.endedAt }] : []));
    return { events: events.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)) };
  }

  return <section className="members-directory" aria-labelledby="member-directory-heading">
    <header className="members-directory__toolbar">
      <div>
        <h3 id="member-directory-heading">Todos os membros</h3>
        <p><Users size={15} aria-hidden="true" /> {members.length} {members.length === 1 ? 'membro' : 'membros'} · {officeholders} com cargo</p>
      </div>
      <label className="members-directory__search"><Search size={18} aria-hidden="true" />
        <input type="search" aria-label="Pesquisar membros" placeholder="Nome ou cargo" autoFocus data-page-focus
          value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
    </header>
    {officeholders > 0 && <div className="members-directory__filters" role="group" aria-label="Filtrar membros">
      <button className="button button--quiet" type="button" aria-pressed={!officesOnly} onClick={() => setOfficesOnly(false)}>Todos</button>
      <button className="button button--quiet" type="button" aria-pressed={officesOnly} onClick={() => setOfficesOnly(true)}>Com cargo</button>
    </div>}
    {failed && <div className="gv-actions"><p className="gv-error" role="alert">Não foi possível carregar o percurso dos membros.</p>
      <button className="button button--quiet" type="button" onClick={() => void refresh()}>Tentar novamente</button></div>}
    {visible.length === 0 ? <p className="gv-card gv-muted">Nenhum membro corresponde à pesquisa.</p> :
      <ul className="members-directory__list" aria-label="Membros do grupo">
        {visible.map(({ person, offices }) => {
          const journey = journeyFor(person.id);
          return <li key={person.id}>
            <details className="member-card gv-notice-target" id={`group-member-${person.id}`}>
              <summary>
                <PersonAvatar person={person} className="avatar member-card__avatar" />
                <span className="member-card__identity">
                  <strong>{person.name}{person.id === actor.id && <small> · Tu</small>}</strong>
                  {journey?.joinedAt && <span>No grupo desde <MemberDate value={journey.joinedAt} /></span>}
                </span>
                <span className="member-card__offices">{offices.length > 0 ? offices.map((title) =>
                  <span className="member-card__office" key={title}>{title}</span>) : <span className="member-card__ordinary">Membro</span>}</span>
                <span className="member-card__expand"><span>Percurso</span><ChevronDown size={17} aria-hidden="true" /></span>
              </summary>
              <div className="member-card__history">
                <h4><History size={17} aria-hidden="true" /> Percurso no grupo</h4>
                {client && !data ? <p className="gv-muted">{failed ? 'Percurso indisponível.' : 'A carregar percurso…'}</p> : <MemberTimeline journey={journey} />}
              </div>
            </details>
          </li>;
        })}
      </ul>}
  </section>;
}
