import { useEffect, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  BookOpen, CalendarDays, Check, ChevronRight, Compass, FileText, Globe, KeyRound, Landmark, LayoutGrid,
  LockKeyhole, MapPin, Menu, MessagesSquare, Moon, Plus, Search, ShieldCheck, Sun, UserRound, Users, Vote, X,
} from 'lucide-react';
import { AccountAccess } from './AccountAccess';
import { AccountProfilePage } from './AccountProfilePage';
import { authenticateAccount, changeAccountPassword, getAccountProfile, hasAccountPassword, registerAccount, updateAccountProfile, updateGroupMemberIdentity } from './accounts';
import type { AccountPasswordInput, AccountProfileInput, AccountRegistrationInput } from './accounts';
import { getEventAgendaPeriod, getGroupEventHistory, getGroupEventHref, getLisbonDate } from './activity';
import { getApplicantRequest, requiresAdmissionApproval } from './admissions';
import { AdminPanel } from './AdminPanel';
import { AccountNotifications, GroupActivityPanel } from './GroupActivityPanel';
import { AdmissionApplicantView, GroupAdmissionsPanel, MyAdmissionRequests } from './GroupAdmissionsPanel';
import { CreateGroupDialog, JoinCodeDialog } from './GroupDialogs';
import { GroupDetail, GroupInviteCard } from './GroupDetail';
import { ElectionSummary } from './ElectionSummary';
import { ElectionsPanel } from './ElectionsPanel';
import { ExecutivePanel } from './ExecutivePanel';
import { GroupRulesPanel } from './GroupRulesPanel';
import { getNextElectionDeadline, settleDueElections } from './governance';
import {
  canCloseGroup, closeGroup, createGroup, currentUser, formatModel, getCover, getDemoPeople, isGroupMember, isPlatformAdmin, joinByCode, joinGroup,
  loadState, prototypeStorageKey, resolveGroupId, saveState,
} from './domain';
import type { Group, GroupFeatureProps, GroupInput, GroupJoinResult, Person, State } from './domain';
import { getAccessDestination, getShareUrl } from './share';
import { accountConfiguration } from './supabase';
import { AccountStatus, SupabaseAccess } from './SupabaseAccess';
import type { SignedInAccount } from './SupabaseAccess';

type Page = 'home' | 'discover' | 'agenda' | 'admin' | 'profile';
type AccessMode = 'login' | 'register';
type Route = { page: Page } | { page: 'group'; id: string; section: GroupSection; eventId?: string }
  | { page: 'join'; code: string } | { page: AccessMode; next?: string };
type GroupChange = (state: State) => { state: State; group: Group; status?: GroupJoinResult['status'] };
const profileSessionKey = 'tertulia:demo-profile';
const signedOutProfile = 'signed-out';
const themeStorageKey = 'tertulia:theme';
type Theme = 'light' | 'dark';

const navigation = [
  { page: 'home', href: '#/', label: 'Os meus grupos', icon: LayoutGrid },
  { page: 'discover', href: '#/discover', label: 'Descobrir', icon: Compass },
  { page: 'agenda', href: '#/calendar', label: 'Agenda', icon: CalendarDays },
  { page: 'profile', href: '#/profile', label: 'O meu perfil', icon: UserRound },
  { page: 'admin', href: '#/admin', label: 'Administração', icon: ShieldCheck },
] as const;

const groupSections = [
  { id: 'overview', label: 'Visão geral', icon: LayoutGrid },
  { id: 'admissions', label: 'Convites', icon: KeyRound },
  { id: 'decrees', label: 'Decretos', icon: FileText },
  { id: 'constitution', label: 'Constituição', icon: BookOpen },
  { id: 'elections', label: 'Eleições', icon: Vote },
  { id: 'executive', label: 'Executivo', icon: Landmark },
  { id: 'agenda', label: 'Agenda', icon: CalendarDays },
  { id: 'gossip', label: 'Gossip', icon: MessagesSquare },
] as const;
type GroupSection = (typeof groupSections)[number]['id'] | 'executive-history';

function readRoute(): Route {
  const fragment = window.location.hash.slice(1);
  const address = fragment.startsWith('/') ? fragment : window.location.pathname + window.location.search;
  const [pathname, query] = address.split('?', 2);
  const path = pathname.replace(/\/+$/, '');
  if (path === '/discover' || path === '/descobrir') return { page: 'discover' };
  if (path === '/calendar' || path === '/agenda') return { page: 'agenda' };
  if (path === '/admin') return { page: 'admin' };
  if (path === '/profile') return { page: 'profile' };
  if (path === '/login' || path === '/register') {
    return { page: path === '/login' ? 'login' : 'register', next: getAccessDestination(new URLSearchParams(query).get('next')) };
  }
  if (path === '/join') return { page: 'join', code: new URLSearchParams(query).get('code') ?? '' };
  const groupPath = /^\/(?:groups|tertulia)\/([^/]+)(?:\/(executive\/history|agenda\/[^/]+|[^/]+))?$/.exec(path);
  if (groupPath) {
    const area = groupPath[2];
    const eventId = area?.startsWith('agenda/') ? area.slice('agenda/'.length) : undefined;
    const section = eventId ? 'agenda' : area === 'executive/history' || area === 'executive-history' ? 'executive-history'
      : groupSections.find((entry) => entry.id === area)?.id ?? 'overview';
    return { page: 'group', id: resolveGroupId(groupPath[1]), section, eventId };
  }
  return { page: 'home' };
}

function groupLink(group: Pick<Group, 'id'>, section: GroupSection = 'overview') {
  const path = section === 'executive-history' ? '/executive/history' : section === 'overview' ? '' : `/${section}`;
  return `#/groups/${group.id}${path}`;
}

function destinationAfterAccess(route: Route): string | undefined {
  if (route.page === 'login' || route.page === 'register') return route.next;
  if (route.page === 'group') return route.eventId ? getGroupEventHref(route.id, route.eventId) : groupLink(route, route.section);
  if (route.page === 'join') return `#/join?${new URLSearchParams({ code: route.code })}`;
  return navigation.find((entry) => entry.page === route.page && entry.page !== 'home')?.href;
}

function accessLink(mode: AccessMode, next?: string) {
  return `#/${mode}${next ? `?${new URLSearchParams({ next })}` : ''}`;
}

function readAccessRoute() {
  const route = readRoute();
  const mode = route.page === 'login' || route.page === 'register' ? route.page : undefined;
  return { mode, next: destinationAfterAccess(route) };
}

function readAccountSession(state: State): string | null {
  const defaultProfile = hasAccountPassword(state, currentUser.id) ? null : currentUser.id;
  try {
    const saved = window.sessionStorage.getItem(profileSessionKey);
    return saved === signedOutProfile ? null : saved ?? defaultProfile;
  } catch {
    return defaultProfile;
  }
}

function resolveTimedElections(state: State): State {
  const now = Date.now();
  const groups = state.groups.map((group) => settleDueElections(group, now));
  return groups.some((group, index) => group !== state.groups[index]) ? { ...state, groups } : state;
}

function readCurrentState(): State {
  return resolveTimedElections(loadState());
}

function Avatar({ person, size = 'small' }: { person: Person; size?: 'small' | 'profile' }) {
  return (
    <span className={`avatar avatar--${size}`} style={{ backgroundColor: person.color }} aria-hidden="true">
      {person.initials}
    </span>
  );
}

function Sidebar({ groups, route, open, onCreate, onClose, actor, people, onProfileChange }: {
  groups: Group[]; route: Route; open: boolean; onCreate: () => void; onClose: () => void;
  actor: Person; people: Person[]; onProfileChange: (id: string) => void;
}) {
  return (
    <aside className={`sidebar${open ? ' sidebar--open' : ''}`} id="sidebar">
      <div className="sidebar__brand-row">
        <a className="brand" href="#/" onClick={onClose} aria-label="Tertúlia Zanza, início">
          <span className="brand__symbol" aria-hidden="true">TZ</span>
          <span className="brand__wordmark">tertúlia zanza<span className="brand__dot">.</span></span>
        </a>
        <button className="icon-button sidebar__close" type="button" onClick={onClose} aria-label="Fechar menu">
          <X size={21} />
        </button>
      </div>

      <nav className="sidebar__nav" aria-label="Navegação principal">
        {navigation.filter(({ page }) => page !== 'admin' || isPlatformAdmin(actor.id)).map(({ page, label, href, icon: Icon }) => (
          <a key={page} href={href} aria-current={route.page === page ? 'page' : undefined} onClick={onClose}>
            <Icon size={19} strokeWidth={1.75} /> {label}
          </a>
        ))}
      </nav>

      <div className="sidebar__groups">
        <div className="sidebar__groups-heading">
          <p>Grupos</p>
          <button className="icon-button sidebar__add" type="button" onClick={onCreate} aria-label="Criar outro grupo">
            <Plus size={17} />
          </button>
        </div>
        <nav className="sidebar__group-list" aria-label="Os teus grupos">
          {groups.map((group) => (
            <a key={group.id} href={groupLink(group)} onClick={onClose}
              aria-current={route.page === 'group' && route.id === group.id ? 'page' : undefined}>
              <span className={`group-tile group-tile--${group.model}`}>
                <img src={getCover(group)} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />
              </span>
              <span>{group.name}</span>
            </a>
          ))}
        </nav>
      </div>

      <div className="sidebar__profile">
        {people.some((person) => person.id === actor.id) ? (
          <>
            <Avatar person={actor} size="profile" />
            <div className="sidebar__profile-select">
              <label htmlFor="demo-profile">Perfil de demonstração</label>
              <select id="demo-profile" value={actor.id} onChange={(event) => onProfileChange(event.target.value)}>
                {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </div>
          </>
        ) : (
          <a className="sidebar__account" href="#/profile" onClick={onClose} aria-label={`Perfil de ${actor.name}`}>
            <Avatar person={actor} size="profile" />
            <span><strong>{actor.name}</strong><span>Conta de teste</span></span>
          </a>
        )}
      </div>
    </aside>
  );
}

function GroupCard({ group, onJoin }: { group: Group; onJoin?: () => void }) {
  const isPrivate = group.visibility === 'private';
  const VisibilityIcon = isPrivate ? LockKeyhole : Globe;
  return (
    <article className="group-card">
      <div className={`group-card__cover group-card__cover--${group.model}`}>
        <img src={getCover(group)} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />
        <span className="visibility-tag"><VisibilityIcon size={13} />{isPrivate ? 'Privado' : 'Público'}</span>
      </div>
      <div className="group-card__content">
        <div className="group-card__meta">
          <span className={`model-tag model-tag--${group.model}`}>{formatModel(group.model)}</span>
          {group.location && <span className="group-card__location"><MapPin size={13} />{group.location}</span>}
        </div>
        <h3><a className="group-card__link" href={groupLink(group)}>{group.name}</a></h3>
        <p>{group.description || 'Ainda sem descrição.'}</p>
        <div className="group-card__bottom">
          <div className="group-card__members">
            {onJoin ? (
              <Users size={17} strokeWidth={1.7} />
            ) : (
              <div className="avatar-stack">{group.members.slice(0, 3).map((person) => <Avatar key={person.id} person={person} />)}</div>
            )}
            <span>{group.members.length} {group.members.length === 1 ? 'membro' : 'membros'}</span>
          </div>
          {onJoin ? (
            <button className="button button--soft group-card__join" type="button" onClick={onJoin}
              aria-label={`Aderir a ${group.name}`}>
              Aderir
            </button>
          ) : <ChevronRight className="group-card__chevron" size={19} aria-hidden="true" />}
        </div>
      </div>
    </article>
  );
}

function getEvents(groups: Group[]) {
  return groups.flatMap((group) => getGroupEventHistory(group).map((event) => ({ group, event })))
    .sort((a, b) => `${a.event.date}T${a.event.time}`.localeCompare(`${b.event.date}T${b.event.time}`));
}

function EventList({ entries, emptyMessage }: { entries: ReturnType<typeof getEvents>; emptyMessage: string }) {
  if (!entries.length) {
    return <div className="empty-state"><CalendarDays size={24} aria-hidden="true" /><p>{emptyMessage}</p></div>;
  }

  return (
    <div className="events">
      {entries.map(({ group, event }) => {
        const date = new Date(`${event.date}T12:00:00`);
        const month = new Intl.DateTimeFormat('pt-PT', { month: 'short' }).format(date).replace('.', '');
        return (
          <article className="event-row" key={`${group.id}-${event.id}`}>
            <time className="event-row__date" dateTime={event.date}>
              <strong>{date.getDate()}</strong><span>{month}</span>
            </time>
            <div className="event-row__text"><h3>{event.title}</h3><p>{group.name}{event.cancelled && ' · Cancelado'}</p></div>
            <p className="event-row__location">
              {event.location && <><MapPin size={17} aria-hidden="true" />{event.location}</>}
              {event.time && <time dateTime={`${event.date}T${event.time}`}>{event.time}</time>}
            </p>
            <a href={getGroupEventHref(group.id, event.id)} className="button button--quiet" aria-label={`Ver evento ${event.title}`}>Ver evento</a>
          </article>
        );
      })}
    </div>
  );
}

function AccountAgenda({ groups }: { groups: Group[] }) {
  const [period, setPeriod] = useState<'upcoming' | 'past'>('upcoming');
  const today = getLisbonDate();
  const entries = getEvents(groups).filter(({ event }) => getEventAgendaPeriod(event, today) === period);
  if (period === 'past') entries.reverse();

  return (
    <>
      <div className="page-heading"><h1>Agenda</h1><p>Os encontros dos teus grupos.</p></div>
      <div className="agenda-periods" role="group" aria-label="Filtrar agenda">
        <button type="button" className={`button ${period === 'upcoming' ? 'button--soft' : 'button--quiet'}`}
          aria-pressed={period === 'upcoming'} onClick={() => setPeriod('upcoming')}>Próximos</button>
        <button type="button" className={`button ${period === 'past' ? 'button--soft' : 'button--quiet'}`}
          aria-pressed={period === 'past'} onClick={() => setPeriod('past')}>Passados</button>
      </div>
      <EventList entries={entries} emptyMessage={period === 'upcoming' ? 'Ainda não tens próximos encontros.' : 'Ainda não tens eventos passados.'} />
    </>
  );
}

function Home({ groups, admissionGroups, actorId, onCreate }: {
  groups: Group[]; admissionGroups: Group[]; actorId: string; onCreate: () => void;
}) {
  const today = getLisbonDate();
  const upcoming = getEvents(groups).filter(({ event }) => getEventAgendaPeriod(event, today) === 'upcoming').slice(0, 1);

  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero__content">
          <h1 id="hero-title"><span>Os teus amigos.</span><span>As vossas regras.</span></h1>
          <p>Junta a tua malta num grupo e escolham como o querem gerir.</p>
          <div className="hero__actions">
            <button className="button button--primary" type="button" onClick={onCreate}><Plus size={19} /> Criar grupo</button>
            <a className="button button--hero" href="#/discover">Descobrir grupos</a>
          </div>
        </div>
        <div className="hero__art" aria-hidden="true" />
      </section>

      <section className="home-section" aria-labelledby="my-groups-title">
        <div className="section-heading">
          <h2 id="my-groups-title">Os meus grupos</h2>
          <span>{groups.length} {groups.length === 1 ? 'grupo' : 'grupos'}</span>
        </div>
        {groups.length ? (
          <div className="group-grid">{groups.map((group) => <GroupCard group={group} key={group.id} />)}</div>
        ) : (
          <div className="empty-state"><Users size={24} /><p>Ainda não fazes parte de nenhum grupo.</p></div>
        )}
      </section>

      <MyAdmissionRequests groups={admissionGroups} actorId={actorId} />

      {upcoming.length > 0 && (
        <section className="home-section home-section--agenda" aria-labelledby="next-event-title">
          <div className="section-heading"><h2 id="next-event-title">Próximo encontro</h2><a href="#/calendar">Ver agenda</a></div>
          <EventList entries={upcoming} emptyMessage="Ainda não tens próximos encontros." />
        </section>
      )}
    </>
  );
}

function searchText(value: string) {
  return value.toLocaleLowerCase('pt-PT').normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();
}

function Discover({ groups, actorId, onJoin }: { groups: Group[]; actorId: string; onJoin: (group: Group) => void }) {
  const [query, setQuery] = useState('');
  const term = searchText(query);
  const results = groups.filter((group) => group.visibility === 'public' &&
    searchText(`${group.name} ${group.description} ${group.location ?? ''}`).includes(term));

  return (
    <>
      <div className="page-heading">
        <h1>Descobrir grupos</h1>
        <p>Encontra um grupo público a que te queiras juntar.</p>
      </div>
      <label className="search-box"><Search size={19} />
        <input type="search" placeholder="Procurar grupos" aria-label="Procurar grupos" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {results.length > 0 ? (
        <div className="group-grid">{results.map((group) => (
          <GroupCard key={group.id} group={group} onJoin={isGroupMember(group, actorId) ? undefined : () => onJoin(group)} />
        ))}</div>
      ) : <div className="empty-state"><Search size={24} /><p>Não encontrámos grupos para esta pesquisa.</p></div>}
    </>
  );
}

function GroupTabs({ group, section }: { group: Group; section: GroupSection }) {
  const pending = requiresAdmissionApproval(group)
    ? (group.admissionRequests ?? []).filter((request) => request.status === 'pending').length : 0;
  return (
    <nav className="group-tabs" aria-label="Áreas do grupo">
      {groupSections.map(({ id, label, icon: Icon }) => (
        <a key={id} href={groupLink(group, id)} aria-current={section === id || (id === 'executive' && section === 'executive-history') ? 'page' : undefined}>
          <Icon size={17} aria-hidden="true" />{label}
          {id === 'admissions' && pending > 0 && <span className="group-tabs__count" aria-label={`${pending} ${pending === 1 ? 'pedido pendente' : 'pedidos pendentes'}`}>{pending}</span>}
        </a>
      ))}
    </nav>
  );
}

function GroupSectionPanel({ section, eventId, invitation, ...props }: GroupFeatureProps & {
  section: GroupSection; eventId?: string; invitation?: ReactNode;
}) {
  switch (section) {
    case 'admissions':
      return <GroupAdmissionsPanel {...props} invitation={invitation} />;
    case 'decrees':
    case 'constitution':
      return <GroupRulesPanel {...props} section={section} />;
    case 'elections':
      return <ElectionsPanel {...props} />;
    case 'executive':
    case 'executive-history':
      return <ExecutivePanel {...props} section={section === 'executive' ? 'management' : 'history'}
        managementHref={groupLink(props.group, 'executive')} historyHref={groupLink(props.group, 'executive-history')} />;
    case 'agenda':
    case 'gossip':
      return <GroupActivityPanel {...props} section={section} eventId={eventId} />;
    default:
      return null;
  }
}

function PrototypeApp({ account }: { account?: SignedInAccount }) {
  const groupStorageKey = account?.storageKey ?? prototypeStorageKey;
  const [state, setState] = useState(() => loadState(groupStorageKey));
  const [actorId, setActorId] = useState(() => account ? null : readAccountSession(state));
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  const [route, setRoute] = useState(readRoute);
  const [dialog, setDialog] = useState<'create' | 'join' | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean }>();
  const [inviteFallback, setInviteFallback] = useState<{ code: string; url: string }>();

  useEffect(() => {
    function onNavigate() {
      setRoute(readRoute());
      setSidebarOpen(false);
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', onNavigate);
    return () => window.removeEventListener('hashchange', onNavigate);
  }, []);

  useEffect(() => {
    function syncStorage(event: StorageEvent) {
      if (event.storageArea !== window.localStorage) return;
      if (event.key === themeStorageKey || event.key === null) setTheme(event.newValue === 'dark' ? 'dark' : 'light');
      if (event.key === groupStorageKey || event.key === null) setState(loadState(groupStorageKey));
    }
    window.addEventListener('storage', syncStorage);
    return () => window.removeEventListener('storage', syncStorage);
  }, [groupStorageKey]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#111c16' : '#f8faf5');
  }, [theme]);

  useEffect(() => {
    const deadline = getNextElectionDeadline(state.groups);
    if (deadline === undefined) return;

    let timer: number;
    function schedule(nextDeadline: number) {
      timer = window.setTimeout(() => {
        if (Date.now() < nextDeadline) {
          schedule(nextDeadline);
          return;
        }
        const latest = loadState(groupStorageKey);
        const resolved = resolveTimedElections(latest);
        try {
          if (resolved !== latest) saveState(resolved, groupStorageKey);
          setState(resolved);
        } catch (error) {
          setToast({ text: error instanceof Error ? error.message : 'Não foi possível guardar o apuramento.', error: true });
        }
      }, Math.min(2_147_483_647, Math.max(0, nextDeadline - Date.now())));
    }
    schedule(deadline);
    return () => window.clearTimeout(timer);
  }, [groupStorageKey, state]);

  useEffect(() => {
    if (!sidebarOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setSidebarOpen(false);
    }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [sidebarOpen]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(undefined), 4800);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const { id: realId, name: realName, initials: realInitials, color: realColor } = account?.profile ?? {};
  useEffect(() => {
    if (!realId || !realName || !realInitials || !realColor) return;
    const latest = loadState(groupStorageKey);
    const updated = updateGroupMemberIdentity(latest, { id: realId, name: realName, initials: realInitials, color: realColor });
    if (updated === latest) return;
    try {
      saveState(updated, groupStorageKey);
      setState(updated);
    } catch (error) {
      setToast({ text: error instanceof Error ? error.message : 'Não foi possível atualizar o nome nos grupos.', error: true });
    }
  }, [groupStorageKey, realColor, realId, realInitials, realName]);

  const people = getDemoPeople(state);
  const activeActor: Person | undefined = account
    ? { id: account.profile.id, name: account.profile.name, initials: account.profile.initials, color: account.profile.color }
    : people.find((person) => person.id === actorId);
  const demoShortcutAvailable = !hasAccountPassword(state, currentUser.id);
  const accessMode = !account && (route.page === 'login' || route.page === 'register') ? route.page : undefined;
  const nextAfterAccess = !activeActor || accessMode ? destinationAfterAccess(route) : undefined;

  function setAccountSession(id: string | null) {
    setActorId(id);
    setSidebarOpen(false);
    setDialog(null);
    setToast(undefined);
    try { window.sessionStorage.setItem(profileSessionKey, id ?? signedOutProfile); } catch { /* The session remains available in this tab while the app stays open. */ }
  }

  function completeAccess(id: string) {
    setAccountSession(id);
    window.location.replace(nextAfterAccess ?? '#/profile');
  }

  async function signIn(email: string, password: string) {
    try {
      const account = await authenticateAccount(loadState(), email, password, currentUser, loadState);
      if (!account) return 'O e-mail ou a palavra-passe estão incorretos.';
      setState(loadState());
      completeAccess(account.id);
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível iniciar sessão.';
    }
  }

  async function signUp(input: AccountRegistrationInput) {
    try {
      const { state: next, profile } = await registerAccount(readCurrentState(), input, readCurrentState);
      saveState(next);
      setState(next);
      completeAccess(profile.id);
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível criar a conta de teste.';
    }
  }

  if (!activeActor || accessMode) {
    const mode = accessMode ?? 'login';
    return <AccountAccess key={mode} mode={mode} onLogin={signIn} onRegister={signUp}
      onDemo={demoShortcutAvailable ? () => completeAccess(currentUser.id) : undefined}
      onBack={activeActor ? () => { window.location.hash = '#/profile'; } : undefined}
      loginHref={accessLink('login', nextAfterAccess)} registerHref={accessLink('register', nextAfterAccess)} />;
  }

  const actor = activeActor;
  const demoPeople = account ? [] : people.filter((person) => person.id === currentUser.id ? demoShortcutAvailable :
    !state.profiles?.some((profile) => profile.id === person.id && profile.email));
  const activeGroups = state.groups.filter((entry) => !entry.archived);
  const groups = activeGroups.filter((entry) => isGroupMember(entry, actor.id));
  const group = route.page === 'group' ? activeGroups.find((entry) => entry.id === route.id) : undefined;
  const executiveAdministrator = route.page === 'group' && (route.section === 'executive' || route.section === 'executive-history') && isPlatformAdmin(actor.id);
  const visibleGroup = group && (group.visibility === 'public' || isGroupMember(group, actor.id) || executiveAdministrator) ? group : undefined;
  const joined = visibleGroup ? isGroupMember(visibleGroup, actor.id) : false;
  const ownRequest = group?.visibility === 'private' && !joined && !executiveAdministrator
    ? getApplicantRequest(group, actor.id) : undefined;
  const activeItem = navigation.find((item) => item.page === (route.page === 'join' ? 'home' : route.page));
  const ThemeIcon = theme === 'dark' ? Sun : Moon;
  const themeLabel = theme === 'dark' ? 'Modo claro' : 'Modo escuro';

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try { window.localStorage.setItem(themeStorageKey, next); } catch { /* The preference still applies in this tab. */ }
  }

  function changeProfile(id: string) {
    if (account) return;
    setAccountSession(id);
    if (route.page === 'admin' && !isPlatformAdmin(id)) window.location.hash = '#/';
  }

  function signOut() {
    setAccountSession(null);
    window.location.replace('#/login');
  }

  function saveProfile(input: AccountProfileInput) {
    try {
      const { state: next } = updateAccountProfile(readCurrentState(), actor, input);
      saveState(next);
      setState(next);
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível guardar o perfil.';
    }
  }

  async function saveAccountPassword(input: AccountPasswordInput) {
    try {
      const next = await changeAccountPassword(readCurrentState(), actor, input, readCurrentState);
      saveState(next);
      setState(next);
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível guardar a palavra-passe.';
    }
  }

  function openCreate() {
    setSidebarOpen(false);
    setDialog('create');
  }

  function closeJoin() {
    setDialog(null);
    if (route.page === 'join') window.location.replace('#/');
  }

  function changeGroup(action: GroupChange, message: string) {
    try {
      const result = action(resolveTimedElections(loadState(groupStorageKey)));
      saveState(result.state, groupStorageKey);
      setState(result.state);
      setDialog(null);
      const destination = route.page === 'group' && route.id === result.group.id && route.eventId
        ? getGroupEventHref(result.group.id, route.eventId) : groupLink(result.group);
      if (route.page === 'join') window.location.replace(destination);
      else window.location.hash = destination;
      setToast({ text: result.status === 'requested' ? 'Pedido de entrada registado.' : message });
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível guardar a alteração.';
    }
  }

  function updateGroup(id: string, update: (entry: Group) => Group, success?: string, administrator = false) {
    try {
      const latest = resolveTimedElections(loadState(groupStorageKey));
      const entry = latest.groups.find((candidate) => candidate.id === id);
      if (!entry || (administrator ? !isPlatformAdmin(actor.id) : entry.archived || !isGroupMember(entry, actor.id))) {
        throw new Error('O perfil atual não tem acesso a esta ação.');
      }
      const updated = update(entry);
      const next = { ...latest, groups: latest.groups.map((candidate) => candidate.id === id ? updated : candidate) };
      saveState(next, groupStorageKey);
      setState(next);
      if (success) setToast({ text: success });
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível guardar a alteração.';
    }
  }

  function submitGroup(input: GroupInput) {
    return changeGroup((previous) => createGroup(previous, input, actor), 'Grupo criado.');
  }

  function submitCode(code: string) {
    return changeGroup((previous) => joinByCode(previous, code, actor), 'Já fazes parte do grupo.');
  }

  function joinPublicGroup(entry: Group) {
    const error = changeGroup((previous) => joinGroup(previous, entry.id, actor), 'Já fazes parte do grupo.');
    if (error) setToast({ text: error, error: true });
  }

  function closeCurrentGroup(entry: Group) {
    const error = updateGroup(entry.id, (current) => closeGroup(current, actor.id), 'Grupo encerrado.');
    if (!error) window.location.hash = '#/';
    return error;
  }

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setToast({ text: 'Código copiado.' });
    } catch {
      setToast({ text: 'Seleciona o código no perfil para o copiares.', error: true });
    }
  }

  async function copyInviteLink(code: string) {
    const url = getShareUrl(`/join?${new URLSearchParams({ code })}`);
    try {
      await navigator.clipboard.writeText(url);
      setInviteFallback(undefined);
      setToast({ text: 'Link de convite copiado.' });
    } catch {
      setInviteFallback({ code, url });
      setToast({ text: 'O link de convite está disponível para copiar no perfil do grupo.' });
    }
  }

  return (
    <div className="app-shell">
      <a href="#content" className="skip-link" onClick={(event) => {
        event.preventDefault();
        document.getElementById('content')?.focus();
      }}>Saltar para o conteúdo</a>
      <Sidebar groups={groups} route={route} open={sidebarOpen} onCreate={openCreate} onClose={() => setSidebarOpen(false)}
        actor={actor} people={demoPeople} onProfileChange={changeProfile} />
      {sidebarOpen && <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} aria-hidden="true" />}
      <div className="app-main">
        <header className="topbar">
          <div className="topbar__path">
            <button className="icon-button topbar__menu" type="button" aria-label="Abrir menu" aria-expanded={sidebarOpen}
              aria-controls="sidebar" onClick={() => setSidebarOpen(true)}><Menu size={22} /></button>
            {activeItem ? <><activeItem.icon className="topbar__section-icon" size={17} /> <span>{activeItem.label}</span></> : (
              <><a href="#/">Grupos</a><ChevronRight size={15} /><span>{visibleGroup?.name ?? (ownRequest ? group?.name : undefined) ?? 'Grupo'}</span></>
            )}
          </div>
          <div className="topbar__actions">
            <button className="button button--quiet topbar__theme" type="button" title={`Ativar ${themeLabel.toLowerCase()}`}
              aria-label={`Ativar ${themeLabel.toLowerCase()}`} onClick={toggleTheme}>
              <ThemeIcon size={17} strokeWidth={1.8} aria-hidden="true" /> <span>{themeLabel}</span>
            </button>
            <AccountNotifications key={actor.id} groups={groups} actor={actor} />
            <button className="button button--quiet topbar__join" type="button" aria-label="Entrar com código" onClick={() => setDialog('join')}>
              <KeyRound size={17} strokeWidth={1.8} aria-hidden="true" />
              <span className="topbar__join-label" aria-hidden="true">Entrar com código</span>
              <span className="topbar__join-label--compact" aria-hidden="true">Código</span>
            </button>
            <a className="topbar__account" href="#/profile" aria-label="Abrir o meu perfil" title="O meu perfil">
              <Avatar person={actor} />
            </a>
          </div>
        </header>
        <main className="workspace" id="content" tabIndex={-1}>
          {(route.page === 'home' || route.page === 'join') && (
            <Home groups={groups} admissionGroups={activeGroups} actorId={actor.id} onCreate={openCreate} />
          )}
          {route.page === 'discover' && <Discover groups={activeGroups} actorId={actor.id} onJoin={joinPublicGroup} />}
          {route.page === 'agenda' && <AccountAgenda groups={groups} />}
          {route.page === 'profile' && <AccountProfilePage key={actor.id} isDemo={!account} profile={account?.profile ?? getAccountProfile(state, actor)} groups={groups}
            hasPassword={!!account || hasAccountPassword(state, actor.id)} onChangePassword={account?.onChangePassword ?? saveAccountPassword}
            onSave={account?.onSave ?? saveProfile} onLogout={account?.onLogout ?? signOut} />}
          {route.page === 'admin' && (isPlatformAdmin(actor.id) ? (
            <AdminPanel groups={state.groups} people={people} actor={actor}
              onUpdate={(id, update, success) => updateGroup(id, update, success, true)} />
          ) : <div className="page-heading"><h1>Área reservada</h1><a className="button button--soft" href="#/">Voltar aos grupos</a></div>)}
          {route.page === 'group' && (group && ownRequest && ownRequest.status !== 'approved' ? (
            <AdmissionApplicantView group={group} request={ownRequest} onRetry={() => setDialog('join')} />
          ) : visibleGroup ? (
            <GroupDetail group={visibleGroup} joined={joined} actor={actor}
              onJoin={visibleGroup.visibility === 'public' ? () => joinPublicGroup(visibleGroup) : undefined}
              onCloseGroup={joined && canCloseGroup(visibleGroup, actor.id) ? () => closeCurrentGroup(visibleGroup) : undefined}
              overviewActions={joined && route.section === 'overview' ? <ElectionSummary group={visibleGroup} actor={actor}
                electionsHref={groupLink(visibleGroup, 'elections')} /> : undefined}
              onUpdate={(update, success) => updateGroup(visibleGroup.id, update, success)}
              navigation={joined ? <GroupTabs group={visibleGroup} section={route.section} /> : executiveAdministrator ? (
                <div><a className="button button--quiet" href="#/admin">Voltar à administração</a></div>
              ) : undefined}>
              {(joined || executiveAdministrator) && route.section !== 'overview' ? (
                <GroupSectionPanel key={`${visibleGroup.id}:${actor.id}:${route.section}:${route.eventId ?? ''}`} section={route.section}
                  eventId={route.eventId} group={visibleGroup} actor={actor}
                  invitation={joined && route.section === 'admissions' ? (
                    <GroupInviteCard group={visibleGroup} onCopy={copyCode} onCopyInviteLink={copyInviteLink}
                      inviteLinkFallback={inviteFallback && inviteFallback.code === visibleGroup.code ? inviteFallback.url : undefined} />
                  ) : undefined}
                  onUpdate={(update, success) => updateGroup(visibleGroup.id, update, success, executiveAdministrator)} />
              ) : null}
            </GroupDetail>
          ) : (
            <div className="page-heading"><h1>Grupo indisponível</h1><p>Usa um código de convite ou escolhe um grupo público.</p>
              <a className="button button--soft" href="#/discover">Descobrir grupos</a>
            </div>
          ))}
        </main>
      </div>
      {dialog === 'create' && route.page !== 'join' && <CreateGroupDialog onClose={() => setDialog(null)} onSubmit={submitGroup} />}
      {(dialog === 'join' || route.page === 'join') && <JoinCodeDialog key={route.page === 'join' ? `invite:${route.code}` : 'manual-join'}
        initialCode={route.page === 'join' ? route.code : undefined} onClose={closeJoin} onSubmit={submitCode} />}
      {toast && <div className={`toast${toast.error ? ' toast--error' : ''}`} role="status">{toast.error ? null : <Check size={17} />}{toast.text}</div>}
    </div>
  );
}

export function App() {
  if (accountConfiguration.mode === 'demo') return <PrototypeApp />;
  if (accountConfiguration.mode === 'unconfigured') {
    return (
      <AccountStatus title="Ligação ao Supabase indisponível">
        <p>Configura o URL do projeto e a chave pública do Supabase para acederes à aplicação.</p>
      </AccountStatus>
    );
  }
  return (
    <SupabaseAccess client={accountConfiguration.client} project={accountConfiguration.project}
      readAccessRoute={readAccessRoute} accessLink={accessLink}
      renderApp={(account) => <PrototypeApp key={account.profile.id} account={account} />} />
  );
}
