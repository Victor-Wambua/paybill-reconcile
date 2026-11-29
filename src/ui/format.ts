import { formatKes } from '../domain/money';

export { formatKes };
export { formatNairobi, formatNairobiDay, formatDay } from '../domain/dates';

const int = new Intl.NumberFormat('en-KE');
export const count = (n: number): string => int.format(n);
export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${int.format(n)} ${n === 1 ? one : many}`;

/** Digits and one decimal point only; whole shillings or shillings and cents. Null when it is not an amount. */
export function amountInputToCents(text: string): number | null {
  const t = text.trim().replace(/,/g, '');
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const whole = Number(m[1]);
  if (!Number.isSafeInteger(whole * 100)) return null;
  return whole * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

export function centsToInput(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

export function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
