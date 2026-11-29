import { describe, expect, it } from 'vitest';
import {
  detectDateFormat,
  formatNairobi,
  nairobiDay,
  parseDateTime,
  parseDay,
} from '../src/domain/dates';

describe('parseDateTime', () => {
  it('reads Nairobi local time and stores UTC', () => {
    const r = parseDateTime('2026-11-03 14:22:10', 'iso', 'nairobi');
    expect(r).toEqual({ ok: true, ms: Date.UTC(2026, 10, 3, 11, 22, 10) });
  });
  it('reads day-first and month-first slash dates differently', () => {
    const a = parseDateTime('03/11/2026 09:05', 'dmy', 'nairobi');
    const b = parseDateTime('03/11/2026 09:05', 'mdy', 'nairobi');
    expect(a).toEqual({ ok: true, ms: Date.UTC(2026, 10, 3, 6, 5) });
    expect(b).toEqual({ ok: true, ms: Date.UTC(2026, 2, 11, 6, 5) });
  });
  it('reads 12-hour times and month names', () => {
    expect(parseDateTime('3 Nov 2026 2:05 PM', 'dmon', 'utc')).toEqual({
      ok: true,
      ms: Date.UTC(2026, 10, 3, 14, 5),
    });
    expect(parseDateTime('03-NOV-2026 12:00 AM', 'dmon', 'utc')).toEqual({
      ok: true,
      ms: Date.UTC(2026, 10, 3, 0, 0),
    });
  });
  it('refuses impossible dates instead of rolling them over', () => {
    expect(parseDateTime('31/02/2026', 'dmy', 'utc')).toEqual({ ok: false, reason: 'range' });
    expect(parseDateTime('2026-13-01', 'iso', 'utc')).toEqual({ ok: false, reason: 'range' });
    expect(parseDateTime('2026-11-03 25:00', 'iso', 'utc')).toEqual({ ok: false, reason: 'range' });
    expect(parseDateTime('2026-11-03 13:00 PM', 'iso', 'utc')).toEqual({
      ok: false,
      reason: 'range',
    });
  });
  it('reports wrong layout and empty input', () => {
    expect(parseDateTime('hello', 'iso', 'utc')).toEqual({ ok: false, reason: 'format' });
    expect(parseDateTime('03/11/2026', 'iso', 'utc')).toEqual({ ok: false, reason: 'format' });
    expect(parseDateTime('', 'iso', 'utc')).toEqual({ ok: false, reason: 'empty' });
  });
});

describe('detectDateFormat', () => {
  it('finds ISO', () => expect(detectDateFormat(['2026-11-03 10:00:00']).format).toBe('iso'));
  it('finds day first when a day is above 12', () => {
    expect(detectDateFormat(['03/11/2026', '25/11/2026'])).toEqual({
      format: 'dmy',
      ambiguous: false,
      conflict: false,
    });
  });
  it('finds month first when the second part is above 12', () => {
    expect(detectDateFormat(['11/25/2026', '11/03/2026']).format).toBe('mdy');
  });
  it('flags an ambiguous file and assumes day first', () => {
    expect(detectDateFormat(['03/11/2026', '04/11/2026'])).toEqual({
      format: 'dmy',
      ambiguous: true,
      conflict: false,
    });
  });
  it('flags a file that mixes layouts', () => {
    expect(detectDateFormat(['25/11/2026', '11/25/2026']).conflict).toBe(true);
  });
  it('finds month names', () =>
    expect(detectDateFormat(['03-Nov-2026 10:00']).format).toBe('dmon'));
});

describe('Nairobi display', () => {
  it('puts the day boundary at Nairobi midnight', () => {
    expect(nairobiDay(Date.UTC(2026, 10, 3, 20, 59, 59))).toBe('2026-11-03');
    expect(nairobiDay(Date.UTC(2026, 10, 3, 21, 0, 0))).toBe('2026-11-04');
  });
  it('formats in Nairobi time', () => {
    expect(formatNairobi(Date.UTC(2026, 10, 3, 11, 22))).toMatch(/03 Nov 2026.*14:22/);
  });
});

describe('parseDay', () => {
  it('reads due dates in the common layouts', () => {
    expect(parseDay('2026-11-30')).toBe('2026-11-30');
    expect(parseDay('30/11/2026')).toBe('2026-11-30');
    expect(parseDay('30-Nov-2026')).toBe('2026-11-30');
    expect(parseDay('31/11/2026')).toBeNull();
    expect(parseDay('soon')).toBeNull();
  });
});
