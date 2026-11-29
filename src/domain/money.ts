/** Money is integer cents. Decimal text is parsed by hand: no floats on the money path. */

export type AmountResult =
  | { ok: true; cents: number }
  | { ok: false; reason: 'empty' | 'format' | 'too_many_decimals' | 'too_large' };

const MAX_CENTS = 9_000_000_000_000; // 90 billion shillings, far below 2^53

/** "1,250.50", "KES 1 250", "(300.00)", "-300", "300-" all parse. "1,25" is refused rather than guessed. */
export function parseAmount(raw: string): AmountResult {
  let s = raw.normalize('NFKC').trim();
  if (s === '') return { ok: false, reason: 'empty' };
  s = s.replace(/^(?:KES|KSHS?|KSH)\.?\s*/i, '').replace(/[\s\u00a0]/g, '');
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-') || s.startsWith('+')) {
    negative = negative || s.startsWith('-');
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1);
  }
  const grouped = /^\d{1,3}(?:,\d{3})+(?:\.(\d+))?$/.exec(s);
  const plain = /^(?:\d+(?:\.(\d*))?|\.(\d+))$/.exec(s);
  const m = grouped ?? plain;
  if (!m) return { ok: false, reason: 'format' };
  const [intText = '', fracText = ''] = s.replace(/,/g, '').split('.');
  const frac = fracText.replace(/0+$/, '');
  if (frac.length > 2) return { ok: false, reason: 'too_many_decimals' };
  if (intText.length > 13) return { ok: false, reason: 'too_large' };
  const cents = Number(intText || '0') * 100 + Number(frac.padEnd(2, '0'));
  if (cents > MAX_CENTS) return { ok: false, reason: 'too_large' };
  return { ok: true, cents: negative ? -cents : cents };
}

const kes = new Intl.NumberFormat('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const kesFixed = new Intl.NumberFormat('en-KE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "KES 1,250" or "KES 1,250.50"; negatives as "-KES 300". */
export function formatKes(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const text = abs % 100 === 0 ? kes.format(abs / 100) : kesFixed.format(abs / 100);
  return `${sign}KES\u00a0${text}`;
}

/** Plain decimal text for exports: "1250.50". Never grouped, always two decimals. */
export function centsToDecimal(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
