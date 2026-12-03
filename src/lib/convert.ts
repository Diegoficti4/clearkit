/** CSV text -> typed table -> .xlsx bytes. Shared by the browser tool and the tests. */
import { parseCsv, type Delimiter } from './csv.ts';
import { convertRows, inferColumns, type CellValue, type ColumnInfo } from './infer.ts';
import { buildXlsx } from './xlsx.ts';

export interface ConvertOptions {
  delimiter?: Delimiter;
  stripBlankRows?: boolean;
  trim?: boolean;
  firstRowIsHeader?: boolean;
  /** 'auto' picks comma decimals for ';'-delimited files (European exports). */
  decimal?: 'auto' | '.' | ',';
}

export interface PreparedTable {
  delimiter: Delimiter;
  decimalComma: boolean;
  header?: string[];
  rawRows: string[][];
  columns: ColumnInfo[];
  rows: CellValue[][];
  columnCount: number;
  removedBlankRows: number;
}

export function prepareTable(text: string, options: ConvertOptions = {}): PreparedTable {
  const parsed = parseCsv(text, {
    delimiter: options.delimiter,
    stripBlankRows: options.stripBlankRows,
    trim: options.trim,
  });
  const decimal = options.decimal ?? 'auto';
  const decimalComma = decimal === ',' || (decimal === 'auto' && parsed.delimiter === ';');
  const firstRowIsHeader = options.firstRowIsHeader ?? true;
  const header = firstRowIsHeader && parsed.rows.length > 0 ? parsed.rows[0] : undefined;
  const rawRows = header ? parsed.rows.slice(1) : parsed.rows;
  const opts = { decimalComma };
  const columns = inferColumns(rawRows, parsed.columnCount, opts);
  return {
    delimiter: parsed.delimiter,
    decimalComma,
    header,
    rawRows,
    columns,
    rows: convertRows(rawRows, columns, opts),
    columnCount: parsed.columnCount,
    removedBlankRows: parsed.removedBlankRows,
  };
}

export function tableToXlsx(table: PreparedTable, sheetName?: string): Uint8Array {
  return buildXlsx({ sheetName, header: table.header, rows: table.rows });
}
