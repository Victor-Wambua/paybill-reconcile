/** Statement times are read as Nairobi local time (UTC+3, no daylight saving) unless told otherwise. */

export type DateFormat = 'auto' | 'iso' | 'dmy' | 'mdy' | 'dmon';
export type Zone = 'nairobi' | 'utc';

const NAIROBI_OFFSET_MS = 3 * 3_600_000;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export type DateResult =
  { ok: true; ms: number } | { ok: false; reason: 'empty' | 'format' | 'range' };

interface Parts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

const TIME = String.raw`(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([AaPp][Mm])?)?`;
const RE_ISO = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})${TIME}$`);
const RE_SLASH = new RegExp(String.raw`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})${TIME}$`);
const RE_DMON = new RegExp(
  String.raw`^(\d{1,2})[\s-]+([A-Za-z]{3})[A-Za-z]*[\s-,]+(\d{4})${TIME}$`,
);

function validate(p: Parts): boolean {
  if (p.mo < 1 || p.mo > 12 || p.d < 1 || p.h > 23 || p.mi > 59 || p.s > 59) return false;
  const dim = new Date(Date.UTC(p.y, p.mo, 0)).getUTCDate();
  return p.d <= dim && p.y >= 1990 && p.y <= 2100;
}

function timeParts(h?: string, mi?: string, s?: string, ap?: string): [number, number, number] {
  let hh = h === undefined ? 0 : Number(h);
  if (ap) {
    const pm = ap.toLowerCase() === 'pm';
    if (hh < 1 || hh > 12) hh = 99;
    else hh = (hh % 12) + (pm ? 12 : 0);
  }
  return [hh, mi === undefined ? 0 : Number(mi), s === undefined ? 0 : Number(s)];
}

function toMs(p: Parts, zone: Zone): number {
  const utc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return zone === 'nairobi' ? utc - NAIROBI_OFFSET_MS : utc;
}

export function parseDateTime(
  raw: string,
  format: Exclude<DateFormat, 'auto'>,
  zone: Zone,
): DateResult {
  const s = raw.normalize('NFKC').trim();
  if (s === '') return { ok: false, reason: 'empty' };
  let parts: Parts | null = null;
  if (format === 'iso') {
    const m = RE_ISO.exec(s);
    if (m) {
      const [h, mi, sec] = timeParts(m[4], m[5], m[6], m[7]);
      parts = { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]), h, mi, s: sec };
    }
  } else if (format === 'dmy' || format === 'mdy') {
    const m = RE_SLASH.exec(s);
    if (m) {
      const [h, mi, sec] = timeParts(m[4], m[5], m[6], m[7]);
      const year = m[3] ?? '0';
      const y = year.length === 2 ? 2000 + Number(year) : Number(year);
      const a = Number(m[1]);
      const b = Number(m[2]);
      parts =
        format === 'dmy' ? { y, mo: b, d: a, h, mi, s: sec } : { y, mo: a, d: b, h, mi, s: sec };
    }
  } else {
    const m = RE_DMON.exec(s);
    const mon = m ? MONTHS.indexOf((m[2] ?? '').toUpperCase()) : -1;
    if (m && mon >= 0) {
      const [h, mi, sec] = timeParts(m[4], m[5], m[6], m[7]);
      parts = { y: Number(m[3]), mo: mon + 1, d: Number(m[1]), h, mi, s: sec };
    }
  }
  if (!parts) return { ok: false, reason: 'format' };
  if (!validate(parts)) return { ok: false, reason: 'range' };
  return { ok: true, ms: toMs(parts, zone) };
}

export interface DateDetection {
  format: Exclude<DateFormat, 'auto'>;
  /** True when day-first and month-first both fit every sample, so the choice is an assumption. */
  ambiguous: boolean;
  /** True when some samples only fit day-first and others only month-first. */
  conflict: boolean;
}

/** Looks at sample values and says which layout they use. Slash dates default to day first, as in Kenya. */
export function detectDateFormat(samples: readonly string[]): DateDetection {
  let iso = 0;
  let dmon = 0;
  let dayFirst = 0;
  let monthFirst = 0;
  let slash = 0;
  for (const raw of samples) {
    const s = raw.trim();
    if (RE_ISO.test(s)) iso++;
    else if (RE_DMON.test(s)) dmon++;
    else {
      const m = RE_SLASH.exec(s);
      if (!m) continue;
      slash++;
      const a = Number(m[1]);
      const b = Number(m[2]);
      if (a > 12) dayFirst++;
      if (b > 12) monthFirst++;
    }
  }
  if (iso >= slash && iso >= dmon && iso > 0)
    return { format: 'iso', ambiguous: false, conflict: false };
  if (dmon > slash) return { format: 'dmon', ambiguous: false, conflict: false };
  if (dayFirst > 0 && monthFirst > 0) return { format: 'dmy', ambiguous: false, conflict: true };
  if (monthFirst > 0) return { format: 'mdy', ambiguous: false, conflict: false };
  if (dayFirst > 0) return { format: 'dmy', ambiguous: false, conflict: false };
  return { format: 'dmy', ambiguous: slash > 0, conflict: false };
}

/** Nairobi calendar day of an instant, as YYYY-MM-DD. */
export function nairobiDay(ms: number): string {
  return new Date(ms + NAIROBI_OFFSET_MS).toISOString().slice(0, 10);
}

const dateTimeFmt = new Intl.DateTimeFormat('en-KE', {
  timeZone: 'Africa/Nairobi',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const dayFmt = new Intl.DateTimeFormat('en-KE', {
  timeZone: 'Africa/Nairobi',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

/** "03 Nov 2026, 14:22" in Nairobi time. */
export function formatNairobi(ms: number): string {
  return dateTimeFmt.format(new Date(ms));
}

export function formatNairobiDay(ms: number): string {
  return dayFmt.format(new Date(ms));
}

/** "2026-11-03" (a due date) as "03 Nov 2026". */
export function formatDay(day: string): string {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(ms)
    ? day
    : new Intl.DateTimeFormat('en-KE', {
        timeZone: 'UTC',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(new Date(ms));
}

/** Parses a due date: ISO, or day-first with slashes. Returns YYYY-MM-DD or null. */
export function parseDay(raw: string): string | null {
  const s = raw.trim();
  const iso = RE_ISO.exec(s);
  const sl = RE_SLASH.exec(s);
  const dm = RE_DMON.exec(s);
  let y: number, mo: number, d: number;
  if (iso) [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (sl) {
    const yy = sl[3] ?? '0';
    [y, mo, d] = [yy.length === 2 ? 2000 + Number(yy) : Number(yy), Number(sl[2]), Number(sl[1])];
  } else if (dm) {
    const mon = MONTHS.indexOf((dm[2] ?? '').toUpperCase());
    if (mon < 0) return null;
    [y, mo, d] = [Number(dm[3]), mon + 1, Number(dm[1])];
  } else return null;
  if (!validate({ y, mo, d, h: 0, mi: 0, s: 0 })) return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function dayToMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

export const DAY_MS = 86_400_000;
