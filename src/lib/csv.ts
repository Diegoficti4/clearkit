/** RFC 4180-style CSV/TSV parsing with delimiter detection and light cleaning. */

export type Delimiter = ',' | ';' | '\t';
export const DELIMITERS: readonly Delimiter[] = [',', ';', '\t'];

export interface ParseOptions {
  /** Force a delimiter; auto-detected when omitted. */
  delimiter?: Delimiter;
  /** Drop rows whose cells are all empty (after trimming). Default true. */
  stripBlankRows?: boolean;
  /** Trim leading/trailing whitespace in every cell. Default true. */
  trim?: boolean;
}

export interface ParsedCsv {
  delimiter: Delimiter;
  /** Rectangular grid: every row padded to `columnCount`. */
  rows: string[][];
  columnCount: number;
  /** Number of blank rows removed (when stripBlankRows is on). */
  removedBlankRows: number;
}

/**
 * Decode file bytes as UTF-8 (BOM stripped). Files that are not valid UTF-8 are
 * almost always legacy Excel exports, so fall back to Windows-1252.
 */
export function decodeBytes(bytes: Uint8Array): { text: string; encoding: 'utf-8' | 'windows-1252' } {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
    return { text, encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' };
  }
}

/** Count delimiter occurrences per line, ignoring anything inside quotes. */
function countPerLine(sample: string, delimiter: Delimiter): number[] {
  const counts: number[] = [];
  let inQuotes = false;
  let count = 0;
  let lineHasContent = false;
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    if (ch === '"') {
      if (inQuotes && sample[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      lineHasContent = true;
    } else if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && sample[i + 1] === '\n') i++;
      if (lineHasContent) counts.push(count);
      count = 0;
      lineHasContent = false;
    } else {
      if (!inQuotes && ch === delimiter) count++;
      if (ch.trim()) lineHasContent = true;
    }
  }
  if (lineHasContent) counts.push(count);
  return counts;
}

/**
 * Pick the delimiter that splits the first lines most consistently.
 * Score = lines agreeing on the most common non-zero count, tie-broken by that count.
 */
export function detectDelimiter(text: string): Delimiter {
  const sample = text.slice(0, 64 * 1024);
  let best: Delimiter = ',';
  let bestScore = -1;
  let bestCount = 0;
  for (const delimiter of DELIMITERS) {
    const counts = countPerLine(sample, delimiter).slice(0, 50);
    const freq = new Map<number, number>();
    for (const c of counts) if (c > 0) freq.set(c, (freq.get(c) ?? 0) + 1);
    let modeCount = 0;
    let modeLines = 0;
    for (const [c, lines] of freq) {
      if (lines > modeLines || (lines === modeLines && c > modeCount)) {
        modeCount = c;
        modeLines = lines;
      }
    }
    if (modeLines > bestScore || (modeLines === bestScore && modeCount > bestCount)) {
      best = delimiter;
      bestScore = modeLines;
      bestCount = modeCount;
    }
  }
  return best;
}

/** Split text into raw records, honouring quoted fields with embedded delimiters, quotes and newlines. */
export function splitRecords(text: string, delimiter: Delimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field.trim() === '') {
      // Opening quote (whitespace before it is dropped, as spreadsheets do).
      field = '';
      inQuotes = true;
      i++;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== '' || row.length > 0 || inQuotes) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseCsv(input: string, options: ParseOptions = {}): ParsedCsv {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = options.delimiter ?? detectDelimiter(text);
  const trim = options.trim ?? true;
  const stripBlankRows = options.stripBlankRows ?? true;

  let rows = splitRecords(text, delimiter);
  if (trim) rows = rows.map((r) => r.map((c) => c.trim()));

  let removedBlankRows = 0;
  if (stripBlankRows) {
    const kept = rows.filter((r) => r.some((c) => c.trim() !== ''));
    removedBlankRows = rows.length - kept.length;
    rows = kept;
  } else {
    // A trailing newline is not a data row.
    while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
  }

  // Drop trailing columns that are empty in every row (common "a,b,c," exports).
  let columnCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  while (columnCount > 1 && rows.every((r) => (r[columnCount - 1] ?? '').trim() === '')) columnCount--;
  rows = rows.map((r) => {
    const out = r.slice(0, columnCount);
    while (out.length < columnCount) out.push('');
    return out;
  });

  return { delimiter, rows, columnCount, removedBlankRows };
}
