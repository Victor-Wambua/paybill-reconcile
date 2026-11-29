/** Normalisation of what customers type. Every function here is pure and idempotent. */

/** Words payers put in front of an account number. Compared after punctuation is removed. */
export const KNOWN_PREFIXES = [
  'ACCOUNT',
  'ACCT',
  'ACC',
  'AC',
  'NUMBER',
  'NUM',
  'NO',
  'REF',
] as const;

/** Longest first, so that ACCOUNT is not mistaken for ACC plus OUNT. */
function prefixesLongestFirst(extra: readonly string[]): string[] {
  const clean = extra
    .map((p) => p.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .filter((p) => p.length > 0);
  return [...new Set([...KNOWN_PREFIXES, ...clean])].sort(
    (a, b) => b.length - a.length || a.localeCompare(b),
  );
}

/**
 * Upper case, letters and digits only, known prefixes removed (repeatedly, so the result is stable).
 * A prefix is only removed when something of at least two characters remains.
 */
export function canonicalKey(raw: string, extraPrefixes: readonly string[] = []): string {
  let s = raw
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const prefixes = prefixesLongestFirst(extraPrefixes);
  for (let again = true; again;) {
    again = false;
    for (const p of prefixes) {
      if (s.startsWith(p) && s.length - p.length >= 2) {
        s = s.slice(p.length);
        again = true;
        break;
      }
    }
  }
  return s;
}

/** Customer names compare as a set of words: case, order and punctuation do not matter. */
export function nameKey(raw: string): string {
  const words = raw
    .normalize('NFKC')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((w) => w.length >= 2);
  return [...new Set(words)].sort().join(' ');
}

export interface PhoneKey {
  key: string;
  /** True when the number contains mask characters, so equal keys are only weak evidence. */
  masked: boolean;
}

/** A comparable form of a phone number, or null when there is too little to compare. */
export function phoneKey(raw: string): PhoneKey | null {
  const s = raw.normalize('NFKC').replace(/[\s()-]/g, '');
  if (s === '') return null;
  if (/[*xX•]/.test(s)) {
    const key = s
      .toUpperCase()
      .replace(/[^0-9*X]/g, '')
      .replace(/[*X]+/g, '*');
    const digits = key.replace(/\*/g, '');
    return digits.length >= 4 && key.includes('*') ? { key: `M:${key}`, masked: true } : null;
  }
  const digits = s.replace(/^\+/, '').replace(/\D/g, '');
  if (digits.length < 9) return null;
  return { key: digits.slice(-9), masked: false };
}

/** Shows the first four and last three digits only. Already-masked text is returned as it is. */
export function maskPhone(raw: string): string {
  const s = raw.replace(/\s/g, '');
  if (s === '') return '';
  if (/[*•xX]/.test(s)) return s;
  if (s.length <= 7) return '•'.repeat(s.length);
  return `${s.slice(0, 4)}${'•'.repeat(s.length - 7)}${s.slice(-3)}`;
}

/** Cuts long text for display and for reasons, never in the middle of a surrogate pair. */
export function clip(text: string, max = 48): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`;
}
