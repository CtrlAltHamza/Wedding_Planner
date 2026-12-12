import { ApiError } from './errors.js';

const invalid = () =>
  new ApiError(400, 'INVALID_CSV', 'Use a valid UTF-8 CSV with at most 500 data rows');
export function parseCsv(input: Buffer) {
  if (input.length > 262144) throw invalid();
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(input);
  } catch {
    throw invalid();
  }
  text = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [],
    field = '',
    quoted = false,
    closed = false;
  const cell = () => {
    if (field.length > 4000) throw invalid();
    row.push(field);
    field = '';
    closed = false;
    if (row.length > 20) throw invalid();
  };
  const line = () => {
    cell();
    rows.push(row);
    row = [];
    if (rows.length > 501) throw invalid();
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else field += c;
      continue;
    }
    if (c === '"') {
      if (field || closed) throw invalid();
      quoted = true;
    } else if (c === ',') {
      cell();
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      line();
    } else {
      if (closed) throw invalid();
      field += c;
    }
  }
  if (quoted) throw invalid();
  if (field || row.length || closed) line();
  if (rows.length < 2) throw invalid();
  return rows;
}
export function csvCell(input: unknown) {
  const value = input === null || input === undefined ? '' : String(input);
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function writeCsv(headers: string[], rows: unknown[][]) {
  return [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
