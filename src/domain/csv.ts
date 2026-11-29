/** A small RFC 4180 reader and a writer that neutralises spreadsheet formulas. */

export const MAX_FILE_CHARS = 20 * 1024 * 1024;
export const MAX_ROWS = 50_000;
export const MAX_FIELD_CHARS = 1_000;

export type CsvErrorCode =
  'empty' | 'too_large' | 'too_many_rows' | 'unterminated_quote' | 'binary';

export type CsvResult =
  | { ok: true; rows: string[][]; delimiter: string; fieldsTruncated: number }
  | { ok: false; code: CsvErrorCode; message: string };

const DELIMITERS = [',', ';', '\t', '|'] as const;

function pickDelimiter(text: string): string {
  const line = text.slice(0, text.search(/\r?\n/) === -1 ? text.length : text.search(/\r?\n/));
  let best: string = ',';
  let bestCount = 0;
  for (const d of DELIMITERS) {
    let inQuotes = false;
    let count = 0;
    for (const ch of line) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === d && !inQuotes) count++;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

export function parseCsv(input: string): CsvResult {
  if (input.length > MAX_FILE_CHARS) {
    return { ok: false, code: 'too_large', message: 'The file is larger than 20 MB.' };
  }
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (text.trim() === '') return { ok: false, code: 'empty', message: 'The file is empty.' };
  if (text.includes('\u0000')) {
    return {
      ok: false,
      code: 'binary',
      message: 'This does not look like a text file. Export the statement as CSV.',
    };
  }
  const delimiter = pickDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldsTruncated = 0;
  let i = 0;
  const endField = () => {
    if (field.length > MAX_FIELD_CHARS) {
      field = field.slice(0, MAX_FIELD_CHARS);
      fieldsTruncated++;
    }
    row.push(field);
    field = '';
  };
  const endRow = (): boolean => {
    endField();
    if (!(row.length === 1 && row[0]?.trim() === '')) rows.push(row);
    row = [];
    return rows.length <= MAX_ROWS + 1;
  };
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      endField();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (!endRow()) {
        return {
          ok: false,
          code: 'too_many_rows',
          message: `The file has more than ${MAX_ROWS.toLocaleString('en-KE')} rows.`,
        };
      }
    } else field += ch;
    i++;
  }
  if (inQuotes) {
    return {
      ok: false,
      code: 'unterminated_quote',
      message: 'A quoted value is never closed. Check the file for a stray quote mark.',
    };
  }
  if (field !== '' || row.length > 0) endRow();
  if (rows.length > MAX_ROWS + 1) {
    return {
      ok: false,
      code: 'too_many_rows',
      message: `The file has more than ${MAX_ROWS.toLocaleString('en-KE')} rows.`,
    };
  }
  return { ok: true, rows, delimiter, fieldsTruncated };
}

/** A number written exactly as given (never prefixed, never quoted). */
export interface NumCell {
  n: string;
}
export type Cell = string | NumCell;

const NUMERIC = /^-?\d+(?:\.\d+)?$/;

/** Cells that a spreadsheet would read as a formula get an apostrophe in front. */
export function neutralise(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function writeCell(cell: Cell): string {
  if (typeof cell !== 'string') {
    if (!NUMERIC.test(cell.n)) throw new Error('Not a plain number');
    return cell.n;
  }
  const safe = neutralise(cell);
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: readonly (readonly Cell[])[]): string {
  return rows.map((r) => r.map(writeCell).join(',')).join('\r\n') + '\r\n';
}
