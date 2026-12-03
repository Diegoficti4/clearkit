/**
 * Minimal, valid SpreadsheetML (OOXML .xlsx) writer built on fflate.
 * One worksheet, inline strings, bold frozen header, auto-fit column widths.
 */
import { strToU8, zipSync } from 'fflate';
import type { CellValue, NumberFormat } from './infer.ts';

export interface WorkbookInput {
  sheetName?: string;
  /** Optional header row, rendered bold and frozen. */
  header?: string[];
  rows: CellValue[][];
}

/** Style index (cellXfs position) per number format; must match STYLES_XML. */
const STYLE_ID: Record<NumberFormat | 'header' | 'text', number> = {
  general: 0,
  header: 1,
  text: 2,
  date: 3,
  datetime: 4,
  percent0: 5,
  percent2: 6,
  currencyUSD: 7,
  currencyEUR: 8,
  currencyGBP: 9,
};

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4">
<numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>
<numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00;-&quot;$&quot;#,##0.00"/>
<numFmt numFmtId="166" formatCode="&quot;€&quot;#,##0.00;-&quot;€&quot;#,##0.00"/>
<numFmt numFmtId="167" formatCode="&quot;£&quot;#,##0.00;-&quot;£&quot;#,##0.00"/>
</numFmts>
<fonts count="2">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE6F2EE"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left/><right/><top/><bottom style="thin"><color rgb="FF0B5D4B"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="22" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

const ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

const WORKBOOK_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const APP_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>ClearKit CSV to XLSX</Application></Properties>`;

/** Escape XML text and drop characters that are illegal in XML 1.0. */
export function escapeXml(value: string): string {
  return value
    // Control chars, U+FFFE/U+FFFF and unpaired surrogates are not allowed in XML 1.0.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 0 -> A, 25 -> Z, 26 -> AA */
export function columnLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Excel sheet names: max 31 chars, none of []:*?/\ and not blank. */
export function sanitizeSheetName(name: string | undefined): string {
  const cleaned = (name ?? '').replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31);
  return cleaned || 'Sheet1';
}

/** Excel truncates/refuses cell text over 32,767 characters. */
const MAX_CELL_CHARS = 32_767;

function displayLength(cell: CellValue): number {
  if (cell === null) return 0;
  switch (cell.kind) {
    case 'string':
      return Math.max(...cell.value.split('\n').map((l) => l.length));
    case 'boolean':
      return cell.value ? 4 : 5;
    case 'number':
      switch (cell.format) {
        case 'date':
          return 10;
        case 'datetime':
          return 16;
        case 'percent0':
        case 'percent2':
          return (cell.value * 100).toFixed(cell.format === 'percent2' ? 2 : 0).length + 1;
        case 'general':
          return String(cell.value).length;
        default: {
          // Currency: symbol + optional sign + digits with thousands separators + 2 decimals.
          const intDigits = Math.trunc(Math.abs(cell.value)).toString().length;
          return 2 + intDigits + Math.floor((intDigits - 1) / 3) + 3;
        }
      }
  }
}

/** Auto-fit widths in Excel character units, clamped to [8, 60]. */
export function columnWidths(header: string[] | undefined, rows: CellValue[][], columnCount: number): number[] {
  const widths = Array.from({ length: columnCount }, (_, c) => (header?.[c] ?? '').length + 2);
  for (const row of rows) {
    for (let c = 0; c < columnCount; c++) widths[c] = Math.max(widths[c], displayLength(row[c] ?? null) + 2);
  }
  return widths.map((w) => Math.min(60, Math.max(8, w)));
}

function cellXml(ref: string, cell: CellValue, headerStyle: boolean): string {
  if (cell === null) return '';
  if (cell.kind === 'string') {
    const style = headerStyle ? STYLE_ID.header : cell.asText ? STYLE_ID.text : 0;
    const text = escapeXml(cell.value.slice(0, MAX_CELL_CHARS));
    const space = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : '';
    return `<c r="${ref}"${style ? ` s="${style}"` : ''} t="inlineStr"><is><t${space}>${text}</t></is></c>`;
  }
  if (cell.kind === 'boolean') return `<c r="${ref}" t="b"><v>${cell.value ? 1 : 0}</v></c>`;
  const style = STYLE_ID[cell.format];
  return `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${cell.value}</v></c>`;
}

export function buildSheetXml(input: WorkbookInput): string {
  const header = input.header;
  const columnCount = input.rows.reduce((m, r) => Math.max(m, r.length), Math.max(header?.length ?? 0, 1));
  const allRows: Array<{ cells: CellValue[]; isHeader: boolean }> = [];
  if (header) allRows.push({ cells: header.map((h) => ({ kind: 'string', value: h, asText: false })), isHeader: true });
  for (const r of input.rows) allRows.push({ cells: r, isHeader: false });

  const lastRef = `${columnLetter(columnCount - 1)}${Math.max(1, allRows.length)}`;
  const widths = columnWidths(header, input.rows, columnCount);
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const pane = header
    ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>'
    : '';

  const sheetRows = allRows
    .map(({ cells, isHeader }, r) => {
      const rowNum = r + 1;
      const cellsXml = cells.map((cell, c) => cellXml(`${columnLetter(c)}${rowNum}`, cell, isHeader)).join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:${lastRef}"/>
<sheetViews><sheetView workbookViewId="0" tabSelected="1">${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${cols}</cols>
<sheetData>${sheetRows}</sheetData>
</worksheet>`;
}

export function buildWorkbookFiles(input: WorkbookInput, now = new Date()): Record<string, string> {
  const sheetName = escapeXml(sanitizeSheetName(input.sheetName));
  const iso = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  return {
    '[Content_Types].xml': CONTENT_TYPES_XML,
    '_rels/.rels': ROOT_RELS_XML,
    'docProps/app.xml': APP_XML,
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>ClearKit</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView/></bookViews>
<sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS_XML,
    'xl/styles.xml': STYLES_XML,
    'xl/worksheets/sheet1.xml': buildSheetXml(input),
  };
}

/** Build the .xlsx bytes (a ZIP of the OOXML parts). */
export function buildXlsx(input: WorkbookInput, now = new Date()): Uint8Array {
  const files = buildWorkbookFiles(input, now);
  const zipInput: Record<string, Uint8Array> = {};
  for (const [name, xml] of Object.entries(files)) zipInput[name] = strToU8(xml);
  return zipSync(zipInput, { level: 6 });
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
