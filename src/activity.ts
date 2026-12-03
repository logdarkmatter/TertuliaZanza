import { canManageGroupOperations, isGroupMember, isPlatformAdmin } from './domain';
import type { Group, Person } from './domain';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const lisbonDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' });
const legacyEventId = 'initial-event';
export const eventDescriptionLimit = 500;

export type EventInput = {
  title: string;
  date: string;
  time: string;
  location: string;
  description: string;
};

export type EventResponse = 'yes' | 'no' | 'maybe';

export type GroupEvent = EventInput & {
  id: string;
  cancelled: boolean;
  responses?: Record<string, EventResponse>;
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
  eventPosts?: Record<string, EventPost[]>;
  notifications?: ActivityNotification[];
  gossip?: GossipPost[];
  gossipQuota?: GossipQuota[];
};
export type SharedCalendar = Pick<GroupActivity, 'events' | 'notifications'>;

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

function isEvent(value: unknown): value is GroupEvent {
  return isRecord(value) && typeof value.id === 'string' && typeof value.title === 'string' && isDate(value.date) &&
    typeof value.time === 'string' && (!value.time || timePattern.test(value.time)) &&
    typeof value.location === 'string' && typeof value.description === 'string' && typeof value.cancelled === 'boolean' &&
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
  return isRecord(value) && isOptionalList(value.events, isEvent) &&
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
  return {
    title: !title ? 'Escreve o título do evento.' : title.length > 100 ? 'Encurta o título para 100 caracteres.' : undefined,
    date: !input.date ? 'Indica a data do evento.' : !isDate(input.date) ? 'Escolhe uma data válida.' : undefined,
    time: input.time && !timePattern.test(input.time) ? 'Escolhe uma hora válida.' : undefined,
    location: input.location.trim().length > 120 ? 'Encurta o local para 120 caracteres.' : undefined,
    description: input.description.trim().length > eventDescriptionLimit ? `Encurta a descrição para ${eventDescriptionLimit} caracteres.` : undefined,
  };
}

export function saveEvent(group: Group, actorId: string, input: EventInput, eventId?: string): Group {
  if (!canManageGroupOperations(group, actorId)) throw new Error('O teu cargo não permite alterar a agenda.');

  const error = Object.values(getEventInputErrors(input)).find(Boolean);
  if (error) throw new Error(error);
  const title = input.title.trim();
  const location = input.location.trim();
  const description = input.description.trim();

  const events = getLocalEvents(group);
  const previous = eventId ? events.find((event) => event.id === eventId) : undefined;
  if (eventId && (!previous || previous.cancelled)) throw new Error('Este evento já não pode ser alterado.');
  const event = { id: eventId ?? crypto.randomUUID(), title, date: input.date, time: input.time, location, description, cancelled: false, responses: previous?.responses };
  if (previous && previous.title === title && previous.date === input.date && previous.time === input.time &&
      previous.location === location && previous.description === description) return group;
  const updated = previous ? events.map((candidate) => candidate.id === eventId ? event : candidate) : [...events, event];
  return updateCalendar(group, updated, event, previous ? 'updated' : 'created');
}

export function cancelEvent(group: Group, actorId: string, eventId: string): Group {
  if (!canManageGroupOperations(group, actorId)) throw new Error('O teu cargo não permite alterar a agenda.');
  const events = getLocalEvents(group);
  const previous = events.find((event) => event.id === eventId);
  if (!previous) throw new Error('O evento já não está disponível.');
  if (previous.cancelled) return group;
  const cancelled = { ...previous, cancelled: true };
  return updateCalendar(group, events.map((event) => event.id === eventId ? cancelled : event), cancelled, 'cancelled');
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
