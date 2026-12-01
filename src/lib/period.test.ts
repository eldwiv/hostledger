import { describe, expect, it } from 'vitest';
import { buckets, previousRange, resolvePeriod } from './period';
import { addMonths } from './dates';

describe('periods', () => {
  it('resolves ranges that include today', () => {
    expect(resolvePeriod('last30', '2026-12-01')).toEqual({ start: '2026-11-02', end: '2026-12-02' });
    expect(resolvePeriod('last12m', '2026-12-01')).toEqual({ start: '2025-12-02', end: '2026-12-02' });
    expect(resolvePeriod('lastYear', '2026-12-01')).toEqual({ start: '2025-01-01', end: '2026-01-01' });
  });
  it('computes previous ranges', () => {
    expect(previousRange({ start: '2026-11-02', end: '2026-12-02' })).toEqual({ start: '2026-10-03', end: '2026-11-02' });
    expect(previousRange({ start: '2025-01-01', end: '2026-01-01' })).toEqual({ start: '2024-01-01', end: '2025-01-01' });
  });
  it('buckets by year', () => {
    expect(buckets({ start: '2025-06-01', end: '2026-02-01' }, 'year')).toEqual([
      { start: '2025-06-01', end: '2026-01-01' },
      { start: '2026-01-01', end: '2026-02-01' },
    ]);
  });
  it('clamps month ends', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });
});
