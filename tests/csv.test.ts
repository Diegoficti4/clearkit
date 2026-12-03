import { describe, expect, it } from 'vitest';
import { decodeBytes, detectDelimiter, parseCsv, splitRecords } from '../src/lib/csv.ts';

describe('detectDelimiter', () => {
  it('detects comma, semicolon and tab', () => {
    expect(detectDelimiter('a,b,c\n1,2,3\n4,5,6')).toBe(',');
    expect(detectDelimiter('a;b;c\n1,5;2;3\n4;5;6')).toBe(';');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
  });

  it('ignores delimiters inside quotes', () => {
    expect(detectDelimiter('name;note\n"Smith, J";"a, b, c"\n"Doe, A";"x, y"')).toBe(';');
  });

  it('falls back to comma for single-column input', () => {
    expect(detectDelimiter('just\none\ncolumn')).toBe(',');
  });
});

describe('splitRecords', () => {
  it('handles quoted delimiters, escaped quotes and embedded newlines', () => {
    const rows = splitRecords('a,"b, c","say ""hi""","line1\nline2"\r\n1,2,3,4', ',');
    expect(rows).toEqual([
      ['a', 'b, c', 'say "hi"', 'line1\nline2'],
      ['1', '2', '3', '4'],
    ]);
  });

  it('keeps empty fields', () => {
    expect(splitRecords('a,,c\n,,', ',')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
    ]);
  });
});

describe('parseCsv', () => {
  it('strips the UTF-8 BOM, blank rows and whitespace by default', () => {
    const result = parseCsv('﻿ name , qty \n\n  apple , 3 \n,\n pear,4\n');
    expect(result.delimiter).toBe(',');
    expect(result.rows).toEqual([
      ['name', 'qty'],
      ['apple', '3'],
      ['pear', '4'],
    ]);
    expect(result.removedBlankRows).toBe(2);
  });

  it('can keep blank rows and whitespace', () => {
    const result = parseCsv('a,b\n\n x ,y\n', { stripBlankRows: false, trim: false });
    expect(result.rows).toEqual([
      ['a', 'b'],
      ['', ''],
      [' x ', 'y'],
    ]);
    expect(result.removedBlankRows).toBe(0);
  });

  it('pads ragged rows and drops all-empty trailing columns', () => {
    const result = parseCsv('a,b,c,\n1,2\n3,4,5,\n');
    expect(result.columnCount).toBe(3);
    expect(result.rows).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', ''],
      ['3', '4', '5'],
    ]);
  });

  it('respects a forced delimiter', () => {
    expect(parseCsv('a;b,c', { delimiter: ',' }).rows).toEqual([['a;b', 'c']]);
  });
});

describe('decodeBytes', () => {
  it('decodes UTF-8 and strips the BOM', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('Café,€')]);
    expect(decodeBytes(bytes)).toEqual({ text: 'Café,€', encoding: 'utf-8' });
  });

  it('falls back to Windows-1252 for legacy Excel exports', () => {
    const bytes = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x2c, 0x80]); // "Café,€" in cp1252
    expect(decodeBytes(bytes)).toEqual({ text: 'Café,€', encoding: 'windows-1252' });
  });
});
