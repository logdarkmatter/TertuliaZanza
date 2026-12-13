import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Bell, CalendarDays, CalendarPlus, CalendarRange, ChevronDown, Clock, Link, MapPin, MessageCircle, Plus, Share2, UsersRound, Vote } from 'lucide-react';
import { FieldError, FieldLabel } from './AccountFields';
import { AgendaPollsPanel } from './AgendaPollsPanel';
import { GossipPanel } from './GossipPanel';
import {
  cancelEvent, deleteEventPost, editEventPost, eventDescriptionLimit, formatEventDate, getAgendaEvents, getEventAttendees, getEventInputErrors,
  getEventPosts, getEventResponseCounts, getEventSeries, getEventSeriesBadge, getEventSeriesLabel, getEventSeriesOccurrences,
  getGroupAgendaPollsHref, getGroupEventHistory, getGroupEventHref, getGroupEventSeries, getLisbonDate, getIsoWeekday, getWeekdayLabel, getWeekdayLongLabel,
  getNotifications, normalizeEventRecurrence, publishEventPost, respondToEvent, saveEvent,
} from './activity';
import type { EventFrequency, EventInput, EventPost, EventRecurrence, EventResponse, EventScope, EventSeries, GroupEvent, GroupNotification } from './activity';
import { canManageGroupOperations, isGroupMember } from './domain';
import type { Group, GroupFeatureProps, Person } from './domain';
import { useFormValidation } from './formValidation';
import { downloadCalendar, getCalendarFileName, getGoogleCalendarUrl } from './ics';
import { getShareUrl } from './share';
import type { HostedCalendarActions } from './sharedCalendars';
import { useSharedSocial } from './sharedSocial';
import type { SharedSocialActions } from './sharedSocial';
import type { AccountClient } from './supabase';
import { reopenCommunicationEvent } from './officialContent';
import { getDemoOfficialNotifications, getOfficialNotificationLink, isAdmissionActionNotice, useOfficialNotifications } from './officialNotifications';
import { PersonAvatar } from './ProfileAvatar';
import { FormattedRuleText, RuleTextEditor } from './RuleTextEditor';
import './activity.css';

const calendarDate = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'long',
  timeZone: 'Europe/Lisbon',
});

const activityTime = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Lisbon',
});

const calendarMonth = new Intl.DateTimeFormat('pt-PT', { month: 'short', timeZone: 'Europe/Lisbon' });

function EventDate({ date }: { date: string }) {
  const calendarDay = new Date(`${date}T12:00:00Z`);
  return (
    <time className="activity-date" dateTime={date} aria-label={calendarDate.format(calendarDay)}>
      <strong>{calendarDay.getUTCDate()}</strong><span>{calendarMonth.format(calendarDay).replace('.', '')}</span>
    </time>
  );
}

type EventDraft = {
  title: string;
  date: string;
  time: string;
  location: string;
  description: string;
  repeats: boolean;
  recurrence: EventRecurrence;
  scope: EventScope;
};

const recurrenceUnits: Record<EventFrequency, [string, string]> = {
  daily: ['dia', 'dias'],
  weekly: ['semana', 'semanas'],
  monthly: ['mês', 'meses'],
  yearly: ['ano', 'anos'],
};

function defaultRecurrence(date: string): EventRecurrence {
  return { frequency: 'weekly', interval: 1, weekdays: [getIsoWeekday(date)], endsOn: null, occurrenceLimit: null };
}

function seriesRecurrence(series: EventSeries): EventRecurrence {
  return {
    frequency: series.frequency,
    interval: series.interval,
    weekdays: [...series.weekdays],
    endsOn: series.endsOn,
    occurrenceLimit: series.occurrenceLimit,
  };
}

function draftValidationInput(draft: EventDraft, series?: EventSeries): EventInput {
  return {
    title: draft.title,
    date: draft.date,
    time: draft.time,
    location: draft.location,
    description: draft.description,
    recurrence: draft.repeats && !(series && draft.scope === 'occurrence') ? draft.recurrence : null,
    scope: draft.scope,
  };
}

function draftInput(draft: EventDraft, series?: EventSeries): EventInput {
  const input = draftValidationInput(draft, series);
  return {
    ...input,
    recurrence: input.recurrence ? normalizeEventRecurrence(input.recurrence, draft.date) : null,
  };
}

function recurrenceSummary(draft: EventDraft): string {
  if (!draft.date) return 'Escolhe primeiro a data de início.';
  return getEventSeriesLabel({ ...normalizeEventRecurrence(draft.recurrence, draft.date), anchorDate: draft.date });
}

const scopeOptions: { value: EventScope; label: string }[] = [
  { value: 'occurrence', label: 'Apenas esta ocorrência' },
  { value: 'following', label: 'Esta e as seguintes' },
  { value: 'series', label: 'Toda a série' },
];

function saveNotice(draft: EventDraft, creating: boolean, series?: EventSeries): string {
  if (creating) return draft.repeats ? 'Série criada.' : 'Evento criado.';
  if (draft.scope && draft.scope !== 'occurrence' && (series || draft.repeats)) {
    return draft.scope === 'following' ? 'Ocorrências atualizadas.' : 'Série atualizada.';
  }
  if (draft.repeats && !series) return 'Série criada.';
  return 'Evento atualizado.';
}

function cancelNotice(scope: EventScope): string {
  return scope === 'following' ? 'Ocorrências canceladas.' : scope === 'series' ? 'Série cancelada.' : 'Evento cancelado.';
}

const responseOptions = [
  { value: 'yes', label: 'Sim' },
  { value: 'no', label: 'Não' },
  { value: 'maybe', label: 'Talvez' },
] as const;

function EventMetadata({ event }: { event: GroupEvent }) {
  if (!event.time && !event.location) return null;
  return <div className="activity-event__meta">
    {event.time && <span><Clock size={15} aria-hidden="true" /> <time dateTime={`${event.date}T${event.time}`}>{event.time}</time></span>}
    {event.location && <span><MapPin size={15} aria-hidden="true" /> {event.location}</span>}
  </div>;
}

function EventListItem({ groupId, event, actorId, upcoming, series }: {
  groupId: string; event: GroupEvent; actorId: string; upcoming: boolean; series?: EventSeries;
}) {
  const response = responseOptions.find(({ value }) => value === event.responses?.[actorId]);
  return <li className="activity-card activity-event activity-event--summary">
    <EventDate date={event.date} />
    <div className="activity-event__content">
      <div className="activity-event__title">
        <h3>{event.title}</h3>
        {event.cancelled && <span className="activity-event__status">Cancelado</span>}
        {series && <span className="activity-event__series" title={getEventSeriesLabel(series)}>{getEventSeriesBadge(series)}</span>}
      </div>
      <EventMetadata event={event} />
      {!event.cancelled && (response || upcoming) && <p className="activity-event__response" data-response={response?.value}>
        {response ? <>A tua resposta <strong>{response.label}</strong></> : 'Por responder'}
      </p>}
    </div>
    <a className="activity-event__open" href={getGroupEventHref(groupId, event.id)} aria-label={`Ver evento ${event.title}`}>
      Ver evento <ArrowRight size={16} aria-hidden="true" />
    </a>
  </li>;
}

function EventSeriesDates({ group, event }: { group: Group; event: GroupEvent }) {
  const series = getEventSeries(group, event);
  if (!series) return null;
  const occurrences = getEventSeriesOccurrences(group, series.id);
  if (occurrences.length === 0) return null;
  return <details className="activity-event-disclosure activity-series-dates">
    <summary>
      <CalendarDays size={17} aria-hidden="true" />
      <span>Datas desta série</span>
      <span className="activity-event-disclosure__count" aria-hidden="true">{occurrences.length}</span>
      <ChevronDown className="activity-event-disclosure__chevron" size={17} aria-hidden="true" />
    </summary>
    <p className="activity-copy activity-series-dates__summary">{getEventSeriesLabel(series)}</p>
    <ol className="activity-series-dates__list" aria-label="Datas desta série">
      {occurrences.map((occurrence) => <li key={occurrence.id}>
        <a href={getGroupEventHref(group.id, occurrence.id)} aria-current={occurrence.id === event.id ? 'page' : undefined}>
          {formatEventDate(occurrence.date)}{occurrence.time ? ` · ${occurrence.time}` : ''}
        </a>
        {occurrence.cancelled && <span className="activity-series-dates__cancelled">Cancelado</span>}
      </li>)}
    </ol>
  </details>;
}

function EventAttendance({ group, actorId, event, onRespond, pending, shared }: {
  group: Group;
  actorId: string;
  event: GroupEvent;
  onRespond: (response: EventResponse) => void;
  pending: boolean;
  shared: boolean;
}) {
  const counts = getEventResponseCounts(group, event);
  const currentResponse = event.responses?.[actorId];

  return (
    <fieldset className="activity-rsvp" disabled={pending}>
      <legend>Vais a este evento?</legend>
      <div className="activity-rsvp__options">
        {responseOptions.map(({ value, label }) => {
          const count = counts[value];
          return (
            <button key={value} type="button" className="button button--quiet activity-rsvp__choice"
              aria-pressed={currentResponse === value} aria-label={`${label}, ${count} ${count === 1 ? 'resposta' : 'respostas'}`}
              onClick={() => onRespond(value)}>
              {label}<span className="activity-rsvp__count" aria-hidden="true">{count}</span>
            </button>
          );
        })}
      </div>
      {shared && <p className="activity-copy">Responde «Sim» para receberes um lembrete 24 horas antes.</p>}
    </fieldset>
  );
}

function EventAttendees({ group, event, expanded }: { group: Group; event: GroupEvent; expanded: boolean }) {
  const attendees = getEventAttendees(group, event);

  return (
    <details className="activity-event-disclosure" open={expanded || undefined}>
      <summary>
        <UsersRound size={17} aria-hidden="true" />
        <span>Quem vai</span>
        <span className="activity-event-disclosure__count" aria-hidden="true">{attendees.length}</span>
        <ChevronDown className="activity-event-disclosure__chevron" size={17} aria-hidden="true" />
      </summary>
      {attendees.length === 0 ? (
        <p className="activity-event-disclosure__empty">Ainda ninguém confirmou presença.</p>
      ) : (
        <ul className="activity-event-attendees" role="list" aria-label="Participantes confirmados">
          {attendees.map((person) => (
            <li key={person.id}>
              <PersonAvatar person={person} />
              <span>{person.name}</span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function DiscussionPost({ post, editable, onEdit, onDelete }: {
  post: EventPost;
  editable: boolean;
  onEdit: (message: string) => string | undefined | Promise<string | undefined>;
  onDelete: () => string | undefined | Promise<string | undefined>;
}) {
  const [draft, setDraft] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft === undefined || busy) return;
    setBusy(true);
    const result = await onEdit(draft);
    setBusy(false);
    setError(result);
    if (!result) setDraft(undefined);
  }

  async function confirmDelete() {
    if (busy) return;
    setBusy(true);
    setError(await onDelete());
    setBusy(false);
  }

  return (
    <li className="activity-post activity-discussion-post">
      <div className="activity-post__meta">
        <strong>{post.authorName}</strong>
        <time dateTime={post.publishedAt}>{activityTime.format(new Date(post.publishedAt))}</time>
        {post.editedAt && <span className="activity-discussion-post__edited">Editada</span>}
      </div>
      {draft !== undefined ? (
        <form className="activity-event-form activity-rich-editor" onSubmit={submitEdit}>
          <fieldset className="rules-editor__fields" disabled={busy}>
            <RuleTextEditor label="Editar publicação" value={draft} rows={3} autoFocus required
              onChange={(value) => { setDraft(value); setError(undefined); }} />
          </fieldset>
          <div className="activity-actions">
            <button type="submit" className="button button--primary" disabled={!draft.trim() || busy}>Guardar publicação</button>
            <button type="button" className="button button--quiet" disabled={busy} onClick={() => { setDraft(undefined); setError(undefined); }}>Cancelar</button>
          </div>
        </form>
      ) : <FormattedRuleText className="activity-discussion-post__body" value={post.text} />}
      {editable && draft === undefined && (confirming ? (
        <div className="activity-post">
          <p className="activity-copy">Queres apagar esta publicação?</p>
          <div className="activity-actions">
            <button type="button" className="button activity-danger" disabled={busy} onClick={() => void confirmDelete()}>Confirmar eliminação</button>
            <button type="button" className="button button--quiet" disabled={busy} onClick={() => { setConfirming(false); setError(undefined); }}>Cancelar</button>
          </div>
        </div>
      ) : (
        <div className="activity-discussion-post__tools">
          <button type="button" aria-label="Editar publicação" onClick={() => { setDraft(post.text); setError(undefined); }}>Editar</button>
          <button type="button" aria-label="Apagar publicação" onClick={() => { setConfirming(true); setError(undefined); }}>Apagar</button>
        </div>
      ))}
      {error && <p className="activity-error" role="alert">{error}</p>}
    </li>
  );
}

function SharedSocialStatus({ social }: { social: NonNullable<SharedSocialActions> }) {
  if (social.error) return <div className="activity-actions"><p className="activity-error" role="alert">{social.error}</p>
    <button className="button button--quiet" type="button" onClick={() => void social.refresh()}>Tentar novamente</button></div>;
  if (!social.data) return <p className="activity-copy" role="status">A carregar publicações…</p>;
  return null;
}

function EventDiscussion({ group, actor, onUpdate, event, expanded, social }: GroupFeatureProps & {
  event: GroupEvent; expanded: boolean; social?: SharedSocialActions;
}) {
  const localPosts = getEventPosts(group, event.id);
  const sharedPosts = social?.data?.eventPosts?.[event.id] ?? [];
  const posts = [...localPosts, ...sharedPosts].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const postId = useRef<string | undefined>(undefined);
  const canWrite = !social || !!social.data;

  async function submit(eventForm: FormEvent<HTMLFormElement>) {
    eventForm.preventDefault();
    if (busy || !canWrite) return;
    setBusy(true);
    const result = social ? await social.writeEventPost(event.id, postId.current ??= crypto.randomUUID(), 'create', message)
      : onUpdate((current) => publishEventPost(current, actor.id, event.id, message), 'Publicação adicionada ao evento.');
    setBusy(false);
    setError(result);
    if (!result) { postId.current = undefined; setMessage(''); }
  }

  return (
    <details className="activity-event-disclosure" open={expanded || undefined}>
      <summary>
        <MessageCircle size={17} aria-hidden="true" />
        <span>Publicações</span>
        <span className="activity-event-disclosure__count" aria-hidden="true">{posts.length}</span>
        <ChevronDown className="activity-event-disclosure__chevron" size={17} aria-hidden="true" />
      </summary>
      <div className="activity-event-discussion">
        {social && <SharedSocialStatus social={social} />}
        {social && localPosts.length > 0 && <p className="activity-copy">As publicações antigas deste navegador continuam disponíveis aqui.</p>}
        {posts.length > 0 ? (
          <ol className="activity-event-discussion__posts" role="list" aria-label="Publicações do evento">
            {posts.map((post) => {
              const isShared = sharedPosts.includes(post);
              return <DiscussionPost key={post.id} post={post} editable={post.authorId === actor.id}
                onEdit={(text) => isShared && social ? social.writeEventPost(event.id, post.id, 'edit', text)
                  : onUpdate((current) => editEventPost(current, actor.id, event.id, post.id, text), 'Publicação atualizada.')}
                onDelete={() => isShared && social ? social.writeEventPost(event.id, post.id, 'delete')
                  : onUpdate((current) => deleteEventPost(current, actor.id, event.id, post.id), 'Publicação apagada.')} />;
            })}
          </ol>
        ) : canWrite && <p className="activity-event-disclosure__empty">Ainda não há publicações neste evento.</p>}
        {canWrite && <form className="activity-event-form activity-rich-editor" onSubmit={submit}>
          <fieldset className="rules-editor__fields" disabled={busy}>
            <RuleTextEditor label="Escreve uma publicação" value={message} rows={3} required
              onChange={(value) => { postId.current = undefined; setMessage(value); setError(undefined); }} />
          </fieldset>
          {error && <p className="activity-error" role="alert">{error}</p>}
          <div className="activity-actions">
            <button type="submit" className="button button--primary" disabled={!message.trim() || busy}>Publicar</button>
          </div>
        </form>}
      </div>
    </details>
  );
}

type EventShareState = 'shared' | 'copied' | 'manual' | 'exported' | 'series-exported';

function EventShare({ group, event, series, href }: { group: Group; event: GroupEvent; series?: EventSeries; href: string }) {
  const [state, setState] = useState<EventShareState>();
  const [seriesCount, setSeriesCount] = useState(0);
  const url = getShareUrl(href);
  const calendarName = `Tertúlia Zanza · ${group.name}`;
  const when = `${formatEventDate(event.date)}${event.time ? ` às ${event.time}` : ''}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState('copied');
    } catch {
      setState('manual');
    }
  }

  async function share() {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${event.title} · ${group.name}`,
          text: `${when}${event.location ? ` · ${event.location}` : ''}`,
          url,
        });
        setState('shared');
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    await copy();
  }

  function exportSingle() {
    downloadCalendar([{ ...event, url }], getCalendarFileName(event.title), { calendarName });
    setState('exported');
  }

  function exportSeries() {
    if (!series) return;
    const occurrences = getEventSeriesOccurrences(group, series.id)
      .filter((occurrence) => !occurrence.cancelled && occurrence.date >= event.date);
    if (occurrences.length === 0) return;
    downloadCalendar(occurrences.map((occurrence) => ({
      ...occurrence,
      url: getShareUrl(getGroupEventHref(group.id, occurrence.id)),
    })), getCalendarFileName(event.title, true), { calendarName });
    setSeriesCount(occurrences.length);
    setState('series-exported');
  }

  return (
    <div className="activity-event-share">
      <div className="activity-actions">
        <button type="button" className="button button--quiet" onClick={() => void share()}>
          <Share2 size={16} aria-hidden="true" /> Partilhar
        </button>
        <button type="button" className="button button--quiet" onClick={() => void copy()}>
          <Link size={16} aria-hidden="true" /> Copiar link
        </button>
        {!event.cancelled && (
          <button type="button" className="button button--quiet" onClick={exportSingle}>
            <CalendarPlus size={16} aria-hidden="true" /> Exportar .ics
          </button>
        )}
        {!event.cancelled && !series && (
          <a className="button button--quiet" href={getGoogleCalendarUrl({ ...event, url }, group.name)}
            target="_blank" rel="noreferrer">Google Calendar</a>
        )}
        {series && (
          <button type="button" className="button button--quiet" onClick={exportSeries}>
            <CalendarRange size={16} aria-hidden="true" /> Exportar série
          </button>
        )}
      </div>
      {state === 'shared' && <span className="activity-event-share__status" role="status">Evento partilhado.</span>}
      {state === 'copied' && <span className="activity-event-share__status" role="status">Link copiado.</span>}
      {state === 'exported' && <span className="activity-event-share__status" role="status">Ficheiro .ics gerado.</span>}
      {state === 'series-exported' && <span className="activity-event-share__status" role="status">
        Série exportada com {seriesCount} {seriesCount === 1 ? 'ocorrência' : 'ocorrências'}.
      </span>}
      {state === 'manual' && (
        <label className="activity-event-form activity-event-share__fallback">Link do evento
          <input value={url} readOnly autoFocus onFocus={(input) => input.currentTarget.select()} />
        </label>
      )}
    </div>
  );
}

function EventEditorField({ label, value, onChange, onBlur, error, required, disabled, autoFocus, type = 'text', maxLength }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  type?: 'text' | 'date' | 'time';
  maxLength?: number;
}) {
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const control = {
    id: fieldId, value, required, disabled, autoFocus, maxLength, onBlur,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errorId : undefined,
  };
  return (
    <div className="activity-event-form__field">
      <FieldLabel htmlFor={fieldId} required={required}>{label}</FieldLabel>
      <input {...control} type={type} onChange={(event) => onChange(event.target.value)} />
      <FieldError id={errorId} error={error} />
    </div>
  );
}

type AgendaProps = { eventId?: string; noticeId?: string; agendaView?: 'polls'; client?: AccountClient; sharedCalendar?: HostedCalendarActions };

function AgendaPanel({ group, actor, onUpdate, eventId, noticeId, agendaView, client, sharedCalendar, social }: GroupFeatureProps & AgendaProps & { social?: SharedSocialActions }) {
  const events = getGroupEventHistory(group);
  const canEdit = canManageGroupOperations(group, actor.id);
  const [period, setPeriod] = useState<'upcoming' | 'past'>('upcoming');
  const [editor, setEditor] = useState<{ id: string; creating: boolean; draft: EventDraft }>();
  const [confirmId, setConfirmId] = useState<string>();
  const [cancelScope, setCancelScope] = useState<EventScope>('occurrence');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const sharedIds = new Set(group.sharedCalendar?.events?.map(({ id }) => id));
  const seriesById = new Map(getGroupEventSeries(group).map((series) => [series.id, series]));
  const today = getLisbonDate();
  const eventDetail = eventId !== undefined;
  const showPolls = !eventDetail && agendaView === 'polls' && !!client;
  const calendarLoading = Boolean(sharedCalendar && !group.sharedCalendar && !sharedCalendar.unavailable);
  const editorEvent = editor && !editor.creating ? events.find((event) => event.id === editor.id) : undefined;
  const editorSeries = editorEvent?.seriesId ? seriesById.get(editorEvent.seriesId) : undefined;
  const validation = useFormValidation(editor ? getEventInputErrors(draftValidationInput(editor.draft, editorSeries)) : {});
  const visibleEvents = eventDetail
    ? events.filter((event) => event.id === eventId)
    : getAgendaEvents(events, period, today);
  if (!eventDetail && period === 'past') visibleEvents.reverse();

  function startEditing(event?: GroupEvent) {
    validation.reset();
    setConfirmId(undefined);
    setError('');
    const series = event?.seriesId ? seriesById.get(event.seriesId) : undefined;
    const date = event?.date ?? getLisbonDate();
    setEditor(event
      ? {
        id: event.id, creating: false,
        draft: {
          title: event.title, date: event.date, time: event.time, location: event.location, description: event.description,
          repeats: !!series, recurrence: series ? seriesRecurrence(series) : defaultRecurrence(date), scope: 'occurrence',
        },
      }
      : {
        id: crypto.randomUUID(), creating: true,
        draft: {
          title: '', date, time: '', location: '', description: '',
          repeats: false, recurrence: defaultRecurrence(date), scope: 'occurrence',
        },
      });
  }

  function updateDraft(update: (draft: EventDraft) => EventDraft) {
    setError('');
    setEditor((current) => current && { ...current, draft: update(current.draft) });
  }

  function changeField(field: 'title' | 'date' | 'time' | 'location' | 'description', value: string) {
    updateDraft((draft) => {
      if (field !== 'date' || !value) return { ...draft, [field]: value };
      const previousWeekday = draft.date ? getIsoWeekday(draft.date) : null;
      const nextWeekday = getIsoWeekday(value);
      let recurrence = draft.recurrence;
      if (recurrence.frequency === 'weekly') {
        const weekdays = previousWeekday !== null && previousWeekday !== nextWeekday
          ? recurrence.weekdays.filter((day) => day !== previousWeekday)
          : recurrence.weekdays;
        recurrence = { ...recurrence, weekdays: [...new Set([...weekdays, nextWeekday])].sort((first, second) => first - second) };
      }
      if (recurrence.endsOn === draft.date) recurrence = { ...recurrence, endsOn: value };
      return { ...draft, date: value, recurrence: normalizeEventRecurrence(recurrence, value) };
    });
  }

  function changeRecurrence(update: Partial<EventRecurrence>) {
    updateDraft((draft) => {
      const recurrence = { ...draft.recurrence, ...update };
      if (recurrence.frequency === 'weekly' && recurrence.weekdays.length === 0) {
        recurrence.weekdays = [draft.date ? getIsoWeekday(draft.date) : 1];
      }
      return { ...draft, recurrence };
    });
  }

  function changeScope(scope: EventScope) {
    updateDraft((draft) => ({
      ...draft,
      scope,
      repeats: scope === 'occurrence' && editorSeries ? true : draft.repeats,
    }));
  }

  function toggleWeekday(day: number) {
    updateDraft((draft) => {
      const weekdays = draft.recurrence.weekdays.includes(day)
        ? draft.recurrence.weekdays.filter((value) => value !== day)
        : [...draft.recurrence.weekdays, day].sort((first, second) => first - second);
      return { ...draft, recurrence: { ...draft.recurrence, weekdays } };
    });
  }

  function changeEndsMode(mode: 'never' | 'date' | 'count') {
    updateDraft((draft) => ({
      ...draft,
      recurrence: {
        ...draft.recurrence,
        endsOn: mode === 'date' ? draft.recurrence.endsOn ?? draft.date : null,
        occurrenceLimit: mode === 'count' ? draft.recurrence.occurrenceLimit ?? 10 : null,
      },
    }));
  }

  async function runCalendarChange(action: () => Promise<string | undefined> | string | undefined) {
    if (pending) return false;
    setPending(true);
    try {
      const result = await action();
      setError(result ?? '');
      return !result;
    } catch {
      setError('Não foi possível guardar a alteração. Tenta novamente.');
      return false;
    } finally {
      setPending(false);
    }
  }

  async function submitEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending) return;
    setError('');
    if (!validation.check()) return;
    const input = draftInput(editor.draft, editorSeries);
    const saved = await runCalendarChange(() => sharedCalendar && (editor.creating || sharedIds.has(editor.id))
      ? sharedCalendar.onSave(input, editor.id, editor.creating)
      : onUpdate((current) => saveEvent(current, actor.id, input, editor.creating ? undefined : editor.id),
        saveNotice(editor.draft, editor.creating, editorSeries)));
    if (saved) {
      setEditor(undefined);
      if (eventId === undefined) setPeriod(editor.draft.date < today ? 'past' : 'upcoming');
    }
  }

  async function confirmCancellation(id: string, scope: EventScope) {
    const saved = await runCalendarChange(() => sharedCalendar && sharedIds.has(id) ? sharedCalendar.onCancel(id, scope)
      : onUpdate((current) => cancelEvent(current, actor.id, id, scope), cancelNotice(scope)));
    if (saved) setConfirmId(undefined);
  }

  function saveResponse(id: string, response: EventResponse) {
    void runCalendarChange(() => sharedCalendar && sharedIds.has(id) ? sharedCalendar.onRespond(id, response)
      : onUpdate((current) => respondToEvent(current, actor.id, id, response), 'Resposta guardada.'));
  }

  return (
    <section className="activity-panel" aria-labelledby={eventDetail ? undefined : 'activity-agenda-heading'} aria-label={eventDetail ? 'Evento' : undefined}>
      {eventDetail ? <a className="activity-agenda-back" href={getGroupEventHref(group.id)}>
        <ArrowLeft size={17} aria-hidden="true" /> Voltar aos eventos
      </a> : <header className="activity-heading">
        <div className="activity-heading__title">
          <span className="activity-heading__icon"><CalendarDays size={20} aria-hidden="true" /></span>
          <h2 id="activity-agenda-heading">Agenda do grupo</h2>
        </div>
      </header>}
      {!eventDetail && client && <nav className="activity-agenda-nav" aria-label="Secções da agenda">
        <a href={getGroupEventHref(group.id)} aria-current={!showPolls ? 'page' : undefined}><CalendarDays size={17} aria-hidden="true" /> Eventos</a>
        <a href={getGroupAgendaPollsHref(group.id)} aria-current={showPolls ? 'page' : undefined}><Vote size={17} aria-hidden="true" /> Votações</a>
      </nav>}

      {showPolls ? <AgendaPollsPanel client={client} groupId={group.id} noticeId={noticeId} events={group.sharedCalendar?.events ?? []} /> : <>
        {!eventDetail && (
          <div className="activity-agenda-toolbar">
            <div className="activity-actions activity-agenda-period" role="group" aria-label="Filtrar eventos">
              <button className={`button ${period === 'upcoming' ? 'button--soft' : 'button--quiet'}`} type="button"
                aria-pressed={period === 'upcoming'} onClick={() => setPeriod('upcoming')}>Próximos</button>
              <button className={`button ${period === 'past' ? 'button--soft' : 'button--quiet'}`} type="button"
                aria-pressed={period === 'past'} onClick={() => setPeriod('past')}>Passados</button>
            </div>
            {canEdit && !editor && <button type="button" className="button button--primary"
              disabled={pending || sharedCalendar?.unavailable} onClick={() => startEditing()}>
              <Plus size={17} aria-hidden="true" /> Criar evento
            </button>}
          </div>
        )}

        {canEdit && editor && (() => {
          const draft = editor.draft;
          const recurrence = draft.recurrence;
          const anchorWeekday = getIsoWeekday(draft.date);
          const endsMode = recurrence.endsOn ? 'date' : recurrence.occurrenceLimit !== null ? 'count' : 'never';
          const recurrenceLocked = !!editorSeries && draft.scope === 'occurrence';
          const scopeChoices = editorEvent && editorEvent.date < today ? scopeOptions.slice(0, 1) : scopeOptions;
          const recurrenceError = validation.field('recurrence').error;
          const weekdaysError = validation.field('weekdays').error;
          const endsOnError = validation.field('endsOn').error;
          const occurrenceLimitError = validation.field('occurrenceLimit').error;
          return <form className="activity-card activity-event-form activity-rich-editor" ref={validation.formRef} onSubmit={submitEvent} noValidate>
            <h3>{editor.creating ? 'Novo evento' : 'Editar evento'}</h3>
            <EventEditorField label="Título do evento" {...validation.field('title')} value={draft.title} disabled={pending}
              maxLength={100} onChange={(value) => changeField('title', value)} required autoFocus />
            <div className="activity-event-form__columns">
              <EventEditorField label="Data" type="date" {...validation.field('date')} value={draft.date} disabled={pending}
                onChange={(value) => changeField('date', value)} required />
              <EventEditorField label="Hora" type="time" {...validation.field('time')} value={draft.time} disabled={pending}
                onChange={(value) => changeField('time', value)} />
            </div>
            {sharedCalendar && (editor.creating || sharedIds.has(editor.id)) && !draft.time &&
              <p className="activity-copy">Sem hora indicada, o lembrete usa as 09:00 em Lisboa como início do evento.</p>}
            <EventEditorField label="Local" {...validation.field('location')} value={draft.location} disabled={pending}
              maxLength={120} onChange={(value) => changeField('location', value)} />
            <fieldset className="rules-editor__fields" disabled={pending}>
              <RuleTextEditor label="Descrição do evento" {...validation.field('description')} value={draft.description}
                maxLength={eventDescriptionLimit} rows={3} showCharacterCount onChange={(value) => changeField('description', value)} />
            </fieldset>
            {editorSeries && (
              <fieldset className="activity-event-form__scope" disabled={pending}>
                <legend>Aplicar alterações a</legend>
                <div className="activity-event-form__scope-options">
                  {scopeChoices.map((option) => <label key={option.value}>
                    <input type="radio" name="event-scope" value={option.value} checked={draft.scope === option.value}
                      onChange={() => changeScope(option.value)} />
                    <span>{option.label}</span>
                  </label>)}
                </div>
                <p className="activity-copy">
                  {editorEvent && editorEvent.date < today
                    ? 'Esta ocorrência já passou; as alterações ficam limitadas a esta data.'
                    : draft.scope === 'occurrence'
                      ? 'As restantes datas da série não são alteradas.'
                      : draft.scope === 'following'
                        ? 'As datas desta série a partir desta ocorrência são atualizadas.'
                        : 'As datas futuras desta série são atualizadas.'}
                </p>
                {draft.scope !== 'occurrence' && draft.repeats && (
                  <p className="activity-event-form__warning" role="note">
                    Se alterares o padrão da repetição, as datas futuras são recriadas e perdem-se as respostas, publicações e votações dessas datas.
                  </p>
                )}
              </fieldset>
            )}
            <fieldset className="activity-event-form__recurrence" disabled={pending}>
              <legend>Repetição</legend>
              <label className="activity-event-form__check">
                <input type="checkbox" checked={draft.repeats} disabled={recurrenceLocked}
                  onChange={(change) => updateDraft((current) => ({ ...current, repeats: change.target.checked }))} />
                <span>Repetir evento</span>
              </label>
              {recurrenceLocked && <p className="activity-copy">
                Esta ocorrência faz parte de uma série. Para alterar a repetição, escolhe «Esta e as seguintes» ou «Toda a série».
              </p>}
              {!draft.repeats && editorSeries && draft.scope !== 'occurrence' && <p className="activity-copy">
                A série termina nesta ocorrência; as datas seguintes deixam de existir.
              </p>}
              {draft.repeats && !recurrenceLocked && <>
                <div className="activity-event-form__columns">
                  <label className="activity-event-form__field">
                    <span className="activity-event-form__label">Frequência</span>
                    <select value={recurrence.frequency}
                      onChange={(change) => changeRecurrence({ frequency: change.target.value as EventFrequency })}>
                      <option value="daily">Todos os dias</option>
                      <option value="weekly">Todas as semanas</option>
                      <option value="monthly">Todos os meses</option>
                      <option value="yearly">Todos os anos</option>
                    </select>
                  </label>
                  <label className="activity-event-form__field">
                    <span className="activity-event-form__label">Intervalo</span>
                    <span className="activity-event-form__interval">
                      <span>A cada</span>
                      <input type="number" min={1} max={52} inputMode="numeric" value={recurrence.interval}
                        aria-invalid={recurrenceError ? true : undefined}
                        onChange={(change) => changeRecurrence({ interval: Number(change.target.value) })} />
                      <span>{recurrenceUnits[recurrence.frequency][recurrence.interval === 1 ? 0 : 1]}</span>
                    </span>
                  </label>
                </div>
                {recurrence.frequency === 'weekly' && (
                  <div className="activity-weekdays">
                    <span className="activity-event-form__label">Dias da semana</span>
                    <div className="activity-weekdays__options" role="group" aria-label="Dias da semana">
                      {[1, 2, 3, 4, 5, 6, 7].map((day) => <button type="button" key={day} className="activity-weekdays__day"
                        aria-pressed={recurrence.weekdays.includes(day)} disabled={day === anchorWeekday}
                        title={day === anchorWeekday ? 'O dia de início faz sempre parte da repetição.' : getWeekdayLongLabel(day)}
                        onClick={() => toggleWeekday(day)}>{getWeekdayLabel(day)}</button>)}
                    </div>
                    {weekdaysError && <p className="activity-error" role="alert">{weekdaysError}</p>}
                  </div>
                )}
                <fieldset className="activity-event-form__ends">
                  <legend>Termina</legend>
                  <div className="activity-event-form__ends-options">
                    <label><input type="radio" name="event-ends" checked={endsMode === 'never'}
                      onChange={() => changeEndsMode('never')} /> Nunca</label>
                    <label><input type="radio" name="event-ends" checked={endsMode === 'date'}
                      onChange={() => changeEndsMode('date')} /> Numa data</label>
                    <label><input type="radio" name="event-ends" checked={endsMode === 'count'}
                      onChange={() => changeEndsMode('count')} /> Após um número de ocorrências</label>
                  </div>
                  {endsMode === 'date' && <label className="activity-event-form__field">
                    <span className="activity-event-form__label">Data final</span>
                    <input type="date" value={recurrence.endsOn ?? ''} aria-invalid={endsOnError ? true : undefined}
                      onChange={(change) => changeRecurrence({ endsOn: change.target.value || null })} />
                    {endsOnError && <p className="activity-error" role="alert">{endsOnError}</p>}
                  </label>}
                  {endsMode === 'count' && <label className="activity-event-form__field">
                    <span className="activity-event-form__label">Número de ocorrências</span>
                    <input type="number" min={1} max={400} inputMode="numeric" value={recurrence.occurrenceLimit ?? 1}
                      aria-invalid={occurrenceLimitError ? true : undefined}
                      onChange={(change) => changeRecurrence({ occurrenceLimit: Number(change.target.value) })} />
                    {occurrenceLimitError && <p className="activity-error" role="alert">{occurrenceLimitError}</p>}
                  </label>}
                </fieldset>
                {recurrenceError && <p className="activity-error" role="alert">{recurrenceError}</p>}
                <p className="activity-copy activity-event-form__summary">Repetição: {recurrenceSummary(draft)}</p>
              </>}
            </fieldset>
            <div className="activity-actions">
              <button type="submit" className="button button--primary" disabled={pending}>{editor.creating ? 'Publicar evento' : 'Guardar alterações'}</button>
              <button type="button" className="button button--quiet" disabled={pending} onClick={() => { setEditor(undefined); setError(''); }}>Fechar</button>
            </div>
          </form>;
        })()}

        {error && <p className="activity-error" role="alert">{error}</p>}
        {sharedCalendar?.unavailable && <p className="activity-error" role="alert">Não foi possível carregar a agenda partilhada.</p>}
        {visibleEvents.length === 0 && !editor && !sharedCalendar?.unavailable && (
          <p className="activity-card activity-empty" role={calendarLoading ? 'status' : undefined}>
            {calendarLoading ? 'A carregar eventos…' : eventDetail ? 'Este evento já não está disponível.'
              : period === 'upcoming' ? 'Ainda não há próximos eventos neste grupo.' : 'Ainda não há eventos passados ou cancelados neste grupo.'}
          </p>
        )}
        {visibleEvents.length > 0 && (
          <ul className="activity-list">
            {visibleEvents.map((event) => {
              const series = event.seriesId ? seriesById.get(event.seriesId) : undefined;
              return !eventDetail ? <EventListItem key={event.id} groupId={group.id}
                event={event} actorId={actor.id} upcoming={period === 'upcoming'} series={series} /> : (
                <li className="activity-card activity-event activity-event--detail" key={event.id}>
                  <EventDate date={event.date} />
                  <div className="activity-event__content">
                    <div className="activity-event__title">
                      <h2>{event.title}</h2>
                      {event.cancelled && <span className="activity-event__status">Cancelado</span>}
                      {series && <span className="activity-event__series" title={getEventSeriesLabel(series)}>{getEventSeriesBadge(series)}</span>}
                    </div>
                    <EventMetadata event={event} />
                  </div>
                  <div className="activity-event__body">
                    {event.description && <FormattedRuleText className="activity-copy activity-event-description" value={event.description} baseHeading={3} />}
                    {!event.cancelled && <EventAttendance group={group} actorId={actor.id} event={event}
                      shared={sharedIds.has(event.id)} pending={pending} onRespond={(response) => saveResponse(event.id, response)} />}
                    <div className="activity-event__controls">
                      <EventShare group={group} event={event} series={series} href={getGroupEventHref(group.id, event.id)} />
                      {canEdit && !event.cancelled && (
                        confirmId === event.id ? (
                          <div className="activity-card activity-event-form__cancellation">
                            <p className="activity-copy">
                              {series ? 'Escolhe que ocorrências desta série queres cancelar.' : 'Queres cancelar este evento?'}
                            </p>
                            {series && <fieldset className="activity-event-form__scope" disabled={pending}>
                              <legend>Cancelar</legend>
                              <div className="activity-event-form__scope-options">
                                {(event.date < today ? scopeOptions.slice(0, 1) : scopeOptions).map((option) => <label key={option.value}>
                                  <input type="radio" name="cancel-scope" value={option.value} checked={cancelScope === option.value}
                                    onChange={() => setCancelScope(option.value)} />
                                  <span>{option.label}</span>
                                </label>)}
                              </div>
                              {event.date < today && <p className="activity-copy">
                                Esta ocorrência já passou; só pode ser cancelada individualmente.
                              </p>}
                              {cancelScope !== 'occurrence' && <p className="activity-event-form__warning" role="note">
                                As ocorrências abrangidas ficam canceladas e as datas futuras da série deixam de ser geradas.
                              </p>}
                            </fieldset>}
                            <div className="activity-actions">
                              <button type="button" className="button activity-danger" disabled={pending}
                                onClick={() => void confirmCancellation(event.id, series ? cancelScope : 'occurrence')}>Confirmar cancelamento</button>
                              <button type="button" className="button button--quiet" disabled={pending}
                                onClick={() => setConfirmId(undefined)}>Voltar</button>
                            </div>
                          </div>
                        ) : (
                          <div className="activity-actions">
                            <button type="button" className="button button--quiet" disabled={pending} aria-label={`Editar evento ${event.title}`} onClick={() => startEditing(event)}>Editar</button>
                            <button type="button" className="button button--quiet" disabled={pending} aria-label={`Cancelar evento ${event.title}`}
                              onClick={() => { setConfirmId(event.id); setCancelScope('occurrence'); setEditor(undefined); setError(''); }}>Cancelar evento</button>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                  <div className="activity-event__extras">
                    <EventSeriesDates group={group} event={event} />
                    {!event.cancelled && <EventAttendees group={group} event={event} expanded />}
                    {client && sharedIds.has(event.id) && <AgendaPollsPanel client={client} groupId={group.id} event={event}
                      noticeId={noticeId} events={group.sharedCalendar?.events ?? []} />}
                    <EventDiscussion group={group} actor={actor} onUpdate={onUpdate} event={event} expanded
                      social={sharedIds.has(event.id) ? social : undefined} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </>}
    </section>
  );
}

export function GroupActivityPanel({ section, ...props }: GroupFeatureProps & AgendaProps & { section: 'agenda' | 'gossip' }) {
  const member = isGroupMember(props.group, props.actor.id);
  const social = useSharedSocial(member && (section === 'gossip' || props.eventId) ? props.client : undefined, props.group.id, section);
  if (!member) return null;
  const profileKey = `${props.group.id}:${props.actor.id}`;
  return section === 'agenda' ? <AgendaPanel key={`${profileKey}:${props.eventId ?? ''}`} {...props} social={social} />
    : <GossipPanel key={profileKey} {...props} social={social} status={social && <SharedSocialStatus social={social} />} />;
}

const notificationLabels: Record<GroupNotification['kind'], string> = {
  created: 'Novo evento', updated: 'Evento alterado', cancelled: 'Evento cancelado', reminder: 'Lembrete de evento',
};

function readNoticeIds(key: string): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(saved) ? saved.filter((value): value is string => typeof value === 'string') : []);
  } catch {
    return new Set();
  }
}

function ProfileNotifications({ groups, actor, client }: { groups: Group[]; actor: Person; client?: AccountClient }) {
  const storageKey = `tertulia:notifications:read:${actor.id}`;
  const [read, setRead] = useState(() => readNoticeIds(storageKey));
  const menu = useRef<HTMLDetailsElement>(null);
  const { notices, refresh } = useOfficialNotifications(client);
  const membershipKey = groups.map(({ id }) => id).sort().join(' ');
  const official = client ? notices : getDemoOfficialNotifications(groups, actor.id);
  const attention = (notice: { id: string; kind: string; ownAdmissionResult?: boolean }) => {
    if (read.has(notice.id)) return 0;
    return isAdmissionActionNotice(notice.kind) ? 2 : Number(notice.ownAdmissionResult === true);
  };
  const notifications = [
    ...getNotifications(groups, actor.id).map((notice) => ({
      ...notice, label: notificationLabels[notice.kind], title: notice.eventTitle, href: getGroupEventHref(notice.groupId, notice.eventId),
    })),
    ...official.map(getOfficialNotificationLink),
  ].sort((first, second) => attention(second) - attention(first) || Date.parse(second.publishedAt) - Date.parse(first.publishedAt));
  const count = notifications.filter((notification) => !read.has(notification.id)).length;

  useEffect(() => { void refresh(); }, [membershipKey, refresh]);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  function markRead(ids: string[]) {
    const next = new Set([...read, ...ids]);
    setRead(next);
    try { localStorage.setItem(storageKey, JSON.stringify([...next])); } catch {
      // The in-memory read state remains available for this visit.
    }
  }

  return (
    <details ref={menu} className="activity-notices" onToggle={(event) => {
      if (event.currentTarget.open) void refresh();
    }} onKeyDown={(event) => {
      if (event.key === 'Escape' && menu.current?.open) {
        menu.current.open = false;
        menu.current.querySelector('summary')?.focus();
      }
    }}>
      <summary aria-label={count ? `Notificações (${count} por ler)` : 'Notificações'} title="Notificações" className="icon-button activity-notices__toggle">
        <Bell size={20} aria-hidden="true" />
        {count > 0 && <span className="activity-notices__count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
      </summary>
      <div className="activity-notices__panel">
        <header><h2>Notificações</h2>{count > 0 && <button type="button" onClick={() => markRead(notifications.map((notification) => notification.id))}>Marcar como lidas</button>}</header>
        {notifications.length === 0 ? <p>Ainda não tens notificações.</p> : (
          <ul aria-label="Notificações dos grupos">
            {notifications.map((notification) => (
              <li key={notification.id}>
                <a className={read.has(notification.id) ? undefined : 'activity-notices__unread'} href={notification.href}
                  onClick={() => {
                    markRead([notification.id]);
                    if (menu.current) menu.current.open = false;
                    if (notification.href === window.location.hash) {
                      if (notification.kind === 'communication') {
                        window.dispatchEvent(new Event(reopenCommunicationEvent));
                        return;
                      }
                      const prefix = notification.kind.startsWith('admission-') ? 'admission-'
                        : notification.kind.startsWith('nickname-') ? 'government-'
                        : notification.kind.startsWith('zanza-award-') ? 'award-round-'
                        : notification.kind === 'decree' || notification.kind === 'proposal' ? 'official-content-' : undefined;
                      if (!prefix) return;
                      const id = new URLSearchParams(notification.href.split('?')[1]).get('notice');
                      const target = document.getElementById(`${prefix}${id}`);
                      for (let details = target?.closest('details'); details; details = details.parentElement?.closest('details')) {
                        details.open = true;
                      }
                      target?.focus({ preventScroll: true });
                      target?.scrollIntoView({ block: 'nearest' });
                    }
                  }}>
                  <strong>{notification.label}</strong>
                  <span>{notification.title} · {notification.groupName}</span>
                  <time dateTime={notification.publishedAt}>{activityTime.format(new Date(notification.publishedAt))}</time>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

export function AccountNotifications(props: { groups: Group[]; actor: Person; client?: AccountClient }) {
  return <ProfileNotifications key={props.actor.id} {...props} />;
}
