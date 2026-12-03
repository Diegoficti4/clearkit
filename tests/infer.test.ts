import { describe, expect, it } from 'vitest';
import {
  convertCell,
  inferColumn,
  isProtectedId,
  parseCurrency,
  parseNumber,
  parsePercent,
  toExcelSerial,
} from '../src/lib/infer.ts';

const US = { decimalComma: false };
const EU = { decimalComma: true };

describe('parseNumber', () => {
  it('parses plain, signed, decimal and thousands-separated numbers', () => {
    expect(parseNumber('42', US)).toBe(42);
    expect(parseNumber('-3.5', US)).toBe(-3.5);
    expect(parseNumber('1,234,567.89', US)).toBe(1234567.89);
    expect(parseNumber('.5', US)).toBe(0.5);
  });

  it('supports European decimal commas', () => {
    expect(parseNumber('1.234,56', EU)).toBe(1234.56);
    expect(parseNumber('3,5', EU)).toBe(3.5);
  });

  it('rejects malformed values and >15 significant digits', () => {
    expect(parseNumber('12,34', US)).toBeNull();
    expect(parseNumber('1e5', US)).toBeNull();
    expect(parseNumber('abc', US)).toBeNull();
    expect(parseNumber('', US)).toBeNull();
    expect(parseNumber('1234567890123456', US)).toBeNull();
  });
});

describe('isProtectedId', () => {
  it('flags leading zeros and long digit strings only', () => {
    expect(isProtectedId('00123')).toBe(true);
    expect(isProtectedId('4006381333931')).toBe(false);
    expect(isProtectedId('1234567890123456')).toBe(true);
    expect(isProtectedId('0')).toBe(false);
    expect(isProtectedId('0.5')).toBe(false);
  });
});

describe('currency and percent', () => {
  it('parses prefix, suffix, negative and accounting forms', () => {
    expect(parseCurrency('$1,299.00', US)).toEqual({ value: 1299, symbol: '$' });
    expect(parseCurrency('-$5', US)).toEqual({ value: -5, symbol: '$' });
    expect(parseCurrency('($12.50)', US)).toEqual({ value: -12.5, symbol: '$' });
    expect(parseCurrency('12,50 €', EU)).toEqual({ value: 12.5, symbol: '€' });
    expect(parseCurrency('£3', US)).toEqual({ value: 3, symbol: '£' });
    expect(parseCurrency('($12.50', US)).toBeNull();
  });

  it('parses percentages to fractions', () => {
    expect(parsePercent('12.5%', US)).toEqual({ value: 0.125, fractional: true });
    expect(parsePercent('40 %', US)).toEqual({ value: 0.4, fractional: false });
    expect(parsePercent('abc%', US)).toBeNull();
  });
});

describe('toExcelSerial', () => {
  it('matches known Excel serials', () => {
    expect(toExcelSerial(1900, 3, 1)).toBe(61);
    expect(toExcelSerial(2024, 1, 15)).toBe(45306);
    expect(toExcelSerial(2024, 1, 15, 12, 0, 0)).toBe(45306.5);
  });

  it('rejects impossible dates', () => {
    expect(toExcelSerial(2023, 2, 29)).toBeNull();
    expect(toExcelSerial(2024, 13, 1)).toBeNull();
    expect(toExcelSerial(1899, 1, 1)).toBeNull();
  });
});

describe('inferColumn', () => {
  it('infers numbers, booleans, percents and currency', () => {
    expect(inferColumn(['1', '2.5', '', '-3'], US)).toEqual({ type: 'number' });
    expect(inferColumn(['TRUE', 'false'], US)).toEqual({ type: 'boolean' });
    expect(inferColumn(['10%', '12.5%'], US)).toEqual({ type: 'percent', fractional: true });
    expect(inferColumn(['$10', '12.00', '$1,000.50'], US)).toEqual({ type: 'currency', currency: '$' });
  });

  it('keeps mixed currency symbols as text', () => {
    expect(inferColumn(['$10', '€12'], US)).toEqual({ type: 'text' });
  });

  it('protects leading-zero codes and long IDs as text', () => {
    expect(inferColumn(['00123', '45', '00099'], US)).toEqual({ type: 'id' });
    expect(inferColumn(['1234567890123456789', '1'], US)).toEqual({ type: 'id' });
    expect(inferColumn(['00123', '1.5'], US)).toEqual({ type: 'text' });
  });

  it('infers ISO and common dates with order detection', () => {
    expect(inferColumn(['2024-01-15', '2024-02-29'], US)).toEqual({ type: 'date', dateOrder: 'MDY' });
    expect(inferColumn(['2024-01-15T10:30:00Z', '2024-01-16'], US)).toEqual({ type: 'datetime', dateOrder: 'MDY' });
    expect(inferColumn(['25/12/2024', '01/02/2024'], US)).toEqual({ type: 'date', dateOrder: 'DMY' });
    expect(inferColumn(['12/25/2024', '01/02/2024'], US)).toEqual({ type: 'date', dateOrder: 'MDY' });
    expect(inferColumn(['01.02.2024'], EU)).toEqual({ type: 'date', dateOrder: 'DMY' });
  });

  it('falls back to text for contradictory or invalid dates', () => {
    expect(inferColumn(['25/12/2024', '12/25/2024'], US)).toEqual({ type: 'text' });
    expect(inferColumn(['2023-02-30'], US)).toEqual({ type: 'text' });
  });

  it('treats empty columns and free text as text', () => {
    expect(inferColumn(['', ''], US)).toEqual({ type: 'text' });
    expect(inferColumn(['apple', '3'], US)).toEqual({ type: 'text' });
  });
});

describe('convertCell', () => {
  it('converts according to column type', () => {
    expect(convertCell('', { type: 'number' }, US)).toBeNull();
    expect(convertCell('1,000', { type: 'number' }, US)).toEqual({ kind: 'number', value: 1000, format: 'general' });
    expect(convertCell('007', { type: 'id' }, US)).toEqual({ kind: 'string', value: '007', asText: true });
    expect(convertCell('true', { type: 'boolean' }, US)).toEqual({ kind: 'boolean', value: true });
    expect(convertCell('5%', { type: 'percent', fractional: false }, US)).toEqual({ kind: 'number', value: 0.05, format: 'percent0' });
    expect(convertCell('€3,50', { type: 'currency', currency: '€' }, EU)).toEqual({ kind: 'number', value: 3.5, format: 'currencyEUR' });
    expect(convertCell('15/01/2024', { type: 'date', dateOrder: 'DMY' }, US)).toEqual({ kind: 'number', value: 45306, format: 'date' });
    expect(convertCell('hello', { type: 'text' }, US)).toEqual({ kind: 'string', value: 'hello', asText: false });
  });
});
