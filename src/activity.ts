import { canManageGroupOperations, isGroupMember, isPlatformAdmin } from './domain';
import type { Group, Person } from './domain';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const lisbonDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' });
const legacyEventId = 'initial-event';
export const eventDescriptionLimit = 500;

export type EventFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type EventScope = 'occurrence' | 'following' | 'series';

export type EventRecurrence = {
  frequency: EventFrequency;
  interval: number;
  weekdays: number[];
  endsOn: string | null;
  occurrenceLimit: number | null;
};

export type EventSeries = {
  id: string;
  frequency: EventFrequency;
  interval: number;
  weekdays: number[];
  anchorDate: string;
  endsOn: string | null;
  occurrenceLimit: number | null;
};

export type EventInput = {
  title: string;
  date: string;
  time: string;
  location: string;
  description: string;
  recurrence?: EventRecurrence | null;
  scope?: EventScope;
};

export type EventResponse = 'yes' | 'no' | 'maybe';

export type GroupEvent = Omit<EventInput, 'recurrence' | 'scope'> & {
  id: string;
  cancelled: boolean;
  responses?: Record<string, EventResponse>;
  seriesId?: string | null;
  seriesException?: boolean;
};

export type EventPost = {
  id: string;
  text: string;
  authorId: string;
  authorName: string;
  publishedAt: string;
  editedAt?: string;
};

type NotificationKind = 'created' | 'updated' | 'cancelled' | 'reminder';

type ActivityNotification = {
  id: string;
  kind: NotificationKind;
  eventId?: string;
  eventTitle: string;
  publishedAt: string;
  recipientIds: string[];
};

export type GroupNotification = ActivityNotification & { groupId: string; groupName: string };

export type GossipPost = { id: string; text: string; publishedAt: string; hidden: boolean };
export const gossipCharacterLimit = 500;
export const gossipQuotaError = 'Já publicaste um gossip hoje. Podes voltar amanhã.';
type GossipQuota = { memberId: string; date: string };

export type GroupActivity = {
  events?: GroupEvent[];
  series?: EventSeries[];
  eventPosts?: Record<string, EventPost[]>;
  notifications?: ActivityNotification[];
  gossip?: GossipPost[];
  gossipQuota?: GossipQuota[];
};
export type SharedCalendar = Pick<GroupActivity, 'events' | 'series' | 'notifications'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !datePattern.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isEventResponse(value: unknown): value is EventResponse {
  return value === 'yes' || value === 'no' || value === 'maybe';
}

function isEventFrequency(value: unknown): value is EventFrequency {
  return value === 'daily' || value === 'weekly' || value === 'monthly' || value === 'yearly';
}

function isEventSeries(value: unknown): value is EventSeries {
  return isRecord(value) && typeof value.id === 'string' && isEventFrequency(value.frequency) &&
    typeof value.interval === 'number' && Number.isInteger(value.interval) && value.interval >= 1 && value.interval <= 52 &&
    Array.isArray(value.weekdays) && value.weekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7) &&
    isDate(value.anchorDate) && (value.endsOn === null || isDate(value.endsOn)) &&
    (value.occurrenceLimit === null || (typeof value.occurrenceLimit === 'number' && Number.isInteger(value.occurrenceLimit)
      && value.occurrenceLimit >= 1 && value.occurrenceLimit <= 400));
}

function isEvent(value: unknown): value is GroupEvent {
  return isRecord(value) && typeof value.id === 'string' && typeof value.title === 'string' && isDate(value.date) &&
    typeof value.time === 'string' && (!value.time || timePattern.test(value.time)) &&
    typeof value.location === 'string' && typeof value.description === 'string' && typeof value.cancelled === 'boolean' &&
    (value.seriesId === undefined || value.seriesId === null || typeof value.seriesId === 'string') &&
    (value.seriesException === undefined || typeof value.seriesException === 'boolean') &&
    (value.responses === undefined || (isRecord(value.responses) && !Array.isArray(value.responses) && Object.values(value.responses).every(isEventResponse)));
}

function isEventPost(value: unknown): value is EventPost {
  return isRecord(value) && typeof value.id === 'string' && typeof value.text === 'string' &&
    typeof value.authorId === 'string' && typeof value.authorName === 'string' && isTimestamp(value.publishedAt) &&
    (value.editedAt === undefined || isTimestamp(value.editedAt));
}

function isNotification(value: unknown): value is ActivityNotification {
  return isRecord(value) && typeof value.id === 'string' && typeof value.eventTitle === 'string' &&
    (value.eventId === undefined || typeof value.eventId === 'string') &&
    (value.kind === 'created' || value.kind === 'updated' || value.kind === 'cancelled') && isTimestamp(value.publishedAt) &&
    Array.isArray(value.recipientIds) && value.recipientIds.every((id) => typeof id === 'string');
}

function isGossip(value: unknown): value is GossipPost {
  return isRecord(value) && typeof value.id === 'string' && typeof value.text === 'string' &&
    isTimestamp(value.publishedAt) && typeof value.hidden === 'boolean';
}

function isQuota(value: unknown): value is GossipQuota {
  return isRecord(value) && typeof value.memberId === 'string' && isDate(value.date);
}

function isOptionalList<T>(value: unknown, validate: (item: unknown) => item is T): value is T[] | undefined {
  return value === undefined || (Array.isArray(value) && value.every(validate));
}

export function isGroupActivity(value: unknown): value is GroupActivity {
  return isRecord(value) && isOptionalList(value.events, isEvent) && isOptionalList(value.series, isEventSeries) &&
    isOptionalList(value.notifications, isNotification) && isOptionalList(value.gossip, isGossip) &&
    isOptionalList(value.gossipQuota, isQuota) &&
    (value.eventPosts === undefined || (isRecord(value.eventPosts) && !Array.isArray(value.eventPosts) &&
      Object.values(value.eventPosts).every((posts) => Array.isArray(posts) && posts.every(isEventPost))));
}

export function getLisbonDate(date = new Date()): string {
  const parts = lisbonDate.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function getGroupEventHref(groupId: string, eventId?: string): string {
  return `#/groups/${encodeURIComponent(groupId)}/agenda${eventId ? `/${encodeURIComponent(eventId)}` : ''}`;
}

export function getGroupAgendaPollsHref(groupId: string, noticeId?: string): string {
  const query = new URLSearchParams({ view: 'polls' });
  if (noticeId) query.set('notice', noticeId);
  return `${getGroupEventHref(groupId)}?${query}`;
}

export function getEventAgendaPeriod(event: GroupEvent, today = getLisbonDate()): 'upcoming' | 'past' {
  return event.cancelled || event.date < today ? 'past' : 'upcoming';
}

function getLocalEvents(group: Group): GroupEvent[] {
  const legacy = group.event;
  return group.activity?.events ?? (legacy ? [{ ...legacy, id: legacyEventId, time: '', description: '', cancelled: false }] : []);
}

export function getGroupEventHistory(group: Group): GroupEvent[] {
  return [...getLocalEvents(group), ...(group.sharedCalendar?.events ?? [])]
    .sort((first, second) => `${first.date}T${first.time}`.localeCompare(`${second.date}T${second.time}`));
}

export function getGroupEvents(group: Group): GroupEvent[] {
  return getGroupEventHistory(group).filter((event) => !event.cancelled);
}

const weekdayShort = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const weekdayLong = ['segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo'];
const weekdayPlural = ['todas as segundas-feiras', 'todas as terças-feiras', 'todas as quartas-feiras', 'todas as quintas-feiras',
  'todas as sextas-feiras', 'todos os sábados', 'todos os domingos'];
const weekdayPreposition = ['à', 'à', 'à', 'à', 'à', 'ao', 'ao'];
const longDate = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'long', timeZone: 'UTC' });
const longMonth = new Intl.DateTimeFormat('pt-PT', { month: 'long', timeZone: 'UTC' });

function dateFromIso(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

function isoFromDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const parsed = dateFromIso(date);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return isoFromDate(parsed);
}

function addMonths(date: string, months: number): string {
  const parsed = dateFromIso(date);
  parsed.setUTCMonth(parsed.getUTCMonth() + months);
  return isoFromDate(parsed);
}

export function getIsoWeekday(date: string): number {
  return dateFromIso(date).getUTCDay() || 7;
}

export function getWeekdayLabel(day: number): string {
  return weekdayShort[day - 1] ?? '';
}

export function getWeekdayLongLabel(day: number): string {
  return weekdayLong[day - 1] ?? '';
}

export function normalizeEventRecurrence(recurrence: EventRecurrence, startDate: string): EventRecurrence {
  const interval = Math.min(52, Math.max(1, Math.trunc(recurrence.interval) || 1));
  const weekdays = recurrence.frequency === 'weekly'
    ? [...new Set([...recurrence.weekdays.filter((day) => day >= 1 && day <= 7), getIsoWeekday(startDate)])].sort((first, second) => first - second)
    : [];
  return { ...recurrence, interval, weekdays };
}

export function getEventSeriesDates(anchor: string, recurrence: EventRecurrence, from = anchor,
  horizon = addMonths(anchor, 12), limit = recurrence.occurrenceLimit): string[] {
  const until = recurrence.endsOn && recurrence.endsOn < horizon ? recurrence.endsOn : horizon;
  if (until < anchor) return [];
  const anchorDate = dateFromIso(anchor);
  const anchorDay = anchorDate.getUTCDate();
  const anchorMonth = anchorDate.getUTCMonth();
  const weekdays = recurrence.weekdays.length ? recurrence.weekdays : [getIsoWeekday(anchor)];
  const anchorWeekStart = addDays(anchor, -(getIsoWeekday(anchor) - 1));
  const dates: string[] = [];
  let candidate = anchor;
  let iterations = 0;
  while (candidate <= until && iterations < 20000) {
    iterations += 1;
    if (candidate >= from) {
      const parsed = dateFromIso(candidate);
      const daysFromAnchor = Math.round((parsed.getTime() - anchorDate.getTime()) / 86_400_000);
      const monthOffset = (parsed.getUTCFullYear() - anchorDate.getUTCFullYear()) * 12 + parsed.getUTCMonth() - anchorMonth;
      const yearOffset = parsed.getUTCFullYear() - anchorDate.getUTCFullYear();
      const matches = recurrence.frequency === 'daily'
        ? daysFromAnchor % recurrence.interval === 0
        : recurrence.frequency === 'weekly'
          ? weekdays.includes(parsed.getUTCDay() || 7) &&
            Math.floor(Math.round((parsed.getTime() - dateFromIso(anchorWeekStart).getTime()) / 86_400_000) / 7) % recurrence.interval === 0
          : recurrence.frequency === 'monthly'
            ? parsed.getUTCDate() === anchorDay && monthOffset % recurrence.interval === 0
            : parsed.getUTCMonth() === anchorMonth && parsed.getUTCDate() === anchorDay && yearOffset % recurrence.interval === 0;
      if (matches) {
        dates.push(candidate);
        if (limit !== null && dates.length >= limit) break;
      }
    }
    candidate = addDays(candidate, 1);
  }
  return dates;
}

function formatSeriesEnd(series: Pick<EventSeries, 'endsOn' | 'occurrenceLimit'>): string {
  if (series.endsOn) return `até ${longDate.format(dateFromIso(series.endsOn))}`;
  if (series.occurrenceLimit) {
    return `durante ${series.occurrenceLimit} ${series.occurrenceLimit === 1 ? 'ocorrência' : 'ocorrências'}`;
  }
  return 'sem data de fim';
}

export function getEventSeriesLabel(series: Pick<EventSeries, 'frequency' | 'interval' | 'weekdays' | 'anchorDate' | 'endsOn' | 'occurrenceLimit'>): string {
  const anchor = dateFromIso(series.anchorDate);
  const interval = Math.max(1, series.interval);
  let pattern: string;
  if (series.frequency === 'daily') {
    pattern = interval === 1 ? 'Todos os dias' : `A cada ${interval} dias`;
  } else if (series.frequency === 'weekly') {
    const days = series.weekdays.length ? series.weekdays : [getIsoWeekday(series.anchorDate)];
    if (days.length === 1) {
      pattern = interval === 1
        ? weekdayPlural[days[0] - 1][0].toUpperCase() + weekdayPlural[days[0] - 1].slice(1)
        : `A cada ${interval} semanas, ${weekdayPreposition[days[0] - 1]} ${weekdayLong[days[0] - 1]}`;
    } else {
      const names = days.map((day) => `${weekdayPreposition[day - 1]} ${weekdayLong[day - 1]}`);
      const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
      pattern = interval === 1 ? `Todas as semanas, ${list}` : `A cada ${interval} semanas, ${list}`;
    }
  } else if (series.frequency === 'monthly') {
    pattern = interval === 1
      ? `Todos os meses, no dia ${anchor.getUTCDate()}`
      : `A cada ${interval} meses, no dia ${anchor.getUTCDate()}`;
  } else {
    const month = longMonth.format(anchor);
    pattern = interval === 1
      ? `Todos os anos, a ${anchor.getUTCDate()} de ${month}`
      : `A cada ${interval} anos, a ${anchor.getUTCDate()} de ${month}`;
  }
  return `${pattern}, ${formatSeriesEnd(series)}`;
}

export function formatEventDate(date: string): string {
  return longDate.format(dateFromIso(date));
}

export function getEventSeriesBadge(series: Pick<EventSeries, 'frequency'>): string {
  const adverbs: Record<EventFrequency, string> = {
    daily: 'diariamente', weekly: 'semanalmente', monthly: 'mensalmente', yearly: 'anualmente',
  };
  return `Repete-se ${adverbs[series.frequency]}`;
}

export function getGroupEventSeries(group: Group): EventSeries[] {
  const series = [...(group.activity?.series ?? []), ...(group.sharedCalendar?.series ?? [])];
  return [...new Map(series.map((entry) => [entry.id, entry])).values()];
}

export function getEventSeries(group: Group, event: GroupEvent): EventSeries | undefined {
  return event.seriesId ? getGroupEventSeries(group).find((series) => series.id === event.seriesId) : undefined;
}

export function getEventSeriesOccurrences(group: Group, seriesId: string): GroupEvent[] {
  return getGroupEventHistory(group).filter((event) => event.seriesId === seriesId);
}

export function getAgendaEvents(events: GroupEvent[], period: 'upcoming' | 'past', today = getLisbonDate()): GroupEvent[] {
  const visible = events.filter((event) => getEventAgendaPeriod(event, today) === period);
  const representatives = new Map<string, GroupEvent>();
  const standalone: GroupEvent[] = [];
  const rank = (event: GroupEvent) => `${event.date < today ? '1' : '0'}:${event.date}`;
  for (const event of visible) {
    if (!event.seriesId) {
      standalone.push(event);
      continue;
    }
    const current = representatives.get(event.seriesId);
    if (!current || (period === 'upcoming' ? event.date < current.date : rank(event) > rank(current))) {
      representatives.set(event.seriesId, event);
    }
  }
  return [...standalone, ...representatives.values()]
    .sort((first, second) => `${first.date}T${first.time}`.localeCompare(`${second.date}T${second.time}`));
}

export function getEventResponseCounts(group: Group, event: GroupEvent): Record<EventResponse, number> {
  const counts = { yes: 0, no: 0, maybe: 0 };
  const memberIds = new Set(group.members.map((member) => member.id));
  for (const [memberId, response] of Object.entries(event.responses ?? {})) {
    if (memberIds.has(memberId)) counts[response] += 1;
  }
  return counts;
}

export function getEventAttendees(group: Group, event: GroupEvent): Person[] {
  return group.members.filter((member) => event.responses?.[member.id] === 'yes');
}

export function getEventPosts(group: Group, eventId: string): EventPost[] {
  const eventPosts = group.activity?.eventPosts;
  return eventPosts && Object.hasOwn(eventPosts, eventId) ? eventPosts[eventId] : [];
}

function saveEventPosts(group: Group, eventId: string, posts: EventPost[]): Group {
  return {
    ...group,
    activity: {
      ...group.activity,
      eventPosts: { ...group.activity?.eventPosts, [eventId]: posts },
    },
  };
}

export function publishEventPost(group: Group, actorId: string, eventId: string, message: string): Group {
  const author = group.members.find((member) => member.id === actorId);
  if (group.archived || !author) throw new Error('Só os membros podem publicar no evento.');
  if (!getGroupEventHistory(group).some((event) => event.id === eventId)) {
    throw new Error('O evento já não está disponível.');
  }

  const text = message.trim();
  if (!text) throw new Error('Escreve uma publicação para o evento.');

  const post = { id: crypto.randomUUID(), text, authorId: author.id, authorName: author.name, publishedAt: new Date().toISOString() };
  return saveEventPosts(group, eventId, [...getEventPosts(group, eventId), post]);
}

function getOwnEventPost(group: Group, actorId: string, eventId: string, postId: string) {
  if (group.archived || !isGroupMember(group, actorId)) throw new Error('Só os membros podem gerir as suas publicações.');
  const posts = getEventPosts(group, eventId);
  const post = posts.find((entry) => entry.id === postId);
  if (!post) throw new Error('A publicação já não está disponível.');
  if (post.authorId !== actorId) throw new Error('Só podes alterar as tuas publicações.');
  return { post, posts };
}

export function editEventPost(group: Group, actorId: string, eventId: string, postId: string, message: string): Group {
  const { post, posts } = getOwnEventPost(group, actorId, eventId, postId);
  const text = message.trim();
  if (!text) throw new Error('Escreve uma publicação para o evento.');
  if (text === post.text) return group;

  const edited = { ...post, text, editedAt: new Date().toISOString() };
  return saveEventPosts(group, eventId, posts.map((entry) => entry.id === post.id ? edited : entry));
}

export function deleteEventPost(group: Group, actorId: string, eventId: string, postId: string): Group {
  const { posts } = getOwnEventPost(group, actorId, eventId, postId);
  return saveEventPosts(group, eventId, posts.filter((entry) => entry.id !== postId));
}

export function respondToEvent(group: Group, actorId: string, eventId: string, response: EventResponse): Group {
  if (group.archived || !isGroupMember(group, actorId)) throw new Error('Só os membros podem responder ao evento.');
  if (!isEventResponse(response)) throw new Error('Escolhe Sim, Não ou Talvez.');

  const events = getLocalEvents(group);
  const event = events.find((candidate) => candidate.id === eventId);
  if (!event) throw new Error('O evento já não está disponível.');
  if (event.cancelled) throw new Error('O evento foi cancelado.');
  if (event.responses?.[actorId] === response) return group;

  const updated = { ...event, responses: { ...event.responses, [actorId]: response } };
  return {
    ...group,
    activity: { ...group.activity, events: events.map((candidate) => candidate.id === eventId ? updated : candidate) },
  };
}

function updateCalendar(group: Group, events: GroupEvent[], event: GroupEvent, kind: NotificationKind): Group {
  const notification = {
    id: crypto.randomUUID(),
    eventId: event.id,
    eventTitle: event.title,
    kind,
    publishedAt: new Date().toISOString(),
    recipientIds: group.members.map((member) => member.id),
  };
  return {
    ...group,
    activity: {
      ...group.activity,
      events,
      notifications: [notification, ...(group.activity?.notifications ?? [])],
    },
  };
}

export function getEventInputErrors(input: EventInput) {
  const title = input.title.trim();
  const recurrence = input.recurrence;
  const interval = recurrence?.interval ?? 0;
  const recurrenceInvalid = !!recurrence && (
    !isEventFrequency(recurrence.frequency) || !Number.isInteger(interval) || interval < 1 || interval > 52
    || (recurrence.endsOn !== null && recurrence.occurrenceLimit !== null)
    || input.date < getLisbonDate()
  );
  return {
    title: !title ? 'Escreve o título do evento.' : title.length > 100 ? 'Encurta o título para 100 caracteres.' : undefined,
    date: !input.date ? 'Indica a data do evento.' : !isDate(input.date) ? 'Escolhe uma data válida.' : undefined,
    time: input.time && !timePattern.test(input.time) ? 'Escolhe uma hora válida.' : undefined,
    location: input.location.trim().length > 120 ? 'Encurta o local para 120 caracteres.' : undefined,
    description: input.description.trim().length > eventDescriptionLimit ? `Encurta a descrição para ${eventDescriptionLimit} caracteres.` : undefined,
    recurrence: recurrenceInvalid ? 'Revê as opções da repetição.' : undefined,
    weekdays: recurrence?.frequency === 'weekly' && (!Array.isArray(recurrence.weekdays) || recurrence.weekdays.length === 0)
      ? 'Escolhe pelo menos um dia da semana.' : undefined,
    endsOn: recurrence?.endsOn && (!isDate(recurrence.endsOn) || recurrence.endsOn < input.date)
      ? 'Escolhe uma data final depois do início.' : undefined,
    occurrenceLimit: recurrence?.occurrenceLimit !== null && recurrence?.occurrenceLimit !== undefined
      && (!Number.isInteger(recurrence.occurrenceLimit) || recurrence.occurrenceLimit < 1 || recurrence.occurrenceLimit > 400)
      ? 'Indica entre 1 e 400 ocorrências.' : undefined,
  };
}

function activityNotification(group: Group, eventId: string, eventTitle: string, kind: NotificationKind): ActivityNotification {
  return {
    id: crypto.randomUUID(),
    eventId,
    eventTitle,
    kind,
    publishedAt: new Date().toISOString(),
    recipientIds: group.members.map((member) => member.id),
  };
}

function saveEventSeriesState(group: Group, events: GroupEvent[], series: EventSeries[], notification: ActivityNotification): Group {
  return {
    ...group,
    activity: {
      ...group.activity,
      events,
      series,
      notifications: [notification, ...(group.activity?.notifications ?? [])],
    },
  };
}

function eventFieldsMatch(event: GroupEvent, input: EventInput): boolean {
  return event.title === input.title.trim() && event.date === input.date && event.time === input.time &&
    event.location === input.location.trim() && event.description === input.description.trim();
}

function createLocalEventSeries(group: Group, input: EventInput, recurrence: EventRecurrence, eventId?: string): Group {
  const dates = getEventSeriesDates(input.date, recurrence);
  if (dates.length === 0) throw new Error('A repetição não gera nenhuma data.');
  const title = input.title.trim();
  const location = input.location.trim();
  const description = input.description.trim();
  const seriesId = crypto.randomUUID();
  const existing = eventId ? getLocalEvents(group).find((event) => event.id === eventId) : undefined;
  const series: EventSeries = {
    id: seriesId,
    frequency: recurrence.frequency,
    interval: recurrence.interval,
    weekdays: recurrence.weekdays,
    anchorDate: input.date,
    endsOn: recurrence.endsOn,
    occurrenceLimit: recurrence.occurrenceLimit,
  };
  const occurrences: GroupEvent[] = dates.map((date, index) => ({
    id: index === 0 && eventId ? eventId : crypto.randomUUID(),
    title,
    date,
    time: input.time,
    location,
    description,
    cancelled: false,
    seriesId,
    responses: index === 0 ? existing?.responses : undefined,
  }));
  return saveEventSeriesState(group,
    [...getLocalEvents(group).filter((event) => event.id !== eventId), ...occurrences],
    [...(group.activity?.series ?? []), series],
    activityNotification(group, occurrences[0].id, title, eventId ? 'updated' : 'created'));
}

export function saveEvent(group: Group, actorId: string, input: EventInput, eventId?: string): Group {
  if (!canManageGroupOperations(group, actorId)) throw new Error('O teu cargo não permite alterar a agenda.');

  const error = Object.values(getEventInputErrors(input)).find(Boolean);
  if (error) throw new Error(error);
  const title = input.title.trim();
  const location = input.location.trim();
  const description = input.description.trim();
  const fields = { title, date: input.date, time: input.time, location, description };
  const scope = input.scope ?? 'occurrence';
  const recurrence = input.recurrence ? normalizeEventRecurrence(input.recurrence, input.date) : null;
  const events = getLocalEvents(group);
  const seriesList = group.activity?.series ?? [];
  const previous = eventId ? events.find((event) => event.id === eventId) : undefined;
  if (eventId && (!previous || previous.cancelled)) throw new Error('Este evento já não pode ser alterado.');
  if (previous && previous.date < getLisbonDate() && scope !== 'occurrence') {
    throw new Error('As ocorrências passadas só podem ser alteradas individualmente.');
  }

  if (!previous) {
    if (recurrence) return createLocalEventSeries(group, { ...input, ...fields }, recurrence);
    const event: GroupEvent = { id: eventId ?? crypto.randomUUID(), ...fields, cancelled: false };
    return updateCalendar(group, [...events, event], event, 'created');
  }

  if (!previous.seriesId) {
    if (recurrence) return createLocalEventSeries(group, { ...input, ...fields }, recurrence, previous.id);
    if (eventFieldsMatch(previous, input)) return group;
    const event: GroupEvent = { ...previous, ...fields };
    return updateCalendar(group, events.map((candidate) => candidate.id === eventId ? event : candidate), event, 'updated');
  }

  const previousSeries = seriesList.find((series) => series.id === previous.seriesId);
  if (!previousSeries || scope === 'occurrence') {
    if (eventFieldsMatch(previous, input)) return group;
    const event: GroupEvent = { ...previous, ...fields, seriesException: true };
    return updateCalendar(group, events.map((candidate) => candidate.id === eventId ? event : candidate), event, 'updated');
  }

  if (input.date < previous.date) throw new Error('Escolhe uma data igual ou posterior à ocorrência atual.');

  if (!recurrence) {
    const future = events.filter((event) => event.seriesId === previous.seriesId && event.date > previous.date);
    const futureIds = new Set(future.map((event) => event.id));
    const updatedEvents = events.filter((event) => !futureIds.has(event.id)).map((event) =>
      event.id === previous.id ? { ...event, ...fields, seriesId: undefined, seriesException: false } : event);
    const nextSeries = seriesList.map((series) => series.id === previous.seriesId
      ? { ...series, endsOn: addDays(previous.date, -1), occurrenceLimit: null } : series);
    return saveEventSeriesState(group, updatedEvents, nextSeries,
      activityNotification(group, previous.id, title, 'updated'));
  }

  const scheduleChanged = recurrence.frequency !== previousSeries.frequency
    || recurrence.interval !== previousSeries.interval
    || recurrence.weekdays.join(',') !== previousSeries.weekdays.join(',')
    || recurrence.endsOn !== previousSeries.endsOn
    || recurrence.occurrenceLimit !== previousSeries.occurrenceLimit
    || input.date !== previous.date;

  if (!scheduleChanged) {
    const cutoff = scope === 'following' ? previous.date : getLisbonDate();
    const updatedEvents = events.map((event) => event.seriesId === previous.seriesId && !event.cancelled && event.date >= cutoff
      ? { ...event, title, time: input.time, location, description, seriesException: false } : event);
    return saveEventSeriesState(group, updatedEvents, seriesList,
      activityNotification(group, previous.id, title, 'updated'));
  }

  const oldSeries = seriesList.map((series) => series.id === previous.seriesId
    ? { ...series, endsOn: addDays(previous.date, -1), occurrenceLimit: null } : series);
  const newSeriesId = crypto.randomUUID();
  const dates = getEventSeriesDates(input.date, recurrence);
  if (dates.length === 0) throw new Error('A repetição não gera nenhuma data.');
  const newSeries: EventSeries = {
    id: newSeriesId,
    frequency: recurrence.frequency,
    interval: recurrence.interval,
    weekdays: recurrence.weekdays,
    anchorDate: input.date,
    endsOn: recurrence.endsOn,
    occurrenceLimit: recurrence.occurrenceLimit,
  };
  const keptEvents = events.filter((event) => !(event.seriesId === previous.seriesId && event.date > previous.date));
  const updatedEvents = keptEvents.map((event) => event.id === previous.id
    ? { ...event, ...fields, seriesId: newSeriesId, seriesException: false } : event);
  const generated: GroupEvent[] = dates.slice(1).map((date) => ({
    id: crypto.randomUUID(), ...fields, date, cancelled: false, seriesId: newSeriesId,
  }));
  return saveEventSeriesState(group, [...updatedEvents, ...generated], [...oldSeries, newSeries],
    activityNotification(group, previous.id, title, 'updated'));
}

export function cancelEvent(group: Group, actorId: string, eventId: string, scope: EventScope = 'occurrence'): Group {
  if (!canManageGroupOperations(group, actorId)) throw new Error('O teu cargo não permite alterar a agenda.');
  const events = getLocalEvents(group);
  const previous = events.find((event) => event.id === eventId);
  if (!previous) throw new Error('O evento já não está disponível.');
  if (previous.cancelled) return group;
  if (previous.seriesId && previous.date < getLisbonDate() && scope !== 'occurrence') {
    throw new Error('As ocorrências passadas só podem ser canceladas individualmente.');
  }
  if (scope === 'occurrence' || !previous.seriesId) {
    const cancelled = { ...previous, cancelled: true };
    return updateCalendar(group, events.map((event) => event.id === eventId ? cancelled : event), cancelled, 'cancelled');
  }
  const seriesList = group.activity?.series ?? [];
  const series = seriesList.find((entry) => entry.id === previous.seriesId);
  if (!series) {
    const cancelled = { ...previous, cancelled: true };
    return updateCalendar(group, events.map((event) => event.id === eventId ? cancelled : event), cancelled, 'cancelled');
  }
  const cutoff = scope === 'following' ? previous.date : getLisbonDate();
  const updatedEvents = events.map((event) => event.seriesId === series.id && !event.cancelled && event.date >= cutoff
    ? { ...event, cancelled: true } : event);
  if (updatedEvents.every((event, index) => event === events[index])) return group;
  const nextSeries = seriesList.map((entry) => entry.id === series.id
    ? { ...entry, endsOn: addDays(cutoff, -1), occurrenceLimit: null } : entry);
  return saveEventSeriesState(group, updatedEvents, nextSeries,
    activityNotification(group, previous.id, previous.title, 'cancelled'));
}

export function getNotifications(groups: Group[], actorId: string): GroupNotification[] {
  return groups.flatMap((group) => {
    if (!isGroupMember(group, actorId)) return [];
    const notifications = [...(group.activity?.notifications ?? []), ...(group.sharedCalendar?.notifications ?? [])]
      .filter((entry) => entry.recipientIds.includes(actorId));
    const legacyEvents = notifications.some((entry) => !entry.eventId) ? getGroupEventHistory(group) : [];
    return notifications.map((notification) => {
      const matches = notification.eventId ? [] : legacyEvents.filter((event) => event.title === notification.eventTitle);
      const eventId = notification.eventId ?? (matches.length === 1 ? matches[0].id : undefined);
      return { ...notification, eventId, groupId: group.id, groupName: group.name };
    });
  }).sort((first, second) => second.publishedAt.localeCompare(first.publishedAt));
}

export function hasGossiped(group: Group, actorId: string, date = getLisbonDate()): boolean {
  return (group.activity?.gossipQuota ?? []).some((quota) => quota.memberId === actorId && quota.date === date);
}

export function publishGossip(group: Group, actorId: string, message: string): Group {
  if (!isGroupMember(group, actorId)) throw new Error('Só os membros podem publicar no mural.');
  const now = new Date();
  const date = getLisbonDate(now);
  if (hasGossiped(group, actorId, date)) throw new Error(gossipQuotaError);
  const text = message.trim();
  if (!text || text.length > gossipCharacterLimit) throw new Error(`Escreve uma mensagem com até ${gossipCharacterLimit} caracteres.`);

  const post = { id: crypto.randomUUID(), text, publishedAt: now.toISOString(), hidden: false };
  const quotas = (group.activity?.gossipQuota ?? []).filter((quota) => quota.date === date);
  return {
    ...group,
    activity: {
      ...group.activity,
      gossip: [post, ...(group.activity?.gossip ?? [])],
      gossipQuota: [...quotas, { memberId: actorId, date }].sort((first, second) => first.memberId.localeCompare(second.memberId)),
    },
  };
}

export function getModerationPosts(group: Group): GossipPost[] {
  return [...(group.activity?.gossip ?? [])].sort((first, second) => second.publishedAt.localeCompare(first.publishedAt));
}

export function moderateGossip(group: Group, actorId: string, postId: string, hidden: boolean): Group {
  if (!isPlatformAdmin(actorId)) throw new Error('Só a administração da plataforma pode moderar o mural.');
  const posts = group.activity?.gossip ?? [];
  if (!posts.some((post) => post.id === postId)) throw new Error('A publicação já não está disponível.');
  return {
    ...group,
    activity: { ...group.activity, gossip: posts.map((post) => post.id === postId ? { ...post, hidden } : post) },
  };
}
