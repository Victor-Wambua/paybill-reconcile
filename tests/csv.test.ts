import { describe, expect, it } from 'vitest';
import { MAX_FIELD_CHARS, MAX_ROWS, neutralise, parseCsv, toCsv } from '../src/domain/csv';

describe('parseCsv', () => {
  it('reads quotes, escaped quotes, CRLF and a BOM', () => {
    const r = parseCsv('﻿a,b,c\r\n1,"x, y","say ""hi"""\r\n');
    expect(r).toMatchObject({
      ok: true,
      rows: [
        ['a', 'b', 'c'],
        ['1', 'x, y', 'say "hi"'],
      ],
    });
  });
  it('keeps newlines inside quotes and skips blank lines', () => {
    const r = parseCsv('a,b\n\n"line1\nline2",2\n');
    expect(r).toMatchObject({
      ok: true,
      rows: [
        ['a', 'b'],
        ['line1\nline2', '2'],
      ],
    });
  });
  it('detects semicolon and tab delimiters', () => {
    expect(parseCsv('a;b;c\n1;2;3')).toMatchObject({ ok: true, delimiter: ';' });
    expect(parseCsv('a\tb\n1\t2')).toMatchObject({ ok: true, delimiter: '\t' });
  });
  it('refuses empty, binary and unterminated input with a plain message', () => {
    expect(parseCsv('   ')).toMatchObject({ ok: false, code: 'empty' });
    expect(parseCsv('a,b\u0000c')).toMatchObject({ ok: false, code: 'binary' });
    expect(parseCsv('a,b\n"open,1')).toMatchObject({ ok: false, code: 'unterminated_quote' });
  });
  it('caps rows and field length', () => {
    const many = 'a\n' + '1\n'.repeat(MAX_ROWS + 5);
    expect(parseCsv(many)).toMatchObject({ ok: false, code: 'too_many_rows' });
    const long = parseCsv(`a,b\n${'x'.repeat(MAX_FIELD_CHARS + 50)},2`);
    expect(long.ok && long.fieldsTruncated).toBe(1);
    expect(long.ok && long.rows[1]?.[0]?.length).toBe(MAX_FIELD_CHARS);
  });
});

describe('toCsv', () => {
  it('neutralises formula cells so a spreadsheet will not run them', () => {
    for (const evil of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\tcmd', '\rcmd']) {
      expect(neutralise(evil)).toBe(`'${evil}`);
    }
    expect(toCsv([['=1+1', 'ok']])).toBe("'=1+1,ok\r\n");
  });
  it('quotes commas, quotes and newlines', () => {
    expect(toCsv([['a,b', 'say "x"', 'l1\nl2']])).toBe('"a,b","say ""x""","l1\nl2"\r\n');
  });
  it('writes numbers untouched, including negatives, and refuses non-numbers in number cells', () => {
    expect(toCsv([[{ n: '-300.00' }, { n: '12' }]])).toBe('-300.00,12\r\n');
    expect(() => toCsv([[{ n: '=1' }]])).toThrow();
  });
  it('round-trips ordinary tables', () => {
    const table = [
      ['a', 'b,c'],
      ['"q"', 'x\ny'],
    ];
    const back = parseCsv(toCsv(table));
    expect(back.ok && back.rows).toEqual(table);
  });
});
