import { addDays } from './activity';
import type { GroupEvent } from './activity';

const lineBreak = '\r\n';
const hourInMs = 60 * 60 * 1000;
const encoder = new TextEncoder();

const lisbonParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Lisbon',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

type LisbonWallTime = { year: number; month: number; day: number; hour: number; minute: number };

function getLisbonWallTime(date: Date): LisbonWallTime {
  const parts = lisbonParts.formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: value('year'), month: value('month'), day: value('day'), hour: value('hour'), minute: value('minute') };
}

function getLisbonOffset(date: Date): number {
  const wall = getLisbonWallTime(date);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  return asUtc - Math.floor(date.getTime() / 60000) * 60000;
}

export function lisbonWallTimeToUtc(date: string, time: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let instant = wall;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const next = wall - getLisbonOffset(new Date(instant));
    if (next === instant) break;
    instant = next;
  }
  return new Date(instant);
}

function formatUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function compactDate(date: string): string {
  return date.replace(/-/g, '');
}

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}

/** Folds an iCalendar content line at 75 UTF-8 octets, as required by RFC 5545. */
function foldLine(line: string): string {
  const chunks: string[] = [];
  let chunk = '';
  let bytes = 0;
  for (const character of line) {
    const characterBytes = encoder.encode(character).length;
    const limit = chunks.length === 0 ? 75 : 74;
    if (chunk && bytes + characterBytes > limit) {
      chunks.push(chunk);
      chunk = '';
      bytes = 0;
    }
    chunk += character;
    bytes += characterBytes;
  }
  chunks.push(chunk);
  return chunks.join(`${lineBreak} `);
}

export type CalendarExportEvent = Pick<GroupEvent, 'id' | 'title' | 'date' | 'time' | 'location' | 'description' | 'cancelled'> & {
  url?: string;
};

export type CalendarExportOptions = {
  calendarName?: string;
};

function eventLines(event: CalendarExportEvent, dtstamp: string): string[] {
  const lines = [
    'BEGIN:VEVENT',
    `UID:${escapeText(event.id)}@tertulia.zanza`,
    `DTSTAMP:${dtstamp}`,
  ];
  if (event.time) {
    const start = lisbonWallTimeToUtc(event.date, event.time);
    lines.push(`DTSTART:${formatUtc(start)}`, `DTEND:${formatUtc(new Date(start.getTime() + hourInMs))}`);
  } else {
    lines.push(`DTSTART;VALUE=DATE:${compactDate(event.date)}`, `DTEND;VALUE=DATE:${compactDate(addDays(event.date, 1))}`);
  }
  lines.push(`SUMMARY:${escapeText(event.title)}`);
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  if (event.url) lines.push(`URL:${event.url}`);
  lines.push('STATUS:CONFIRMED', 'TRANSP:OPAQUE', 'END:VEVENT');
  return lines;
}

export function buildCalendar(events: CalendarExportEvent[], options: CalendarExportOptions = {}): string {
  const dtstamp = formatUtc(new Date());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Tertulia Zanza//Agenda//PT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  if (options.calendarName) lines.push(`X-WR-CALNAME:${escapeText(options.calendarName)}`);
  for (const event of events) {
    if (!event.cancelled) lines.push(...eventLines(event, dtstamp));
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join(lineBreak)}${lineBreak}`;
}

function slugify(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'evento';
}

export function getCalendarFileName(title: string, series = false): string {
  return `tertulia-${slugify(title)}${series ? '-serie' : ''}.ics`;
}

export function downloadCalendar(events: CalendarExportEvent[], filename: string, options?: CalendarExportOptions): void {
  const contents = buildCalendar(events, options);
  const blob = new Blob([contents], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function getGoogleCalendarUrl(event: CalendarExportEvent, calendarName?: string): string {
  const dates = event.time
    ? (() => {
      const start = lisbonWallTimeToUtc(event.date, event.time);
      return `${formatUtc(start)}/${formatUtc(new Date(start.getTime() + hourInMs))}`;
    })()
    : `${compactDate(event.date)}/${compactDate(addDays(event.date, 1))}`;
  const details = [
    event.description,
    calendarName ? `Evento de «${calendarName}» na Tertúlia Zanza.` : 'Evento da Tertúlia Zanza.',
    event.url,
  ].filter(Boolean).join('\n\n');
  const params = new URLSearchParams({ action: 'TEMPLATE', text: event.title, dates, details });
  if (event.location) params.set('location', event.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
