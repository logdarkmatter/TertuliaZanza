import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  BookOpen, CalendarDays, Check, ChevronDown, ChevronRight, CircleHelp, Compass, FileText, Globe, KeyRound, Landmark, LayoutGrid,
  LockKeyhole, MapPin, Megaphone, Menu, MessagesSquare, Moon, Plus, Scale, Search, ShieldCheck, Sun, Trophy, UserRound, Users, Vote, X,
} from 'lucide-react';
import { AccountAccess } from './AccountAccess';
import { AccountProfilePage } from './AccountProfilePage';
import type { ProfileSection } from './AccountProfilePage';
import { useAccountAvatar, useSharedAvatarUrls } from './accountAvatar';
import { authenticateAccount, changeAccountPassword, deleteDemoAccount, getAccountProfile, hasAccountPassword, registerAccount, updateAccountProfile } from './accounts';
import type { AccountPasswordInput, AccountProfileInput, AccountRegistrationInput } from './accounts';
import { getAgendaEvents, getEventAgendaPeriod, getGroupAgendaPollsHref, getGroupEventHistory, getGroupEventHref, getLisbonDate } from './activity';
import { getAdmissionAction, getApplicantRequest } from './admissions';
import { AdminPanel } from './AdminPanel';
import { Brand } from './Brand';
import { AccountNotifications, GroupActivityPanel } from './GroupActivityPanel';
import { AdmissionApplicantView, GroupAdmissionsPanel, MyAdmissionRequests } from './GroupAdmissionsPanel';
import { CreateGroupDialog, JoinCodeDialog } from './GroupDialogs';
import { GroupDetail, GroupInviteCard } from './GroupDetail';
import { GroupMembersPanel } from './GroupMembersPanel';
import { getGroupMotionsHref, GroupMotionsPanel } from './GroupMotionsPanel';
import type { MotionView } from './GroupMotionsPanel';
import { HelpPage, PublicHelpPage } from './HelpPage';
import { LegalPage, PublicLegalPage } from './LegalPage';
import type { GroupIdentityChanges } from './GroupDetail';
import { ElectionSummary } from './ElectionSummary';
import { ErrorBoundary } from './ErrorBoundary';
import { getGroupElectionsHref } from './electionLinks';
import type { ElectionView } from './electionLinks';
import { ElectionsPanel } from './ElectionsPanel';
import { ExecutivePanel } from './ExecutivePanel';
import { GroupConstitutionPanel } from './GroupConstitutionPanel';
import { GroupOfficialPanel } from './GroupOfficialPanel';
import { getGroupDecreesHref } from './GroupRulesPanel';
import type { DecreeView } from './GroupRulesPanel';
import { AvatarDirectory, PersonAvatar } from './ProfileAvatar';
import { nominationError, PresidentialDrafts, PresidentialInvitation } from './PresidentialNominations';
import { getGovernanceState, getNextElectionDeadline, settleDueElections } from './governance';
import { getPlainRuleText } from './RuleTextEditor';
import type { Decree, RuleVersion } from './rules';
import {
  canCloseGroup, closeGroup, createGroup, currentUser, formatModel, getCover, getDemoPeople, getGroupLeaderId, isGroupMember, isPlatformAdmin,
  joinByCode, joinGroup, leaveGroup,
  loadState, prototypeStorageKey, resolveGroupId, saveState,
} from './domain';
import type { Group, GroupFeatureProps, GroupInput, GroupJoinResult, Person, State } from './domain';
import { getAccessDestination, getHelpHref, getShareUrl } from './share';
import { readBrowserGroupFeatures, saveBrowserGroupFeatures, useSharedGroups } from './sharedGroups';
import { useSharedCalendars } from './sharedCalendars';
import type { HostedCalendarActions } from './sharedCalendars';
import { useSharedElections } from './sharedElections';
import type { SharedElections } from './sharedElections';
import { accountConfiguration } from './supabase';
import type { AccountClient, SharedGroupJoin } from './supabase';
import { AccountStatus, SupabaseAccess } from './SupabaseAccess';
import type { SignedInAccount } from './SupabaseAccess';
import { useAccountTheme } from './theme';
import { ZanzaAwardPanel } from './ZanzaAwardPanel';

type Page = 'home' | 'discover' | 'agenda' | 'admin' | 'drafts';
type AccessMode = 'login' | 'register';
type LegalRoute = 'privacy' | 'terms';
type Route = { page: Page } | {
  page: 'group'; id: string; section: GroupSection; eventId?: string; noticeId?: string;
  agendaView?: 'polls'; electionView?: ElectionView; motionView?: MotionView; decreeView?: DecreeView;
}
  | { page: 'profile'; section: ProfileSection }
  | { page: LegalRoute }
  | { page: 'join'; code: string } | { page: 'presidency'; token: string } | { page: AccessMode | 'help'; next?: string };
type GroupChange = (state: State) => { state: State; group: Group; status?: GroupJoinResult['status'] };
type SharedWriteError = { code?: string; message: string };
type SharedWrite<T = unknown> = PromiseLike<{ data: T | null; error: SharedWriteError | null }>;
type HostedAdmission = {
  onVote: (id: string, value: 'yes' | 'no') => Promise<string | undefined>;
  onDecide: (id: string, approved: boolean) => Promise<string | undefined>;
  onRefresh: () => Promise<void>;
};
const profileSessionKey = 'tertulia:demo-profile';
const signedOutProfile = 'signed-out';

const navigation = [
  { page: 'home', href: '#/', label: 'Os meus grupos', icon: LayoutGrid },
  { page: 'drafts', href: '#/drafts', label: 'Rascunhos', icon: FileText },
  { page: 'discover', href: '#/discover', label: 'Descobrir', icon: Compass },
  { page: 'agenda', href: '#/calendar', label: 'Agenda', icon: CalendarDays },
  { page: 'profile', href: '#/profile', label: 'O meu perfil', icon: UserRound },
  { page: 'help', href: '#/help', label: 'Ajuda e FAQ', icon: CircleHelp },
  { page: 'admin', href: '#/admin', label: 'Administração', icon: ShieldCheck },
] as const;

const groupSections = [
  { id: 'overview', label: 'Visão geral', icon: LayoutGrid, menu: 'main' },
  { id: 'constitution', label: 'Constituição', icon: BookOpen, menu: 'main' },
  { id: 'agenda', label: 'Agenda', icon: CalendarDays, menu: 'main' },
  { id: 'members', label: 'Membros', icon: Users, menu: 'main' },
  { id: 'admissions', label: 'Convites', icon: KeyRound, menu: 'main' },
  { id: 'executive', label: 'Executivo', icon: Landmark, menu: 'governance' },
  { id: 'elections', label: 'Eleições', icon: Vote, menu: 'governance' },
  { id: 'motions', label: 'Moções', icon: Scale, menu: 'governance' },
  { id: 'decrees', label: 'Decretos', icon: FileText, menu: 'governance' },
  { id: 'communications', label: 'Comunicações', icon: Megaphone, menu: 'governance' },
  { id: 'gossip', label: 'Gossip', icon: MessagesSquare, menu: 'social' },
  { id: 'zanza-award', label: 'Zanza de Ouro', icon: Trophy, menu: 'social' },
] as const;
type GroupSection = (typeof groupSections)[number]['id'] | 'executive-history' | 'executive-council' | 'members-expulsions';
const communicationsLabels: Record<Group['model'], string> = {
  presidential: 'Comunicados de Estado',
  monarchy: 'Comunicados da Coroa',
  assembly: 'Comunicados da Assembleia',
};

function readRoute(): Route {
  const fragment = window.location.hash.slice(1);
  const address = fragment.startsWith('/') ? fragment : window.location.pathname + window.location.search;
  const [pathname, query] = address.split('?', 2);
  const path = pathname.replace(/\/+$/, '');
  if (path === '/discover' || path === '/descobrir') return { page: 'discover' };
  if (path === '/calendar' || path === '/agenda') return { page: 'agenda' };
  if (path === '/admin') return { page: 'admin' };
  if (path === '/profile' || path === '/profile/security') return { page: 'profile', section: path === '/profile' ? 'details' : 'security' };
  if (path === '/drafts') return { page: 'drafts' };
  if (path === '/help' || path === '/ajuda' || path === '/faq') return { page: 'help', next: getAccessDestination(new URLSearchParams(query).get('next')) };
  if (path === '/privacidade' || path === '/privacy') return { page: 'privacy' };
  if (path === '/termos' || path === '/terms') return { page: 'terms' };
  if (path === '/presidency') return { page: 'presidency', token: new URLSearchParams(query).get('token') ?? '' };
  if (path === '/login' || path === '/register') {
    return { page: path === '/login' ? 'login' : 'register', next: getAccessDestination(new URLSearchParams(query).get('next')) };
  }
  if (path === '/join') return { page: 'join', code: new URLSearchParams(query).get('code') ?? '' };
  const groupPath = /^\/(?:groups|tertulia)\/([^/]+)(?:\/(executive\/(?:history|council)|members\/expulsions|agenda\/[^/]+|[^/]+))?$/.exec(path);
  if (groupPath) {
    const area = groupPath[2];
    const eventId = area?.startsWith('agenda/') ? area.slice('agenda/'.length) : undefined;
    const section = eventId ? 'agenda'
      : area === 'executive/history' || area === 'executive-history' ? 'executive-history'
      : area === 'executive/council' ? 'executive-council' : area === 'members/expulsions' ? 'members-expulsions'
        : groupSections.find((entry) => entry.id === area)?.id ?? 'overview';
    const params = new URLSearchParams(query);
    const noticeId = ['overview', 'agenda', 'admissions', 'constitution', 'decrees', 'communications', 'zanza-award', 'members', 'members-expulsions', 'motions', 'elections', 'executive-council', 'executive-history'].includes(section)
      ? params.get('notice') ?? undefined : undefined;
    const agendaView = section === 'agenda' && !eventId && (params.get('view') === 'polls' || noticeId) ? 'polls' : undefined;
    const view = params.get('view');
    const electionView = section === 'elections' && (view === 'proposals' || view === 'voting' || view === 'results') ? view : undefined;
    const motionView = section === 'motions' && (view === 'confidence' || view === 'censure' || view === 'results') ? view : undefined;
    const decreeView = section === 'decrees' && (view === 'current' || view === 'proposals' || view === 'history') ? view : undefined;
    return { page: 'group', id: resolveGroupId(groupPath[1]), section, eventId, noticeId, agendaView, electionView, motionView, decreeView };
  }
  return { page: 'home' };
}

function groupLink(group: Pick<Group, 'id'>, section: GroupSection = 'overview') {
  const path = section === 'executive-history' ? '/executive/history'
    : section === 'executive-council' ? '/executive/council' : section === 'members-expulsions' ? '/members/expulsions'
      : section === 'overview' ? '' : `/${section}`;
  return `#/groups/${group.id}${path}`;
}

function destinationAfterAccess(route: Route): string | undefined {
  if (route.page === 'login' || route.page === 'register' || route.page === 'help') return route.next;
  if (route.page === 'profile' && route.section === 'security') return '#/profile/security';
  if (route.page === 'group') {
    if (route.agendaView === 'polls') return getGroupAgendaPollsHref(route.id, route.noticeId);
    if (route.section === 'elections') return getGroupElectionsHref(route.id, route.electionView, route.noticeId);
    if (route.section === 'motions') return getGroupMotionsHref(route.id, route.motionView, route.noticeId);
    if (route.section === 'decrees') return getGroupDecreesHref(route.id, route.decreeView, route.noticeId);
    const link = route.eventId ? getGroupEventHref(route.id, route.eventId) : groupLink(route, route.section);
    return route.noticeId ? `${link}?${new URLSearchParams({ notice: route.noticeId })}` : link;
  }
  if (route.page === 'join') return `#/join?${new URLSearchParams({ code: route.code })}`;
  if (route.page === 'presidency') return `#/presidency?${new URLSearchParams({ token: route.token })}`;
  return navigation.find((entry) => entry.page === route.page && entry.page !== 'home')?.href;
}

function accessLink(mode: AccessMode, next?: string) {
  return `#/${mode}${next ? `?${new URLSearchParams({ next })}` : ''}`;
}

function readAccessRoute() {
  const route = readRoute();
  const mode = route.page === 'login' || route.page === 'register' ? route.page : undefined;
  const legal = route.page === 'privacy' || route.page === 'terms' ? route.page : undefined;
  return { mode, help: route.page === 'help', legal, next: destinationAfterAccess(route) };
}

function readAccountSession(state: State): string | null {
  const deleted = state.profiles?.some((profile) => profile.id === currentUser.id && profile.deleted);
  const defaultProfile = deleted || hasAccountPassword(state, currentUser.id) ? null : currentUser.id;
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

function sharedWriteError(error: SharedWriteError | null, fallback: string) {
  return error && (error.code === '22023' || error.code === '42501' || error.code === '40001') ? error.message : fallback;
}

function Avatar({ person, size = 'small', url }: { person: Person; size?: 'small' | 'profile'; url?: string }) {
  return <PersonAvatar person={person} className={`avatar avatar--${size}`} url={url} />;
}

function Sidebar({ groups, route, open, onCreate, onClose, actor, people, onProfileChange, administrator, isHosted, avatarUrl }: {
  groups: Group[]; route: Route; open: boolean; onCreate: () => void; onClose: () => void;
  actor: Person; people: Person[]; onProfileChange: (id: string) => void; administrator: boolean; isHosted: boolean; avatarUrl?: string;
}) {
  return (
    <aside className={`sidebar${open ? ' sidebar--open' : ''}`} id="sidebar">
      <div className="sidebar__brand-row">
        <a className="brand" href="#/" onClick={onClose} aria-label="Tertúlia Zanza, início">
          <Brand />
        </a>
        <button className="icon-button sidebar__close" type="button" onClick={onClose} aria-label="Fechar menu">
          <X size={21} />
        </button>
      </div>

      <nav className="sidebar__nav" aria-label="Navegação principal">
        {navigation.filter(({ page }) => (page !== 'admin' || administrator) && (page !== 'drafts' || isHosted)).map(({ page, label, href, icon: Icon }) => (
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
                <img src={getCover(group)} alt="" loading="lazy" decoding="async" onError={(event) => { event.currentTarget.hidden = true; }} />
              </span>
              <span>{group.name}</span>
            </a>
          ))}
        </nav>
      </div>

      <div className="sidebar__profile">
        {people.some((person) => person.id === actor.id) ? (
          <>
            <Avatar person={actor} size="profile" url={avatarUrl} />
            <div className="sidebar__profile-select">
              <label htmlFor="demo-profile">Perfil de demonstração</label>
              <select id="demo-profile" value={actor.id} onChange={(event) => onProfileChange(event.target.value)}>
                {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </div>
          </>
        ) : (
          <a className="sidebar__account" href="#/profile" onClick={onClose} aria-label={`Perfil de ${actor.name}`}>
            <Avatar person={actor} size="profile" url={avatarUrl} />
            <span><strong>{actor.name}</strong><span>{isHosted ? 'A minha conta' : 'Conta de teste'}</span></span>
          </a>
        )}
      </div>
    </aside>
  );
}

function GroupCard({ group, onJoin }: { group: Group; onJoin?: () => void }) {
  const isPrivate = group.visibility === 'private';
  const memberCount = group.memberCount ?? group.members.length;
  const VisibilityIcon = isPrivate ? LockKeyhole : Globe;
  return (
    <article className="group-card">
      <div className={`group-card__cover group-card__cover--${group.model}`}>
        <img src={getCover(group)} alt="" loading="lazy" decoding="async" onError={(event) => { event.currentTarget.hidden = true; }} />
        <span className="visibility-tag"><VisibilityIcon size={13} />{isPrivate ? 'Privado' : 'Público'}</span>
      </div>
      <div className="group-card__content">
        <div className="group-card__meta">
          <span className={`model-tag model-tag--${group.model}`}>{formatModel(group.model)}</span>
          {group.location && <span className="group-card__location"><MapPin size={13} />{group.location}</span>}
        </div>
        <h3><a className="group-card__link" href={groupLink(group)}>{group.name}</a></h3>
        <p>{getPlainRuleText(group.description) || 'Ainda sem descrição.'}</p>
        <div className="group-card__bottom">
          <div className="group-card__members">
            {onJoin ? (
              <Users size={17} strokeWidth={1.7} />
            ) : (
              <div className="avatar-stack">{group.members.slice(0, 3).map((person) => <Avatar key={person.id} person={person} />)}</div>
            )}
            <span>{memberCount} {memberCount === 1 ? 'membro' : 'membros'}</span>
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
  const entries = groups.flatMap((group) =>
    getAgendaEvents(getGroupEventHistory(group), period, today).map((event) => ({ group, event })))
    .sort((first, second) =>
      `${first.event.date}T${first.event.time}`.localeCompare(`${second.event.date}T${second.event.time}`));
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
    searchText(`${group.name} ${getPlainRuleText(group.description)} ${group.location ?? ''}`).includes(term));

  return (
    <>
      <div className="page-heading">
        <h1>Descobrir grupos</h1>
        <p>Encontra um grupo público a que te queiras juntar.</p>
      </div>
      <label className="search-box"><Search size={19} />
        <input type="search" placeholder="Procurar grupos" aria-label="Procurar grupos" autoFocus data-page-focus
          value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {results.length > 0 ? (
        <div className="group-grid">{results.map((group) => (
          <GroupCard key={group.id} group={group} onJoin={isGroupMember(group, actorId) ? undefined : () => onJoin(group)} />
        ))}</div>
      ) : <div className="empty-state"><Search size={24} /><p>Não encontrámos grupos para esta pesquisa.</p></div>}
    </>
  );
}

function GroupTabs({ group, section, actorId }: { group: Group; section: GroupSection; actorId: string }) {
  const [expanded, setExpanded] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const overflowId = useId();
  const allowedSections = groupSections.filter(({ id }) => id !== 'motions' || group.model === 'presidential');
  const parentSection = section === 'members-expulsions' ? 'members'
    : section === 'executive-history' || section === 'executive-council' ? 'executive' : section;
  const sectionName = ({ id, label }: (typeof groupSections)[number]) => id === 'communications' ? communicationsLabels[group.model] : label;
  const overflowSection = allowedSections.find(({ id, menu }) => id === parentSection && menu !== 'main');
  const pending = (group.admissionRequests ?? []).filter((request) => getAdmissionAction(group, request, actorId)).length;

  useEffect(() => {
    if (!expanded) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !nav.current?.contains(event.target)) setExpanded(false);
    };
    const close = () => setExpanded(false);
    document.addEventListener('pointerdown', closeOutside);
    window.addEventListener('hashchange', close);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('hashchange', close);
    };
  }, [expanded]);

  function renderLink(entry: (typeof groupSections)[number]) {
    const { id, icon: Icon } = entry;
    return <a key={id} href={groupLink(group, id)} aria-current={parentSection === id ? 'page' : undefined}
      onClick={() => {
        if (expanded && entry.menu !== 'main') trigger.current?.focus();
        setExpanded(false);
      }}>
      <Icon size={17} aria-hidden="true" /><span>{sectionName(entry)}</span>
      {id === 'admissions' && pending > 0 && <span className="group-tabs__count" aria-label={`${pending} ${pending === 1 ? 'pedido à tua espera' : 'pedidos à tua espera'}`}>{pending}</span>}
    </a>;
  }

  return (
    <nav className="group-tabs" ref={nav} aria-label="Áreas do grupo" onKeyDown={(event) => {
      if (event.key !== 'Escape' || !expanded) return;
      event.preventDefault();
      setExpanded(false);
      trigger.current?.focus();
    }}>
      <div className="group-tabs__links">
        {allowedSections.filter(({ menu }) => menu === 'main').map(renderLink)}
        <button type="button" className="group-tabs__more" ref={trigger} aria-expanded={expanded}
          aria-controls={overflowId} data-current={overflowSection ? true : undefined}
          aria-label={overflowSection ? `Mais áreas do grupo. Área atual: ${sectionName(overflowSection)}` : 'Mais áreas do grupo'}
          onClick={() => setExpanded(!expanded)}>
          <span>Mais</span><ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      <div id={overflowId} className="group-tabs__overflow" hidden={!expanded}>
        <div className="group-tabs__category" role="group" aria-label="Governação">
          <p>Governação</p>
          {allowedSections.filter(({ menu }) => menu === 'governance').map(renderLink)}
        </div>
        <div className="group-tabs__category" role="group" aria-label="Convívio">
          <p>Convívio</p>
          {allowedSections.filter(({ menu }) => menu === 'social').map(renderLink)}
        </div>
      </div>
    </nav>
  );
}

function GroupSectionPanel({ section, eventId, noticeId, agendaView, electionView, motionView, decreeView, invitation, admission, saveExecutive, handover, saveTerm, client, sharedCalendar, sharedElections,
  administrator, legacyDecrees, legacyConstitution, refreshGroups, ...props }: GroupFeatureProps & {
  section: GroupSection; eventId?: string; noticeId?: string; agendaView?: 'polls'; electionView?: ElectionView; motionView?: MotionView;
  decreeView?: DecreeView; invitation?: ReactNode; admission?: HostedAdmission;
  saveExecutive?: (group: Group, success?: string) => Promise<string | undefined>; administrator: boolean;
  handover?: (successorId: string) => Promise<string | undefined>;
  saveTerm?: (months: number) => Promise<string | undefined>;
  client?: AccountClient;
  sharedCalendar?: HostedCalendarActions;
  sharedElections?: SharedElections;
  legacyDecrees?: Decree[];
  legacyConstitution?: RuleVersion[];
  refreshGroups: () => Promise<void>;
}) {
  switch (section) {
    case 'members':
    case 'members-expulsions':
      return <GroupMembersPanel group={props.group} actor={props.actor} client={client} refreshGroups={refreshGroups} noticeId={noticeId}
        section={section === 'members' ? 'directory' : 'expulsions'} membersHref={groupLink(props.group, 'members')}
        expulsionsHref={groupLink(props.group, 'members-expulsions')} />;
    case 'admissions':
      return <GroupAdmissionsPanel {...props} {...admission} invitation={invitation} noticeId={noticeId} />;
    case 'decrees':
    case 'communications':
      return <GroupOfficialPanel {...props} section={section} client={client} legacyDecrees={legacyDecrees} noticeId={noticeId} decreeView={decreeView}
        communicationsLabel={communicationsLabels[props.group.model]} />;
    case 'constitution':
      return <GroupConstitutionPanel key={props.group.id} groupId={props.group.id} client={client} savedVersions={props.group.rules?.constitution}
        localVersions={legacyConstitution} noticeId={noticeId} />;
    case 'elections':
      return <ElectionsPanel {...props} shared={sharedElections} councilHref={groupLink(props.group, 'executive-council')} view={electionView} noticeId={noticeId} />;
    case 'motions':
      return <GroupMotionsPanel group={props.group} client={client} refreshGroups={refreshGroups}
        electionsHref={groupLink(props.group, 'elections')} noticeId={noticeId} view={motionView} />;
    case 'zanza-award':
      return <ZanzaAwardPanel group={props.group} client={client} noticeId={noticeId} />;
    case 'executive':
    case 'executive-history':
    case 'executive-council':
      return <ExecutivePanel {...props} administrator={administrator} client={client} onSaveExecutive={saveExecutive} onHandover={handover} onSaveTerm={saveTerm}
        section={section === 'executive' ? 'management' : section === 'executive-council' ? 'council' : 'history'}
        managementHref={groupLink(props.group, 'executive')} historyHref={groupLink(props.group, 'executive-history')}
        councilHref={groupLink(props.group, 'executive-council')} motionsHref={getGroupMotionsHref(props.group.id, 'confidence')}
        onRefreshGroup={refreshGroups} noticeId={noticeId} />;
    case 'agenda':
      return <GroupActivityPanel {...props} section={section} eventId={eventId} noticeId={noticeId} agendaView={agendaView} client={client} sharedCalendar={sharedCalendar} />;
    case 'gossip':
      return <GroupActivityPanel {...props} section={section} client={client} />;
    default:
      return null;
  }
}

function PrototypeApp({ account }: { account?: SignedInAccount }) {
  const { workspace, loadError, refresh } = useSharedGroups(account?.client);
  const { calendars, calendarError, refreshCalendars } = useSharedCalendars(account?.client);
  const featureStorageKey = account ? `${account.storageKey}:features` : undefined;
  const [browserFeatures, setBrowserFeatures] = useState(() => readBrowserGroupFeatures(featureStorageKey));
  const [demoState, setState] = useState(() => account ? { groups: [] } : loadState());
  const [actorId, setActorId] = useState(() => account ? null : readAccountSession(demoState));
  const [route, setRoute] = useState(readRoute);
  const [dialog, setDialog] = useState<'create' | 'join' | null>(null);
  const [draftListVersion, setDraftListVersion] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean }>();
  const [inviteFallback, setInviteFallback] = useState<{ code: string; url: string }>();
  const nextGroupId = useRef<string | null>(null);
  const focusAfterNavigation = useRef(false);

  useEffect(() => {
    function onNavigate() {
      focusAfterNavigation.current = true;
      setRoute(readRoute());
      setSidebarOpen(false);
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', onNavigate);
    return () => window.removeEventListener('hashchange', onNavigate);
  }, []);

  useEffect(() => {
    if (!focusAfterNavigation.current) return;
    focusAfterNavigation.current = false;
    if (document.querySelector('dialog[open]')) return;
    if (document.activeElement instanceof HTMLElement && document.activeElement.closest('[data-page-focus]')) return;
    document.getElementById('content')?.focus({ preventScroll: true });
  }, [route]);

  useEffect(() => {
    function syncStorage(event: StorageEvent) {
      if (event.storageArea !== window.localStorage) return;
      if (featureStorageKey) {
        if (event.key === featureStorageKey || event.key === null) setBrowserFeatures(readBrowserGroupFeatures(featureStorageKey));
      } else if (event.key === prototypeStorageKey || event.key === null) {
        setState(loadState());
      }
    }
    window.addEventListener('storage', syncStorage);
    return () => window.removeEventListener('storage', syncStorage);
  }, [featureStorageKey]);

  useEffect(() => {
    const deadline = getNextElectionDeadline(demoState.groups);
    if (deadline === undefined) return;

    let timer: number;
    function schedule(nextDeadline: number) {
      timer = window.setTimeout(() => {
        if (Date.now() < nextDeadline) {
          schedule(nextDeadline);
          return;
        }
        const latest = loadState();
        const resolved = resolveTimedElections(latest);
        try {
          if (resolved !== latest) saveState(resolved);
          setState(resolved);
        } catch (error) {
          setToast({ text: error instanceof Error ? error.message : 'Não foi possível guardar o apuramento.', error: true });
        }
      }, Math.min(2_147_483_647, Math.max(0, nextDeadline - Date.now())));
    }
    schedule(deadline);
    return () => window.clearTimeout(timer);
  }, [demoState]);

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

  const state: State = account ? { groups: (workspace?.groups ?? []).map((group) => {
    const local = browserFeatures[group.id];
    if (group.archived || !isGroupMember(group, account.profile.id)) return group;
    return { ...group, activity: local?.activity ?? group.activity, sharedCalendar: calendars[group.id] };
  }) } : demoState;
  const people = account ? workspace?.people ?? [] : getDemoPeople(demoState);
  const activeActor: Person | undefined = account
    ? { id: account.profile.id, name: account.profile.name, initials: account.profile.initials, color: account.profile.color }
    : people.find((person) => person.id === actorId);
  const electionGroup = account && activeActor && route.page === 'group'
    ? state.groups.find((entry) => entry.id === route.id && !entry.archived && isGroupMember(entry, activeActor.id))
    : undefined;
  const sharedElections = useSharedElections(account?.client, electionGroup?.id, electionGroup?.executiveRevision, refresh, electionGroup?.termMonths);
  const { theme, toggleTheme, themePending } = useAccountTheme({
    accountKey: account ? `${account.storageKey}:theme` : activeActor ? `tertulia:theme:demo:${activeActor.id}` : undefined,
    remoteTheme: account?.theme,
    saveRemoteTheme: account?.onSaveTheme,
    useLegacyDemoTheme: !account && activeActor?.id === currentUser.id,
  });
  const { avatarUrl, saveAvatar } = useAccountAvatar(activeActor?.id, account?.client);
  const viewerId = activeActor?.id;
  const avatarSubjects = viewerId ? [
    ...people.map(({ id }) => id),
    ...state.groups.flatMap((group) => group.archived || !isGroupMember(group, viewerId)
      ? [] : group.admissionRequests?.map(({ applicant }) => applicant.id) ?? []),
  ] : [];
  const sharedAvatars = useSharedAvatarUrls(avatarSubjects, viewerId, account?.client);
  const avatarDirectory = useMemo(() => {
    if (!viewerId || !avatarUrl) return sharedAvatars;
    return new Map(sharedAvatars).set(viewerId, avatarUrl);
  }, [sharedAvatars, viewerId, avatarUrl]);
  const demoShortcutAvailable = !hasAccountPassword(demoState, currentUser.id)
    && !demoState.profiles?.some((profile) => profile.id === currentUser.id && profile.deleted);
  const accessMode = !account && (route.page === 'login' || route.page === 'register') ? route.page : undefined;
  const nextAfterAccess = !activeActor || accessMode ? destinationAfterAccess(route) : undefined;

  function setAccountSession(id: string | null) {
    setActorId(id);
    setSidebarOpen(false);
    setDialog(null);
    setToast(undefined);
    try { window.sessionStorage.setItem(profileSessionKey, id ?? signedOutProfile); } catch { /* The session remains available in this tab while the app stays open. */ }
  }

  function completeAccess(id: string, fallback = '#/') {
    setAccountSession(id);
    window.location.replace(nextAfterAccess ?? fallback);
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
      completeAccess(profile.id, '#/profile');
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível criar a conta de teste.';
    }
  }

  if (account && !workspace && route.page !== 'profile' && route.page !== 'drafts' && route.page !== 'presidency' && route.page !== 'help'
    && route.page !== 'privacy' && route.page !== 'terms') {
    return (
      <AccountStatus title={loadError ? 'Grupos indisponíveis' : 'A carregar os teus grupos…'}>
        {loadError && <>
          <p role="alert">{loadError}</p>
          <button type="button" className="button button--primary" onClick={() => void refresh()}>Tentar novamente</button>
          <a className="button button--quiet" href="#/profile">O meu perfil</a>
        </>}
      </AccountStatus>
    );
  }

  if (!activeActor || accessMode) {
    const accessToast = toast && <div className={`toast${toast.error ? ' toast--error' : ''}`} role="status">{toast.text}</div>;
    if (route.page === 'help') return <><PublicHelpPage loginHref={accessLink('login', route.next)} registerHref={accessLink('register', route.next)} />{accessToast}</>;
    if (route.page === 'privacy' || route.page === 'terms') {
      return <><PublicLegalPage document={route.page} loginHref={accessLink('login')} registerHref={accessLink('register')} />{accessToast}</>;
    }
    const mode = accessMode ?? 'login';
    return <><AccountAccess key={mode} mode={mode} onLogin={signIn} onRegister={signUp}
      onDemo={demoShortcutAvailable ? () => completeAccess(currentUser.id) : undefined}
      onBack={activeActor ? () => { window.location.hash = '#/profile'; } : undefined}
      loginHref={accessLink('login', nextAfterAccess)} registerHref={accessLink('register', nextAfterAccess)} helpHref={getHelpHref(nextAfterAccess)} />{accessToast}</>;
  }

  const actor = activeActor;
  const administrator = account ? workspace?.isAdmin === true : isPlatformAdmin(actor.id);
  const demoPeople = account ? [] : people.filter((person) => person.id === currentUser.id ? demoShortcutAvailable :
    !state.profiles?.some((profile) => profile.id === person.id && profile.email));
  const activeGroups = state.groups.filter((entry) => !entry.archived);
  const groups = activeGroups.filter((entry) => isGroupMember(entry, actor.id));
  const group = route.page === 'group' ? activeGroups.find((entry) => entry.id === route.id) : undefined;
  const executiveAdministrator = route.page === 'group' && (route.section === 'executive' || route.section === 'executive-history') && administrator;
  const visibleGroup = group && (group.visibility === 'public' || isGroupMember(group, actor.id) || executiveAdministrator) ? group : undefined;
  const joined = visibleGroup ? isGroupMember(visibleGroup, actor.id) : false;
  const summaryGroup = visibleGroup && sharedElections?.data ? {
    ...visibleGroup,
    governance: { ...getGovernanceState(visibleGroup), elections: sharedElections.data.elections,
      electionProposal: sharedElections.data.electionProposal },
  } : visibleGroup;
  const admissionNoticeId = route.page === 'group' && route.section === 'admissions' ? route.noticeId : undefined;
  const ownRequest = group?.visibility === 'private' && !joined && !executiveAdministrator
    ? group.admissionRequests?.find((request) => request.id === admissionNoticeId && request.applicant.id === actor.id)
      ?? getApplicantRequest(group, actor.id) : undefined;
  const activeItem = navigation.find((item) => item.page === (route.page === 'join' ? 'home' : route.page));
  const ThemeIcon = theme === 'dark' ? Sun : Moon;
  const themeLabel = theme === 'dark' ? 'Modo claro' : 'Modo escuro';

  async function changeTheme() {
    const error = await toggleTheme();
    if (error) setToast({ text: error, error: true });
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

  async function deleteOwnAccount() {
    if (account) return account.onDeleteAccount();
    try {
      const next = deleteDemoAccount(readCurrentState(), actor);
      saveState(next);
      setState(next);
      setAccountSession(null);
      window.location.replace('#/login');
      setToast({ text: 'Conta eliminada. Os teus dados pessoais foram removidos.' });
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível eliminar a conta. Tenta novamente.';
    }
  }

  function openCreate() {
    setSidebarOpen(false);
    nextGroupId.current = account ? crypto.randomUUID() : null;
    setDialog('create');
  }

  function closeJoin() {
    setDialog(null);
    if (route.page === 'join') window.location.replace('#/');
  }

  function finishGroupChange(groupId: string, message: string) {
    setDialog(null);
    const destination = route.page === 'group' && route.id === groupId && route.eventId
      ? getGroupEventHref(groupId, route.eventId) : groupLink({ id: groupId });
    if (route.page === 'join') window.location.replace(destination);
    else window.location.hash = destination;
    setToast({ text: message });
  }

  function changeGroup(action: GroupChange, message: string) {
    try {
      const result = action(readCurrentState());
      saveState(result.state);
      setState(result.state);
      finishGroupChange(result.group.id, result.status === 'requested' ? 'Pedido de entrada registado.' : message);
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível guardar a alteração.';
    }
  }

  function updateGroup(id: string, update: (entry: Group) => Group, success?: string, administrator = false) {
    try {
      if (featureStorageKey) {
        const sharedGroup = workspace?.groups.find((candidate) => candidate.id === id);
        if (!sharedGroup || sharedGroup.archived || !isGroupMember(sharedGroup, actor.id)) {
          throw new Error('O perfil atual não tem acesso a esta ação.');
        }
        const local = readBrowserGroupFeatures(featureStorageKey)[id];
        const entry = {
          ...sharedGroup, activity: local?.activity ?? sharedGroup.activity, rules: local?.rules ?? sharedGroup.rules,
          sharedCalendar: calendars[id],
        };
        const updated = update(entry);
        const stored = saveBrowserGroupFeatures(featureStorageKey, sharedGroup, {
          activity: updated.activity !== entry.activity ? updated.activity : local?.activity,
          rules: updated.rules !== entry.rules ? updated.rules : local?.rules,
        });
        setBrowserFeatures(stored);
        if (success) setToast({ text: success });
        return;
      }
      const latest = readCurrentState();
      const entry = latest.groups.find((candidate) => candidate.id === id);
      if (!entry || (administrator ? !isPlatformAdmin(actor.id) : entry.archived || !isGroupMember(entry, actor.id))) {
        throw new Error('O perfil atual não tem acesso a esta ação.');
      }
      const updated = update(entry);
      const next = { ...latest, groups: latest.groups.map((candidate) => candidate.id === id ? updated : candidate) };
      saveState(next);
      setState(next);
      if (success) setToast({ text: success });
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível guardar a alteração.';
    }
  }

  async function submitGroup(input: GroupInput, invitePresident: boolean) {
    if (account) {
      const groupId = nextGroupId.current ??= crypto.randomUUID();
      if (invitePresident) {
        const { data, error } = await account.client.rpc('tz_create_presidential_draft', { p_draft_id: groupId, p_input: input });
        if (error || !data) return nominationError(error, 'Não foi possível guardar o rascunho. Tenta novamente.');
        setDialog(null);
        setDraftListVersion((version) => version + 1);
        window.location.hash = '#/drafts';
        setToast({ text: 'Rascunho guardado.' });
        return;
      }
      return changeSharedGroup(account.client.rpc('tz_create_group', { p_group_id: groupId, p_input: input }), 'Grupo criado.');
    }
    return changeGroup((previous) => createGroup(previous, input, actor), 'Grupo criado.');
  }

  function submitCode(code: string) {
    if (account) return changeSharedGroup(account.client.rpc('tz_join_group', { p_code: code }), 'Já fazes parte do grupo.');
    return changeGroup((previous) => joinByCode(previous, code, actor), 'Já fazes parte do grupo.');
  }

  async function joinPublicGroup(entry: Group) {
    const message = 'Já fazes parte do grupo.';
    const error = account
      ? await changeSharedGroup(account.client.rpc('tz_join_group', { p_group_id: entry.id }), message)
      : changeGroup((previous) => joinGroup(previous, entry.id, actor), message);
    if (error) setToast({ text: error, error: true });
  }

  async function changeSharedGroup(action: SharedWrite<SharedGroupJoin>, message: string) {
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { data, error } = await action;
      if (error || !data) return sharedWriteError(error, fallback);
      await Promise.all([refresh(), refreshCalendars()]);
      finishGroupChange(data.groupId, data.status === 'requested' ? 'Pedido de entrada registado.' : message);
    } catch {
      return fallback;
    }
  }

  async function updateSharedGroup(action: SharedWrite, success?: string) {
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { error } = await action;
      await refresh();
      if (error) return sharedWriteError(error, fallback);
      if (success) setToast({ text: success });
    } catch {
      return fallback;
    }
  }

  function sharedCalendarActions(groupId: string): HostedCalendarActions | undefined {
    if (!account) return undefined;
    const { client } = account;
    async function apply(action: SharedWrite, success: string) {
      const { error } = await action;
      if (error) return sharedWriteError(error, 'Não foi possível guardar a alteração da agenda.');
      await refreshCalendars();
      setToast({ text: success });
    }
    return {
      unavailable: calendarError,
      onSave: (event, id, create) => apply(client.rpc('tz_save_shared_event', {
        p_group_id: groupId, p_event_id: id, p_input: event, p_create: create,
      }), create ? (event.recurrence ? 'Série criada.' : 'Evento criado.')
        : event.scope === 'following' ? 'Ocorrências atualizadas.'
          : event.scope === 'series' ? 'Série atualizada.'
            : event.recurrence ? 'Série criada.' : 'Evento atualizado.'),
      onRespond: (id, response) => apply(client.rpc('tz_respond_shared_event', {
        p_group_id: groupId, p_event_id: id, p_response: response,
      }), 'Resposta guardada.'),
      onCancel: (id, scope = 'occurrence') => apply(scope === 'occurrence'
        ? client.rpc('tz_cancel_shared_event', { p_group_id: groupId, p_event_id: id })
        : client.rpc('tz_cancel_shared_event_scope', { p_group_id: groupId, p_event_id: id, p_scope: scope }),
        scope === 'following' ? 'Ocorrências canceladas.' : scope === 'series' ? 'Série cancelada.' : 'Evento cancelado.'),
    };
  }

  function setSharedGroupArchived(group: Group, archived: boolean, message: string) {
    return updateSharedGroup(account!.client.rpc('tz_set_group_archived', { p_group_id: group.id, p_archived: archived }), message);
  }

  async function closeCurrentGroup(entry: Group) {
    const error = account ? await setSharedGroupArchived(entry, true, 'Grupo encerrado.')
      : updateGroup(entry.id, (current) => closeGroup(current, actor.id), 'Grupo encerrado.');
    if (!error) window.location.hash = '#/';
    return error;
  }

  async function leaveCurrentGroup(entry: Group) {
    if (account) {
      const error = await updateSharedGroup(account.client.rpc('tz_leave_group', { p_group_id: entry.id }));
      if (error) return error;
    } else {
      try {
        const current = readCurrentState();
        const next = {
          ...current,
          groups: current.groups.map((group) => group.id === entry.id ? leaveGroup(group, actor.id) : group),
        };
        if (!getDemoPeople(next).some(({ id }) => id === actor.id)) next.profiles = [...(next.profiles ?? []), actor];
        saveState(next);
        setState(next);
      } catch (error) {
        return error instanceof Error ? error.message : 'Não foi possível sair do grupo.';
      }
    }
    window.location.hash = '#/';
    setToast({ text: 'Saíste do grupo.' });
  }

  function saveSharedIdentity(group: Group, changes: GroupIdentityChanges) {
    const identity = Object.fromEntries(Object.entries(changes).map(([field, value]) => [field, value ?? null]));
    return updateSharedGroup(account!.client.rpc('tz_update_group_identity', {
      p_group_id: group.id, p_identity: identity,
    }), 'Identidade do grupo atualizada.');
  }

  function saveSharedExecutive(group: Group, success?: string) {
    return updateSharedGroup(account!.client.rpc('tz_update_group_executive', {
      p_group_id: group.id, p_roles: group.roles, p_expected_revision: group.executiveRevision ?? 0,
      p_delegate_id: getGovernanceState(group).delegateId ?? null,
    }), success);
  }

  function sharedAdmissions(group: Group): HostedAdmission | undefined {
    if (!account) return;
    return {
      onRefresh: refresh,
      onVote: (id, value) => updateSharedGroup(account.client.rpc('tz_vote_on_admission', {
        p_group_id: group.id, p_request_id: id, p_vote: value,
      }), 'Voto registado.'),
      onDecide: (id, approved) => updateSharedGroup(account.client.rpc('tz_decide_admission', {
        p_group_id: group.id, p_request_id: id, p_approved: approved,
      }), approved ? 'Entrada aprovada.' : 'Pedido de entrada rejeitado.'),
    };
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

  const routeKey = JSON.stringify(route);

  return (
    <AvatarDirectory.Provider value={avatarDirectory}><div className="app-shell">
      <a href="#content" className="skip-link" onClick={(event) => {
        event.preventDefault();
        document.getElementById('content')?.focus();
      }}>Saltar para o conteúdo</a>
      <Sidebar groups={groups} route={route} open={sidebarOpen} onCreate={openCreate} onClose={() => setSidebarOpen(false)}
        actor={actor} people={demoPeople} onProfileChange={changeProfile} administrator={administrator} isHosted={!!account} avatarUrl={avatarUrl} />
      {sidebarOpen && <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} aria-hidden="true" />}
      <div className="app-main">
        <header className="topbar">
          <div className="topbar__path">
            <button className="icon-button topbar__menu" type="button" aria-label="Abrir menu" aria-expanded={sidebarOpen}
              aria-controls="sidebar" onClick={() => setSidebarOpen(true)}><Menu size={22} /></button>
            {activeItem ? <><activeItem.icon className="topbar__section-icon" size={17} /> <span>{activeItem.label}</span></> : (
              <><a href="#/">Grupos</a><ChevronRight size={15} /><span>{route.page === 'presidency' ? 'Nomeação'
                : visibleGroup?.name ?? (ownRequest ? group?.name : undefined) ?? 'Grupo'}</span></>
            )}
          </div>
          <div className="topbar__actions">
            <AccountNotifications groups={groups} actor={actor} client={account?.client} />
            <button className="button button--quiet topbar__theme" type="button" title={`Ativar ${themeLabel.toLowerCase()}`}
              aria-label={`Ativar ${themeLabel.toLowerCase()}`} disabled={themePending} onClick={() => void changeTheme()}>
              <ThemeIcon size={17} strokeWidth={1.8} aria-hidden="true" />
            </button>
            <button className="button button--quiet topbar__join" type="button" aria-label="Entrar com código" onClick={() => setDialog('join')}>
              <KeyRound size={17} strokeWidth={1.8} aria-hidden="true" />
              <span className="topbar__join-label" aria-hidden="true">Entrar com código</span>
              <span className="topbar__join-label--compact" aria-hidden="true">Código</span>
            </button>
          </div>
        </header>
        <main className="workspace" id="content" tabIndex={-1}>
          <ErrorBoundary key={routeKey}>
            {(route.page === 'home' || route.page === 'join') && (
              <Home groups={groups} admissionGroups={activeGroups} actorId={actor.id} onCreate={openCreate} />
            )}
            {route.page === 'drafts' && account && (
              <PresidentialDrafts key={draftListVersion} client={account.client} onActivated={async (id) => {
                await refresh();
                finishGroupChange(id, 'Nomeação confirmada. O grupo está ativo.');
              }} />
            )}
            {route.page === 'drafts' && !account && <a className="button button--quiet" href="#/">Voltar aos grupos</a>}
            {route.page === 'presidency' && <PresidentialInvitation key={route.token} client={account?.client} token={route.token} />}
            {route.page === 'discover' && <Discover groups={activeGroups} actorId={actor.id} onJoin={joinPublicGroup} />}
            {route.page === 'agenda' && <AccountAgenda groups={groups} />}
            {route.page === 'help' && <HelpPage />}
            {(route.page === 'privacy' || route.page === 'terms') && <LegalPage document={route.page} />}
            {route.page === 'profile' && <AccountProfilePage key={actor.id} section={route.section} isDemo={!account} profile={account?.profile ?? getAccountProfile(state, actor)} groups={groups}
              hasPassword={!!account || hasAccountPassword(state, actor.id)} onChangePassword={account?.onChangePassword ?? saveAccountPassword}
              onSave={account?.onSave ?? saveProfile} avatarUrl={avatarUrl} onSaveAvatar={saveAvatar} onLogout={account?.onLogout ?? signOut}
              onDeleteAccount={deleteOwnAccount} />}
            {route.page === 'admin' && (administrator ? (
              <AdminPanel groups={state.groups} people={people} actor={actor} isHosted={!!account} client={account?.client}
                onSetArchived={account ? (entry, archived) => setSharedGroupArchived(entry, archived, archived ? 'Grupo arquivado.' : 'Grupo reativado.') : undefined}
                onUpdate={(id, update, success) => updateGroup(id, update, success, true)} />
            ) : <div className="page-heading"><h1>Área reservada</h1><a className="button button--soft" href="#/">Voltar aos grupos</a></div>)}
            {route.page === 'group' && (group && ownRequest && ownRequest.status !== 'approved' ? (
              <AdmissionApplicantView group={group} request={ownRequest} onRetry={() => setDialog('join')}
                onRefresh={account ? refresh : undefined} noticeId={admissionNoticeId} />
            ) : visibleGroup ? (
              <GroupDetail group={visibleGroup} joined={joined} actor={actor} client={account?.client} calendarError={calendarError}
                noticeId={route.section === 'overview' ? route.noticeId : undefined}
                onJoin={visibleGroup.visibility === 'public' ? () => joinPublicGroup(visibleGroup) : undefined}
                onCloseGroup={joined && canCloseGroup(visibleGroup, actor.id, administrator) ? () => closeCurrentGroup(visibleGroup) : undefined}
                onLeaveGroup={joined && getGroupLeaderId(visibleGroup) !== actor.id ? () => leaveCurrentGroup(visibleGroup) : undefined}
                overviewActions={summaryGroup && joined && route.section === 'overview' ? <ElectionSummary group={summaryGroup} actor={actor} /> : undefined}
                onSaveIdentity={account ? (changes) => saveSharedIdentity(visibleGroup, changes) : undefined}
                onUpdate={(update, success) => updateGroup(visibleGroup.id, update, success)}
                navigation={joined ? <GroupTabs group={visibleGroup} section={route.section} actorId={actor.id} /> : executiveAdministrator ? (
                  <div><a className="button button--quiet" href="#/admin">Voltar à administração</a></div>
                ) : undefined}>
                {(joined || executiveAdministrator) && route.section !== 'overview' ? (
                  <GroupSectionPanel key={`${visibleGroup.id}:${actor.id}:${route.section}:${route.eventId ?? ''}`} section={route.section}
                    eventId={route.eventId} noticeId={route.noticeId} agendaView={route.agendaView} electionView={route.electionView}
                    motionView={route.motionView} decreeView={route.decreeView}
                    group={visibleGroup} actor={actor} admission={sharedAdmissions(visibleGroup)}
                    administrator={administrator} saveExecutive={account ? saveSharedExecutive : undefined}
                    client={account?.client} sharedCalendar={sharedCalendarActions(visibleGroup.id)} sharedElections={sharedElections}
                    refreshGroups={refresh}
                    legacyDecrees={browserFeatures[visibleGroup.id]?.rules?.decrees}
                    legacyConstitution={browserFeatures[visibleGroup.id]?.rules?.constitution}
                    handover={account ? (successorId) => updateSharedGroup(account.client.rpc('tz_handover_group', {
                      p_group_id: visibleGroup.id, p_successor_id: successorId, p_expected_revision: visibleGroup.executiveRevision ?? 0,
                    }), 'Cargo passado. Já podes sair pela Visão geral.') : undefined}
                    saveTerm={account ? (months) => updateSharedGroup(account.client.rpc('tz_update_group_term_months', {
                      p_group_id: visibleGroup.id, p_term_months: months,
                    }), 'Duração atualizada.') : undefined}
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
          </ErrorBoundary>
        </main>
      </div>
      {dialog === 'create' && route.page !== 'join' && <CreateGroupDialog client={account?.client} canInvitePresident={!!account} onClose={() => setDialog(null)} onSubmit={submitGroup} />}
      {(dialog === 'join' || route.page === 'join') && <JoinCodeDialog key={route.page === 'join' ? `invite:${route.code}` : 'manual-join'}
        initialCode={route.page === 'join' ? route.code : undefined} onClose={closeJoin} onSubmit={submitCode} isHosted={!!account} />}
      {toast && <div className={`toast${toast.error ? ' toast--error' : ''}`} role="status">{toast.error ? null : <Check size={17} />}{toast.text}</div>}
    </div></AvatarDirectory.Provider>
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
