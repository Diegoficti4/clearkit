import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { prepareTable, tableToXlsx } from '../src/lib/convert.ts';
import { buildSheetXml, buildXlsx, columnLetter, columnWidths, escapeXml, sanitizeSheetName } from '../src/lib/xlsx.ts';

const REQUIRED_PARTS = [
  '[Content_Types].xml',
  '_rels/.rels',
  'docProps/app.xml',
  'docProps/core.xml',
  'xl/workbook.xml',
  'xl/_rels/workbook.xml.rels',
  'xl/styles.xml',
  'xl/worksheets/sheet1.xml',
];

/** Tiny well-formedness check: every opened tag is closed in order. */
function assertWellFormed(xml: string): void {
  const body = xml.replace(/<\?xml[^>]*\?>/, '');
  const stack: string[] = [];
  for (const m of body.matchAll(/<(\/?)([A-Za-z_][\w:.-]*)([^>]*?)(\/?)>/g)) {
    const [, closing, name, , selfClosing] = m;
    if (selfClosing) continue;
    if (closing) {
      expect(stack.pop(), `closing </${name}>`).toBe(name);
    } else {
      stack.push(name);
    }
  }
  expect(stack).toEqual([]);
  expect(body).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
}

describe('helpers', () => {
  it('computes column letters', () => {
    expect(columnLetter(0)).toBe('A');
    expect(columnLetter(25)).toBe('Z');
    expect(columnLetter(26)).toBe('AA');
    expect(columnLetter(701)).toBe('ZZ');
    expect(columnLetter(702)).toBe('AAA');
  });

  it('escapes XML and drops illegal control characters', () => {
    expect(escapeXml('a<b & "c">\u0001')).toBe('a&lt;b &amp; &quot;c&quot;&gt;');
  });

  it('sanitizes sheet names', () => {
    expect(sanitizeSheetName('Q1/Q2 [draft]?')).toBe('Q1 Q2  draft');
    expect(sanitizeSheetName('')).toBe('Sheet1');
    expect(sanitizeSheetName('x'.repeat(40))).toHaveLength(31);
  });

  it('auto-fits widths within bounds', () => {
    const widths = columnWidths(['id', 'description'], [[{ kind: 'string', value: 'x'.repeat(100), asText: false }, null]], 2);
    expect(widths).toEqual([60, 13]);
  });
});

describe('buildXlsx', () => {
  const csv = [
    'SKU,Name,Price,Qty,Discount,Launched,Active,Notes',
    '00123,Widget <A>,$1299.00,4,10%,2024-01-15,true,"Line1\nLine2"',
    '98765432109876543,Gadget & Co,$5.50,12,12.5%,2024-02-29,false,',
  ].join('\n');

  it('produces a ZIP with every required OOXML part, all well-formed', () => {
    const files = unzipSync(tableToXlsx(prepareTable(csv), 'Products'));
    expect(Object.keys(files).sort()).toEqual([...REQUIRED_PARTS].sort());
    for (const name of REQUIRED_PARTS) assertWellFormed(strFromU8(files[name]));
    expect(strFromU8(files['xl/workbook.xml'])).toContain('<sheet name="Products" sheetId="1" r:id="rId1"/>');
  });

  it('writes a bold frozen header, typed cells and protected IDs', () => {
    const files = unzipSync(tableToXlsx(prepareTable(csv)));
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    const styles = strFromU8(files['xl/styles.xml']);

    expect(sheet).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t>SKU</t></is></c>');
    expect(styles).toMatch(/<font><b\/>/);
    // Leading-zero SKU and 17-digit SKU stay text with the "@" style.
    expect(sheet).toContain('<c r="A2" s="2" t="inlineStr"><is><t>00123</t></is></c>');
    expect(sheet).toContain('<c r="A3" s="2" t="inlineStr"><is><t>98765432109876543</t></is></c>');
    // Escaped text, currency, number, percent, date, boolean, multi-line text.
    expect(sheet).toContain('<t>Widget &lt;A&gt;</t>');
    expect(sheet).toContain('<c r="C2" s="7"><v>1299</v></c>');
    expect(sheet).toContain('<c r="D2"><v>4</v></c>');
    expect(sheet).toContain('<c r="E3" s="6"><v>0.125</v></c>');
    expect(sheet).toContain('<c r="F2" s="3"><v>45306</v></c>');
    expect(sheet).toContain('<c r="G3" t="b"><v>0</v></c>');
    expect(sheet).toContain('<t xml:space="preserve">Line1\nLine2</t>');
    // Empty trailing cell is omitted; dimension and widths cover all columns.
    expect(sheet).not.toContain('r="H3"');
    expect(sheet).toContain('<dimension ref="A1:H3"/>');
    expect(sheet.match(/<col /g)).toHaveLength(8);
  });

  it('omits the frozen pane when there is no header', () => {
    const sheet = buildSheetXml({ rows: [[{ kind: 'number', value: 1, format: 'general' }]] });
    expect(sheet).not.toContain('<pane');
    expect(sheet).toContain('<dimension ref="A1:A1"/>');
  });

  it('handles an empty table', () => {
    const files = unzipSync(buildXlsx({ rows: [] }));
    assertWellFormed(strFromU8(files['xl/worksheets/sheet1.xml']));
  });
});

describe('prepareTable', () => {
  it('auto-selects decimal comma for semicolon files', () => {
    const table = prepareTable('Produkt;Preis;Datum\nA;1.234,50 €;15.01.2024\nB;3,10 €;31.12.2024');
    expect(table.delimiter).toBe(';');
    expect(table.decimalComma).toBe(true);
    expect(table.columns.map((c) => c.type)).toEqual(['text', 'currency', 'date']);
    expect(table.rows[0][1]).toEqual({ kind: 'number', value: 1234.5, format: 'currencyEUR' });
  });

  it('can treat the first row as data', () => {
    const table = prepareTable('1,2\n3,4', { firstRowIsHeader: false });
    expect(table.header).toBeUndefined();
    expect(table.rows).toHaveLength(2);
  });
});
