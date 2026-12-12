import { describe, it, expect } from 'vitest';
import { parseCsv, csvCell, writeCsv } from './csv.js';
import { safeMinor } from './services/expenses.js';

describe('bounded CSV and exact monetary aggregates', () => {
  it('parses quoted commas, escaped quotes, embedded newlines, CRLF and UTF-8 BOM', () => {
    expect(parseCsv(Buffer.from('\uFEFFa,b\r\n"x,y","a""b"\r\n"line\nnext",z'))).toEqual([
      ['a', 'b'],
      ['x,y', 'a"b'],
      ['line\nnext', 'z'],
    ]);
    expect(parseCsv(Buffer.from('a,b\n"x",y'))).toEqual([
      ['a', 'b'],
      ['x', 'y'],
    ]);
  });
  it('rejects malformed CSV, excessive records/fields/bytes and invalid UTF-8', () => {
    for (const value of [
      'a\n"open',
      'a\na"b',
      'a\n"x"tail',
      'a\n' + 'x'.repeat(4001),
      'a\n' + Array(21).fill('x').join(','),
      'a\n' + Array(501).fill('x').join('\n'),
      'header',
    ])
      expect(() => parseCsv(Buffer.from(value))).toThrow();
    expect(() => parseCsv(Buffer.alloc(262145))).toThrow();
    expect(() => parseCsv(Buffer.from([255]))).toThrow();
  });
  it('prefixes formula and control cells, quotes all cells, and preserves numeric zero', () => {
    for (const value of ['=SUM(1,2)', '+calc', '-1', '@run', '  =cmd', '\tcmd', '\rfoo', '\nfoo'])
      expect(csvCell(value).startsWith(String.fromCharCode(34, 39))).toBe(true);
    expect(csvCell(null)).toBe('""');
    expect(csvCell(0)).toBe('"0"');
    expect(writeCsv(['a', 'b'], [['safe', 'quote"comma,']])).toBe(
      '"a","b"\r\n"safe","quote""comma,"\r\n',
    );
  });
  it('rejects unsafe integers, negative and fractional aggregate values', () => {
    expect(safeMinor('2147483648')).toBe(2147483648);
    for (const value of ['9007199254740992', -1, 1.5, 'NaN'])
      expect(() => safeMinor(value)).toThrow();
  });
});
