import { describe, expect, it } from 'vitest';
import { missingRecurringCharges, nextOccurrence, occurrences } from './recurring';
import { parseIcal } from './ical';
import type { RecurringCharge } from './types';

const t: RecurringCharge = {
  id: 't1',
  propertyId: 'p1',
  category: 'Internet',
  description: 'Fibre',
  amount: 30,
  frequency: 'monthly',
  startDate: '2026-01-31',
  endDate: null,
  dueAfterDays: 5,
  active: true,
  skippedDates: ['2026-02-28'],
  source: 'manual',
};

describe('recurring charges', () => {
  it('keeps the anchor day across short months', () => {
    expect(occurrences(t, '2026-04-30')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  });
  it('generates missing charges, skipping deleted dates and existing ones', () => {
    const first = missingRecurringCharges([t], [], '2026-03-31');
    expect(first.map((c) => c.date)).toEqual(['2026-01-31', '2026-03-31']);
    expect(first[0].dueDate).toBe('2026-02-05');
    expect(missingRecurringCharges([t], first, '2026-03-31')).toEqual([]);
    expect(missingRecurringCharges([{ ...t, active: false }], [], '2026-03-31')).toEqual([]);
  });
  it('finds the next occurrence', () => {
    expect(nextOccurrence({ ...t, frequency: 'quarterly' }, '2026-02-01')).toBe('2026-04-30');
    expect(nextOccurrence({ ...t, endDate: '2026-02-01' }, '2026-03-01')).toBeNull();
  });
});

describe('parseIcal', () => {
  it('parses all-day and date-time events with folded lines', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20261205',
      'DTEND;VALUE=DATE:20261208',
      'UID:abc@example',
      'SUMMARY:Reserved\\, guest',
      ' continued',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART:20261210T140000Z',
      'SUMMARY:No end',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const ev = parseIcal(ics);
    expect(ev).toHaveLength(2);
    expect(ev[0]).toEqual({ uid: 'abc@example', summary: 'Reserved, guestcontinued', start: '2026-12-05', end: '2026-12-08' });
    expect(ev[1].end).toBe('2026-12-11');
  });
});
