import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { centsToDecimal, formatKes, parseAmount } from '../src/domain/money';

describe('parseAmount', () => {
  const ok: [string, number][] = [
    ['1250', 125000],
    ['1,250.00', 125000],
    ['1,250.5', 125050],
    ['KES 1 250', 125000],
    ['Ksh. 99.99', 9999],
    ['(300.00)', -30000],
    ['-300', -30000],
    ['300-', -30000],
    ['+45', 4500],
    ['0', 0],
    ['0.00', 0],
    ['.5', 50],
    ['1250.500', 125050],
    ['12,345,678.90', 1234567890],
  ];
  it.each(ok)('reads %s as %i cents', (text, cents) => {
    expect(parseAmount(text)).toEqual({ ok: true, cents });
  });

  const bad: [string, string][] = [
    ['', 'empty'],
    ['  ', 'empty'],
    ['abc', 'format'],
    ['1,25', 'format'],
    ['12,34,567', 'format'],
    ['1250.505', 'too_many_decimals'],
    ['12.3.4', 'format'],
    ['99999999999999', 'too_large'],
    ['1e5', 'format'],
  ];
  it.each(bad)('refuses %j (%s)', (text, reason) => {
    expect(parseAmount(text)).toEqual({ ok: false, reason });
  });

  it('round-trips any whole number of cents through text', () => {
    fc.assert(
      fc.property(fc.integer({ min: -9_000_000_000_000, max: 9_000_000_000_000 }), (cents) => {
        expect(parseAmount(centsToDecimal(cents))).toEqual({ ok: true, cents });
      }),
    );
  });
});

describe('formatKes', () => {
  it('shows whole shillings without decimals and keeps cents when present', () => {
    expect(formatKes(125000)).toBe('KES 1,250');
    expect(formatKes(125050)).toBe('KES 1,250.50');
    expect(formatKes(-30000)).toBe('-KES 300');
    expect(formatKes(0)).toBe('KES 0');
  });
});
