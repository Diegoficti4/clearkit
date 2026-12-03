/** Browser glue for /tools/csv-to-xlsx/. All processing happens locally; nothing is uploaded. */
import { decodeBytes, type Delimiter } from '../lib/csv.ts';
import { prepareTable, tableToXlsx, type ConvertOptions, type PreparedTable } from '../lib/convert.ts';
import type { CellValue, ColumnInfo } from '../lib/infer.ts';
import { XLSX_MIME } from '../lib/xlsx.ts';

const PREVIEW_ROWS = 50;
/** Guard against freezing the tab; the parser is linear but the DOM preview is not. */
const MAX_BYTES = 50 * 1024 * 1024;

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

const dropzone = $<HTMLDivElement>('dropzone');
const fileInput = $<HTMLInputElement>('file-input');
const textarea = $<HTMLTextAreaElement>('csv-input');
const delimiterSelect = $<HTMLSelectElement>('opt-delimiter');
const decimalSelect = $<HTMLSelectElement>('opt-decimal');
const headerBox = $<HTMLInputElement>('opt-header');
const blankBox = $<HTMLInputElement>('opt-blank');
const trimBox = $<HTMLInputElement>('opt-trim');
const status = $<HTMLParagraphElement>('status');
const stats = $<HTMLUListElement>('stats');
const previewSection = $<HTMLElement>('preview-section');
const previewTable = $<HTMLTableElement>('preview-table');
const downloadBtn = $<HTMLButtonElement>('download-btn');
const clearBtn = $<HTMLButtonElement>('clear-btn');
const sampleBtn = $<HTMLButtonElement>('sample-btn');

let sourceText = '';
let sourceName = 'converted';
let encodingNote = '';
let current: PreparedTable | null = null;

const SAMPLE = `SKU,Product,Price,Stock,Discount,Restocked,Active
00123,"Ceramic Mug, 350ml",$12.50,48,10%,2024-03-01,true
00124,"Steel Bottle ""Pro""",$24.00,0,15%,2024-02-14,false
4006381333931,Notebook A5,$6.95,310,0%,2024-01-30,true
98765432109876543,Gift Card,$50.00,999,,2024-03-15,true
`;

const DELIMITER_NAMES: Record<Delimiter, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab' };

const TYPE_LABEL: Record<ColumnInfo['type'], string> = {
  text: 'text',
  id: 'id · kept as text',
  number: 'number',
  currency: 'currency',
  percent: 'percent',
  boolean: 'boolean',
  date: 'date',
  datetime: 'date + time',
};

function setStatus(message: string, isError = false): void {
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function readOptions(): ConvertOptions {
  const d = delimiterSelect.value;
  return {
    delimiter: d === 'auto' ? undefined : d === 'tab' ? '\t' : (d as Delimiter),
    decimal: decimalSelect.value as ConvertOptions['decimal'],
    firstRowIsHeader: headerBox.checked,
    stripBlankRows: blankBox.checked,
    trim: trimBox.checked,
  };
}

function serialToIso(serial: number, withTime: boolean): string {
  const ms = Math.round((serial - 25_569) * 86_400_000);
  const iso = new Date(ms).toISOString();
  return withTime ? iso.slice(0, 16).replace('T', ' ') : iso.slice(0, 10);
}

function formatCell(cell: CellValue): { text: string; numeric: boolean } {
  if (cell === null) return { text: '', numeric: false };
  if (cell.kind === 'string') return { text: cell.value, numeric: false };
  if (cell.kind === 'boolean') return { text: cell.value ? 'TRUE' : 'FALSE', numeric: false };
  switch (cell.format) {
    case 'date':
      return { text: serialToIso(cell.value, false), numeric: true };
    case 'datetime':
      return { text: serialToIso(cell.value, true), numeric: true };
    case 'percent0':
    case 'percent2':
      return { text: `${(cell.value * 100).toFixed(cell.format === 'percent2' ? 2 : 0)}%`, numeric: true };
    case 'currencyUSD':
    case 'currencyEUR':
    case 'currencyGBP': {
      const symbol = cell.format === 'currencyUSD' ? '$' : cell.format === 'currencyEUR' ? '€' : '£';
      const abs = Math.abs(cell.value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return { text: `${cell.value < 0 ? '-' : ''}${symbol}${abs}`, numeric: true };
    }
    default:
      return { text: String(cell.value), numeric: true };
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderPreview(table: PreparedTable): void {
  previewTable.replaceChildren();
  const thead = el('thead');
  const headRow = el('tr');
  headRow.append(el('th', '#'));
  for (let c = 0; c < table.columnCount; c++) {
    const th = el('th');
    th.scope = 'col';
    th.append(el('span', table.header?.[c] || `Column ${c + 1}`));
    th.append(el('span', TYPE_LABEL[table.columns[c].type], 'type-tag'));
    headRow.append(th);
  }
  thead.append(headRow);

  const tbody = el('tbody');
  table.rows.slice(0, PREVIEW_ROWS).forEach((row, r) => {
    const tr = el('tr');
    tr.append(el('td', String(r + 1), 'muted'));
    for (const cell of row) {
      const { text, numeric } = formatCell(cell);
      tr.append(el('td', text, numeric ? 'num' : undefined));
    }
    tbody.append(tr);
  });
  previewTable.append(thead, tbody);

  stats.replaceChildren(
    el('li', `${table.rows.length.toLocaleString()} data rows`),
    el('li', `${table.columnCount} columns`),
    el('li', `Delimiter: ${DELIMITER_NAMES[table.delimiter]}`),
    el('li', `Decimal: ${table.decimalComma ? 'comma' : 'point'}`),
    ...(table.removedBlankRows ? [el('li', `${table.removedBlankRows} blank rows removed`)] : []),
    ...(encodingNote ? [el('li', encodingNote)] : []),
  );
  previewSection.hidden = false;
}

function refresh(): void {
  if (!sourceText.trim()) {
    current = null;
    previewSection.hidden = true;
    downloadBtn.disabled = true;
    setStatus('');
    return;
  }
  try {
    current = prepareTable(sourceText, readOptions());
    if (current.rows.length === 0 && !current.header) {
      throw new Error('No rows found in this input.');
    }
    renderPreview(current);
    downloadBtn.disabled = false;
    const shown = Math.min(PREVIEW_ROWS, current.rows.length);
    setStatus(`Ready. Previewing ${shown} of ${current.rows.length.toLocaleString()} rows.`);
  } catch (err) {
    current = null;
    previewSection.hidden = true;
    downloadBtn.disabled = true;
    setStatus(err instanceof Error ? err.message : 'Could not read this input.', true);
  }
}

async function loadFile(file: File): Promise<void> {
  if (file.size > MAX_BYTES) {
    setStatus(`That file is ${(file.size / 1024 / 1024).toFixed(1)} MB; this free tool handles up to 50 MB.`, true);
    return;
  }
  setStatus(`Reading ${file.name}…`);
  const { text, encoding } = decodeBytes(new Uint8Array(await file.arrayBuffer()));
  encodingNote = encoding === 'utf-8' ? 'Encoding: UTF-8' : 'Encoding: Windows-1252 (not valid UTF-8)';
  sourceName = file.name.replace(/\.[^.]+$/, '') || 'converted';
  sourceText = text;
  textarea.value = text.length > 200_000 ? '' : text;
  textarea.placeholder = text.length > 200_000 ? `Loaded ${file.name} (too large to show here).` : textarea.placeholder;
  refresh();
}

function download(): void {
  if (!current) return;
  const bytes = tableToXlsx(current, sourceName);
  const blob = new Blob([bytes as BlobPart], { type: XLSX_MIME });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sourceName}.xlsx`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus(`Downloaded ${sourceName}.xlsx (${(bytes.length / 1024).toFixed(1)} KB). Nothing left your browser.`);
}

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void loadFile(file);
  fileInput.value = '';
});

for (const type of ['dragenter', 'dragover'] as const) {
  dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    dropzone.classList.add('is-over');
  });
}
for (const type of ['dragleave', 'drop'] as const) {
  dropzone.addEventListener(type, () => dropzone.classList.remove('is-over'));
}
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) void loadFile(file);
});

let typingTimer: number | undefined;
textarea.addEventListener('input', () => {
  window.clearTimeout(typingTimer);
  typingTimer = window.setTimeout(() => {
    sourceText = textarea.value;
    sourceName = 'pasted-data';
    encodingNote = '';
    refresh();
  }, 250);
});

for (const control of [delimiterSelect, decimalSelect, headerBox, blankBox, trimBox]) {
  control.addEventListener('change', refresh);
}

sampleBtn.addEventListener('click', () => {
  textarea.value = SAMPLE;
  sourceText = SAMPLE;
  sourceName = 'clearkit-sample';
  encodingNote = '';
  refresh();
});

clearBtn.addEventListener('click', () => {
  textarea.value = '';
  sourceText = '';
  encodingNote = '';
  refresh();
  textarea.focus();
});

downloadBtn.addEventListener('click', download);
