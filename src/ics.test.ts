import { describe, expect, it } from 'vitest';
import { TextEncoder } from 'node:util';
import { buildCalendar, getCalendarFileName, getGoogleCalendarUrl, lisbonWallTimeToUtc } from './ics';
import type { CalendarExportEvent } from './ics';

function event(overrides: Partial<CalendarExportEvent> = {}): CalendarExportEvent {
  return {
    id: 'event-1',
    title: 'Assembleia geral',
    date: '2026-12-20',
    time: '',
    location: 'Sede',
    description: '',
    cancelled: false,
    ...overrides,
  };
}

describe('lisbonWallTimeToUtc', () => {
  it('keeps winter wall time in UTC', () => {
    expect(lisbonWallTimeToUtc('2026-01-15', '20:30').toISOString()).toBe('2026-01-15T20:30:00.000Z');
  });

  it('subtracts the summer offset', () => {
    expect(lisbonWallTimeToUtc('2026-07-15', '20:30').toISOString()).toBe('2026-07-15T19:30:00.000Z');
  });
});

describe('buildCalendar', () => {
  it('exports an all-day event with an exclusive end date', () => {
    const calendar = buildCalendar([event()]);

    expect(calendar.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(calendar).toContain('UID:event-1@tertulia.zanza');
    expect(calendar).toContain('DTSTART;VALUE=DATE:20261220');
    expect(calendar).toContain('DTEND;VALUE=DATE:20261221');
    expect(calendar).toContain('SUMMARY:Assembleia geral');
    expect(calendar).toContain('STATUS:CONFIRMED');
    expect(calendar.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('converts timed events from Lisbon to UTC', () => {
    const calendar = buildCalendar([event({ date: '2026-07-15', time: '20:30' })]);

    expect(calendar).toContain('DTSTART:20260715T193000Z');
    expect(calendar).toContain('DTEND:20260715T203000Z');
  });

  it('omits cancelled occurrences', () => {
    const calendar = buildCalendar([event({ cancelled: true })]);

    expect(calendar).not.toContain('BEGIN:VEVENT');
    expect(calendar).not.toContain('UID:event-1@tertulia.zanza');
  });

  it('escapes text values', () => {
    const calendar = buildCalendar([event({
      title: 'Debate, jantar; vinho',
      description: 'Linha 1\nLinha 2\\fim',
    })]);

    expect(calendar).toContain('SUMMARY:Debate\\, jantar\\; vinho');
    expect(calendar).toContain('DESCRIPTION:Linha 1\\nLinha 2\\\\fim');
  });

  it('folds long lines at 75 UTF-8 octets', () => {
    const calendar = buildCalendar([event({ title: 'Reunião '.repeat(20).trim() })]);
    const encoder = new TextEncoder();
    const lines = calendar.split('\r\n');
    const folded = lines.filter((line) => line.startsWith(' '));

    expect(lines.length).toBeGreaterThan(10);
    expect(folded.length).toBeGreaterThan(0);
    for (const line of lines.slice(0, -1)) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });

  it('includes an optional calendar name', () => {
    const calendar = buildCalendar([event()], { calendarName: 'Clube, Zanza' });

    expect(calendar).toContain('X-WR-CALNAME:Clube\\, Zanza');
  });
});

describe('getCalendarFileName', () => {
  it('slugifies the title and removes accents', () => {
    expect(getCalendarFileName('Assembleia Geral, Ação')).toBe('tertulia-assembleia-geral-acao.ics');
  });

  it('marks series exports', () => {
    expect(getCalendarFileName('Jantar', true)).toBe('tertulia-jantar-serie.ics');
  });

  it('falls back to a generic name', () => {
    expect(getCalendarFileName('!!!')).toBe('tertulia-evento.ics');
  });
});

describe('getGoogleCalendarUrl', () => {
  it('encodes an all-day event', () => {
    const url = new URL(getGoogleCalendarUrl(event({ url: 'https://tertulia.zanza/#/groups/1' }), 'Clube'));

    expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('text')).toBe('Assembleia geral');
    expect(url.searchParams.get('dates')).toBe('20261220/20261221');
    expect(url.searchParams.get('location')).toBe('Sede');
    expect(url.searchParams.get('details')).toContain('Evento de «Clube» na Tertúlia Zanza.');
    expect(url.searchParams.get('details')).toContain('https://tertulia.zanza/#/groups/1');
  });

  it('uses UTC instants for timed events', () => {
    const url = new URL(getGoogleCalendarUrl(event({ date: '2026-01-15', time: '20:30' })));

    expect(url.searchParams.get('dates')).toBe('20260115T203000Z/20260115T213000Z');
  });
});
