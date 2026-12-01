import { addDays } from './dates';
import type { ISODate } from './types';

export interface IcalEvent {
  uid: string;
  summary: string;
  start: ISODate;
  end: ISODate;
}

function toDate(value: string): ISODate | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(value.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function unescape(v: string): string {
  return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}

/**
 * Minimal RFC 5545 parser for the subset calendar exports use: VEVENT with UID, SUMMARY,
 * DTSTART and DTEND (date or date-time; only the calendar date is kept).
 */
export function parseIcal(text: string): IcalEvent[] {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const events: IcalEvent[] = [];
  let cur: Partial<IcalEvent> | null = null;
  let n = 0;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      cur = {};
      continue;
    }
    if (line === 'END:VEVENT') {
      if (cur?.start) {
        const end = cur.end && cur.end > cur.start ? cur.end : addDays(cur.start, 1);
        events.push({ uid: cur.uid || `event-${++n}-${cur.start}`, summary: cur.summary ?? '', start: cur.start, end });
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const name = line.slice(0, idx).split(';')[0].toUpperCase();
    const value = line.slice(idx + 1);
    if (name === 'UID') cur.uid = value.trim();
    else if (name === 'SUMMARY') cur.summary = unescape(value);
    else if (name === 'DTSTART') cur.start = toDate(value) ?? undefined;
    else if (name === 'DTEND') cur.end = toDate(value) ?? undefined;
  }
  return events;
}
