/**
 * Column-level type inference for spreadsheet export.
 *
 * Inference is per column (not per cell) so a column is only converted when every
 * non-empty value agrees. Anything that Excel would silently mangle — leading-zero
 * codes, IDs longer than 15 digits, ambiguous dates — stays text.
 */

export type ColumnType = 'text' | 'id' | 'number' | 'currency' | 'percent' | 'boolean' | 'date' | 'datetime';
export type CurrencySymbol = '$' | '€' | '£';
export type DateOrder = 'MDY' | 'DMY';

export interface ColumnInfo {
  type: ColumnType;
  currency?: CurrencySymbol;
  dateOrder?: DateOrder;
  /** For percent columns: whether any value has decimals. */
  fractional?: boolean;
}

export type NumberFormat =
  | 'general'
  | 'percent0'
  | 'percent2'
  | 'date'
  | 'datetime'
  | 'currencyUSD'
  | 'currencyEUR'
  | 'currencyGBP';

export type CellValue =
  | null
  | { kind: 'string'; value: string; asText: boolean }
  | { kind: 'number'; value: number; format: NumberFormat }
  | { kind: 'boolean'; value: boolean };

export interface InferOptions {
  /** Treat "," as the decimal separator and "." as thousands (European style). */
  decimalComma: boolean;
}

/** Excel stores 15 significant digits; longer digit strings lose precision. */
const MAX_EXCEL_DIGITS = 15;

const NUM_DOT = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?$/;
const NUM_COMMA = /^[-+]?(?:\d{1,3}(?:\.\d{3})+|\d+)?(?:,\d+)?$/;

export function parseNumber(raw: string, opts: InferOptions): number | null {
  const s = raw.trim();
  if (!/\d/.test(s)) return null;
  const re = opts.decimalComma ? NUM_COMMA : NUM_DOT;
  if (!re.test(s)) return null;
  const normalized = opts.decimalComma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const digits = normalized.replace(/^[-+]?0*/, '').replace(/[^\d]/g, '');
  if (digits.length > MAX_EXCEL_DIGITS) return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/** Digit-only values Excel would corrupt: leading zeros ("00123") or > 15 digits. */
export function isProtectedId(raw: string): boolean {
  const s = raw.trim();
  return /^\d+$/.test(s) && ((s.length > 1 && s.startsWith('0')) || s.length > MAX_EXCEL_DIGITS);
}

export function parseCurrency(raw: string, opts: InferOptions): { value: number; symbol: CurrencySymbol } | null {
  const s = raw.trim();
  let m = /^(\()?\s*([-+])?\s*([$€£])\s*([-+])?\s*([\d.,]+)\s*(\))?$/.exec(s);
  if (m) {
    const [, open, sign1, symbol, sign2, amount, close] = m;
    if (Boolean(open) !== Boolean(close) || (sign1 && sign2)) return null;
    const n = parseNumber(amount, opts);
    if (n === null) return null;
    const negative = Boolean(open) || sign1 === '-' || sign2 === '-';
    return { value: negative ? -n : n, symbol: symbol as CurrencySymbol };
  }
  m = /^([-+])?\s*([\d.,]+)\s*([$€£])$/.exec(s);
  if (m) {
    const n = parseNumber(m[2], opts);
    if (n === null) return null;
    return { value: m[1] === '-' ? -n : n, symbol: m[3] as CurrencySymbol };
  }
  return null;
}

export function parsePercent(raw: string, opts: InferOptions): { value: number; fractional: boolean } | null {
  const m = /^(.+?)\s*%$/.exec(raw.trim());
  if (!m) return null;
  const n = parseNumber(m[1], opts);
  if (n === null) return null;
  return { value: n / 100, fractional: !Number.isInteger(n) };
}

export function parseBoolean(raw: string): boolean | null {
  const s = raw.trim().toLowerCase();
  if (s === 'true') return true;
  if (s === 'false') return false;
  return null;
}

/** Excel serial date (1900 system, epoch 1899-12-30). Dates before 1900-03-01 are rejected. */
export function toExcelSerial(y: number, mo: number, d: number, h = 0, mi = 0, sec = 0): number | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return null;
  const ms = Date.UTC(y, mo - 1, d);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  const serial = ms / 86_400_000 + 25_569;
  if (serial < 61 || serial > 2_958_465) return null;
  return serial + (h * 3600 + mi * 60 + sec) / 86_400;
}

interface DateParts {
  y: number;
  a: number; // month for ISO, first number for common
  b: number; // day for ISO, second number for common
  h: number;
  mi: number;
  sec: number;
  hasTime: boolean;
  iso: boolean;
}

const ISO_DATE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const COMMON_DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

function dateParts(raw: string): DateParts | null {
  const s = raw.trim();
  let m = ISO_DATE.exec(s);
  if (m) {
    return {
      y: +m[1], a: +m[2], b: +m[3],
      h: m[4] ? +m[4] : 0, mi: m[5] ? +m[5] : 0, sec: m[6] ? +m[6] : 0,
      hasTime: m[4] !== undefined, iso: true,
    };
  }
  m = COMMON_DATE.exec(s);
  if (m) {
    return {
      y: +m[4], a: +m[1], b: +m[3],
      h: m[5] ? +m[5] : 0, mi: m[6] ? +m[6] : 0, sec: m[7] ? +m[7] : 0,
      hasTime: m[5] !== undefined, iso: false,
    };
  }
  return null;
}

function partsToSerial(p: DateParts, order: DateOrder): number | null {
  const [mo, d] = p.iso || order === 'MDY' ? [p.a, p.b] : [p.b, p.a];
  return toExcelSerial(p.y, mo, d, p.h, p.mi, p.sec);
}

function inferDateColumn(values: string[], opts: InferOptions): ColumnInfo | null {
  const parts: DateParts[] = [];
  for (const v of values) {
    const p = dateParts(v);
    if (!p) return null;
    parts.push(p);
  }
  const common = parts.filter((p) => !p.iso);
  const firstOver12 = common.some((p) => p.a > 12);
  const secondOver12 = common.some((p) => p.b > 12);
  if (firstOver12 && secondOver12) return null;
  const dateOrder: DateOrder = firstOver12 ? 'DMY' : secondOver12 ? 'MDY' : opts.decimalComma ? 'DMY' : 'MDY';
  if (!parts.every((p) => partsToSerial(p, dateOrder) !== null)) return null;
  return { type: parts.some((p) => p.hasTime) ? 'datetime' : 'date', dateOrder };
}

export function inferColumn(rawValues: string[], opts: InferOptions): ColumnInfo {
  const values = rawValues.map((v) => v.trim()).filter((v) => v !== '');
  if (values.length === 0) return { type: 'text' };

  // One leading-zero / over-long code means the column holds identifiers, never quantities.
  if (values.some(isProtectedId)) return { type: values.every((v) => /^\d+$/.test(v)) ? 'id' : 'text' };
  if (values.every((v) => parseBoolean(v) !== null)) return { type: 'boolean' };
  if (values.every((v) => parseNumber(v, opts) !== null)) return { type: 'number' };

  const percents = values.map((v) => parsePercent(v, opts));
  if (percents.every((p) => p !== null)) {
    return { type: 'percent', fractional: percents.some((p) => p!.fractional) };
  }

  const symbols = new Set<CurrencySymbol>();
  const currencyOk = values.every((v) => {
    const c = parseCurrency(v, opts);
    if (c) {
      symbols.add(c.symbol);
      return true;
    }
    return parseNumber(v, opts) !== null;
  });
  if (currencyOk && symbols.size === 1) return { type: 'currency', currency: [...symbols][0] };

  const date = inferDateColumn(values, opts);
  if (date) return date;

  return { type: 'text' };
}

export function inferColumns(dataRows: string[][], columnCount: number, opts: InferOptions): ColumnInfo[] {
  return Array.from({ length: columnCount }, (_, c) => inferColumn(dataRows.map((r) => r[c] ?? ''), opts));
}

const CURRENCY_FORMAT: Record<CurrencySymbol, NumberFormat> = {
  $: 'currencyUSD',
  '€': 'currencyEUR',
  '£': 'currencyGBP',
};

/** Convert one raw cell according to its column's inferred type. */
export function convertCell(raw: string, info: ColumnInfo, opts: InferOptions): CellValue {
  const s = raw.trim();
  if (s === '') return null;
  switch (info.type) {
    case 'id':
      return { kind: 'string', value: s, asText: true };
    case 'boolean':
      return { kind: 'boolean', value: parseBoolean(s)! };
    case 'number':
      return { kind: 'number', value: parseNumber(s, opts)!, format: 'general' };
    case 'percent':
      return { kind: 'number', value: parsePercent(s, opts)!.value, format: info.fractional ? 'percent2' : 'percent0' };
    case 'currency': {
      const c = parseCurrency(s, opts);
      return { kind: 'number', value: c ? c.value : parseNumber(s, opts)!, format: CURRENCY_FORMAT[info.currency!] };
    }
    case 'date':
    case 'datetime': {
      const serial = partsToSerial(dateParts(s)!, info.dateOrder!);
      return { kind: 'number', value: serial!, format: info.type };
    }
    default:
      return { kind: 'string', value: raw, asText: false };
  }
}

export function convertRows(dataRows: string[][], columns: ColumnInfo[], opts: InferOptions): CellValue[][] {
  return dataRows.map((row) => columns.map((info, c) => convertCell(row[c] ?? '', info, opts)));
}
