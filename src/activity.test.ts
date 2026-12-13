import { describe, expect, it } from 'vitest';
import {
  addDays, getAgendaEvents, getEventAgendaPeriod, getEventInputErrors, getEventSeriesDates, getEventSeriesLabel,
  getIsoWeekday, isGroupActivity, normalizeEventRecurrence,
} from './activity';
import type { EventRecurrence, GroupEvent } from './activity';

function recurrence(overrides: Partial<EventRecurrence> = {}): EventRecurrence {
  return { frequency: 'weekly', interval: 1, weekdays: [], endsOn: null, occurrenceLimit: null, ...overrides };
}

function event(overrides: Partial<GroupEvent> = {}): GroupEvent {
  return {
    id: 'event-1',
    title: 'Assembleia',
    date: '2026-12-20',
    time: '',
    location: '',
    description: '',
    cancelled: false,
    ...overrides,
  };
}

describe('date helpers', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('uses ISO weekdays', () => {
    expect(getIsoWeekday('2026-12-13')).toBe(7);
    expect(getIsoWeekday('2026-12-14')).toBe(1);
  });
});

describe('normalizeEventRecurrence', () => {
  it('clamps the interval and includes the anchor weekday', () => {
    expect(normalizeEventRecurrence(recurrence({ interval: 0, weekdays: [3] }), '2026-12-14')).toEqual({
      frequency: 'weekly', interval: 1, weekdays: [1, 3], endsOn: null, occurrenceLimit: null,
    });
    expect(normalizeEventRecurrence(recurrence({ interval: 99 }), '2026-12-14').interval).toBe(52);
  });

  it('removes weekdays outside the ISO range and duplicates', () => {
    expect(normalizeEventRecurrence(recurrence({ weekdays: [1, 1, 9] }), '2026-12-14').weekdays).toEqual([1]);
  });

  it('clears weekdays for non-weekly frequencies', () => {
    expect(normalizeEventRecurrence(recurrence({ frequency: 'daily', weekdays: [1, 2] }), '2026-12-14').weekdays).toEqual([]);
  });
});

describe('getEventSeriesDates', () => {
  it('materializes selected weekdays within the end date', () => {
    expect(getEventSeriesDates('2026-12-07', recurrence({ weekdays: [1, 3], endsOn: '2026-12-20' }))).toEqual([
      '2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16',
    ]);
  });

  it('honours interval and occurrence limits', () => {
    expect(getEventSeriesDates('2026-12-07', recurrence({ frequency: 'daily', interval: 2, endsOn: null, occurrenceLimit: 3 })))
      .toEqual(['2026-12-07', '2026-12-09', '2026-12-11']);
  });

  it('skips months without the anchor day', () => {
    expect(getEventSeriesDates('2026-01-31', recurrence({ frequency: 'monthly', endsOn: '2026-04-30' })))
      .toEqual(['2026-01-31', '2026-03-31']);
  });

  it('does not generate dates when the series already ended', () => {
    expect(getEventSeriesDates('2026-12-07', recurrence({ endsOn: '2026-12-01' }))).toEqual([]);
  });
});

describe('getEventSeriesLabel', () => {
  it('describes an open weekly series', () => {
    expect(getEventSeriesLabel({
      frequency: 'weekly', interval: 1, weekdays: [1, 3], anchorDate: '2026-12-07', endsOn: null, occurrenceLimit: null,
    })).toBe('Todas as semanas, à segunda-feira e à quarta-feira, sem data de fim');
  });

  it('describes a limited monthly series', () => {
    expect(getEventSeriesLabel({
      frequency: 'monthly', interval: 1, weekdays: [], anchorDate: '2026-01-31', endsOn: null, occurrenceLimit: 4,
    })).toBe('Todos os meses, no dia 31, durante 4 ocorrências');
  });
});

describe('getEventInputErrors', () => {
  it('accepts a valid event', () => {
    expect(Object.values(getEventInputErrors({
      title: 'Jantar', date: '2999-01-01', time: '20:30', location: 'Sede', description: '',
    })).filter(Boolean)).toEqual([]);
  });

  it('flags invalid fields', () => {
    const errors = getEventInputErrors({
      title: '', date: '2999-02-30', time: '25:00', location: 'x'.repeat(121), description: 'x'.repeat(501),
    });

    expect(errors.title).toBe('Escreve o título do evento.');
    expect(errors.date).toBe('Escolhe uma data válida.');
    expect(errors.time).toBe('Escolhe uma hora válida.');
    expect(errors.location).toBe('Encurta o local para 120 caracteres.');
    expect(errors.description).toBe('Encurta a descrição para 500 caracteres.');
  });

  it('requires one recurring end condition and a weekday', () => {
    const errors = getEventInputErrors({
      title: 'Jantar', date: '2999-01-01', time: '', location: '', description: '',
      recurrence: recurrence({ weekdays: [], endsOn: '2999-02-01', occurrenceLimit: 4 }),
    });

    expect(errors.recurrence).toBe('Revê as opções da repetição.');
    expect(errors.weekdays).toBe('Escolhe pelo menos um dia da semana.');
  });

  it('rejects an end date before the first occurrence', () => {
    const errors = getEventInputErrors({
      title: 'Jantar', date: '2999-01-10', time: '', location: '', description: '',
      recurrence: recurrence({ weekdays: [1], endsOn: '2999-01-01' }),
    });

    expect(errors.endsOn).toBe('Escolhe uma data final depois do início.');
  });

  it('limits the number of occurrences', () => {
    const errors = getEventInputErrors({
      title: 'Jantar', date: '2999-01-01', time: '', location: '', description: '',
      recurrence: recurrence({ weekdays: [1], endsOn: null, occurrenceLimit: 401 }),
    });

    expect(errors.occurrenceLimit).toBe('Indica entre 1 e 400 ocorrências.');
  });
});

describe('agenda filtering', () => {
  it('classifies cancelled and past events as past', () => {
    expect(getEventAgendaPeriod(event({ date: '2026-12-13' }), '2026-12-13')).toBe('upcoming');
    expect(getEventAgendaPeriod(event({ date: '2026-12-12' }), '2026-12-13')).toBe('past');
    expect(getEventAgendaPeriod(event({ cancelled: true }), '2026-01-01')).toBe('past');
  });

  it('shows one occurrence per series and standalone events', () => {
    const events = [
      event({ id: 'standalone', date: '2026-12-20' }),
      event({ id: 'series-1', date: '2026-12-21', seriesId: 'serie' }),
      event({ id: 'series-2', date: '2026-12-28', seriesId: 'serie' }),
    ];

    expect(getAgendaEvents(events, 'upcoming', '2026-12-13').map((entry) => entry.id)).toEqual(['standalone', 'series-1']);
    expect(getAgendaEvents(events, 'past', '2026-12-13')).toEqual([]);
  });
});

describe('isGroupActivity', () => {
  it('accepts valid activity payloads', () => {
    expect(isGroupActivity({})).toBe(true);
    expect(isGroupActivity({
      events: [event()],
      series: [{
        id: 'serie', frequency: 'weekly', interval: 1, weekdays: [1], anchorDate: '2026-12-07',
        endsOn: null, occurrenceLimit: null,
      }],
      eventPosts: { 'event-1': [] },
      gossipQuota: [{ memberId: 'member-1', date: '2026-12-13' }],
    })).toBe(true);
  });

  it('rejects malformed activity payloads', () => {
    expect(isGroupActivity(null)).toBe(false);
    expect(isGroupActivity({ events: 'nope' })).toBe(false);
    expect(isGroupActivity({ events: [event({ date: '2026-02-30' })] })).toBe(false);
    expect(isGroupActivity({ events: [event({ time: '25:00' })] })).toBe(false);
    expect(isGroupActivity({ series: [{ id: 'serie', frequency: 'weekly' }] })).toBe(false);
  });
});
