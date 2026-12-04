import type { TestCell, TestSheet, TestWorkbook, TestZipEntry } from './xlsx-builder.types.js';
import { buildTestZip } from './zip-writer.fake.js';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL_TYPE = REL_NS;
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** The styles a test cell can name: 0 general, 1 a date (built-in 14), 2 a date and time (custom), 3 a number (custom). */
const STYLES = `${XML_HEAD}<styleSheet xmlns="${NS}"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/><numFmt numFmtId="165" formatCode="0.00&quot; m&quot;"/></numFmts><cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`;

function escapeXml(text: string): string {
  return text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;');
}

/** The letters of a column (1 is A). */
function columnLetters(column: number): string {
  let letters = '';
  let rest = column;

  while (rest > 0) {
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
    rest = Math.floor((rest - 1) / 26);
  }

  return letters;
}

/** The shared strings a workbook's cells point at, kept in the order they are first used, a repeated one once (as Excel writes them). */
class SharedTable {
  readonly items: string[] = [];
  readonly #index = new Map<string, number>();

  add(xml: string): number {
    const known = this.#index.get(xml);

    if (known !== undefined) return known;

    this.items.push(xml);
    this.#index.set(xml, this.items.length - 1);

    return this.items.length - 1;
  }
}

/** A cell that is an object: what a workbook can say about a cell besides a plain value. */
function objectCellXml(params: {
  cell: Exclude<TestCell, string | number | boolean | null>;
  ref: string;
  table: SharedTable;
}): string {
  const { cell, ref, table } = params;

  if ('formula' in cell) {
    const formula = `<f>${escapeXml(cell.formula)}</f>`;

    if (cell.value === undefined) return `<c r="${ref}">${formula}</c>`;

    const type = typeof cell.value === 'string' ? ' t="str"' : '';

    return `<c r="${ref}"${type}>${formula}<v>${escapeXml(String(cell.value))}</v></c>`;
  }

  if ('date' in cell) return `<c r="${ref}" s="1"><v>${String(cell.date)}</v></c>`;

  if ('datetime' in cell) return `<c r="${ref}" s="2"><v>${String(cell.datetime)}</v></c>`;

  if ('inline' in cell) {
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.inline)}</t></is></c>`;
  }

  if ('error' in cell) return `<c r="${ref}" t="e"><v>${escapeXml(cell.error)}</v></c>`;

  if ('raw' in cell) return cell.raw;

  const runs = cell.rich
    .map((run) => `<r><t xml:space="preserve">${escapeXml(run)}</t></r>`)
    .join('');
  const phonetic =
    cell.phonetic === undefined
      ? ''
      : `<rPh sb="0" eb="1"><t>${escapeXml(cell.phonetic)}</t></rPh>`;

  return `<c r="${ref}" t="s"><v>${String(table.add(`<si>${runs}${phonetic}</si>`))}</v></c>`;
}

function cellXml(params: { cell: TestCell; ref: string; table: SharedTable }): string {
  const { cell, ref, table } = params;

  if (cell === null) return '';

  if (typeof cell === 'string') {
    return `<c r="${ref}" t="s"><v>${String(table.add(`<si><t xml:space="preserve">${escapeXml(cell)}</t></si>`))}</v></c>`;
  }

  if (typeof cell === 'number') return `<c r="${ref}"><v>${String(cell)}</v></c>`;

  if (typeof cell === 'boolean') return `<c r="${ref}" t="b"><v>${cell ? '1' : '0'}</v></c>`;

  return objectCellXml({ cell, ref, table });
}

function rowsXml(params: { rows: TestCell[][]; table: SharedTable }): string {
  const { rows, table } = params;

  return rows
    .map((cells, index) => {
      const number = String(index + 1);
      const inner = cells
        .map((cell, at) => cellXml({ cell, ref: `${columnLetters(at + 1)}${number}`, table }))
        .join('');

      return `<row r="${number}">${inner}</row>`;
    })
    .join('');
}

function sheetXml(params: { sheet: TestSheet; table: SharedTable }): string {
  const { sheet, table } = params;
  const data = sheet.sheetData ?? rowsXml({ rows: sheet.rows ?? [], table });

  return `${XML_HEAD}<worksheet xmlns="${NS}">${sheet.head ?? ''}<sheetData>${data}</sheetData>${sheet.tail ?? ''}</worksheet>`;
}

function workbookXmlOf(workbook: TestWorkbook): string {
  const sheets = workbook.sheets
    .map((sheet, index) => {
      const state = sheet.hidden
        ? ` state="${sheet.hidden === true ? 'hidden' : sheet.hidden}"`
        : '';

      return `<sheet name="${escapeXml(sheet.name)}" sheetId="${String(index + 1)}"${state} r:id="rId${String(index + 1)}"/>`;
    })
    .join('');
  const pr = workbook.date1904 ? '<workbookPr date1904="1"/>' : '<workbookPr/>';

  return `${XML_HEAD}<workbook xmlns="${NS}" xmlns:r="${REL_NS}">${pr}<sheets>${sheets}</sheets></workbook>`;
}

function relsXml(count: number): string {
  const sheets = Array.from(
    { length: count },
    (_unused, index) =>
      `<Relationship Id="rId${String(index + 1)}" Type="${REL_TYPE}/worksheet" Target="worksheets/sheet${String(index + 1)}.xml"/>`,
  ).join('');
  const styles = `<Relationship Id="rId${String(count + 1)}" Type="${REL_TYPE}/styles" Target="styles.xml"/>`;
  const strings = `<Relationship Id="rId${String(count + 2)}" Type="${REL_TYPE}/sharedStrings" Target="sharedStrings.xml"/>`;

  return `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets}${styles}${strings}</Relationships>`;
}

/** A workbook as Excel writes one: a zip with `[Content_Types].xml`, `xl/workbook.xml`, its relationships, the styles, the shared strings and one part per sheet. */
export function buildTestXlsx(workbook: TestWorkbook): Buffer {
  const table = new SharedTable();
  const sheetParts = workbook.sheets.map((sheet, index) => ({
    name: `xl/worksheets/sheet${String(index + 1)}.xml`,
    data: sheetXml({ sheet, table }),
  }));
  const shared =
    workbook.sharedStringsXml ??
    `${XML_HEAD}<sst xmlns="${NS}" count="${String(table.items.length)}" uniqueCount="${String(table.items.length)}">${table.items.join('')}</sst>`;
  const parts: TestZipEntry[] = [
    {
      name: '[Content_Types].xml',
      data: `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
    },
    { name: 'xl/workbook.xml', data: workbook.workbookXml ?? workbookXmlOf(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: relsXml(workbook.sheets.length) },
    { name: 'xl/styles.xml', data: STYLES },
    { name: 'xl/sharedStrings.xml', data: shared },
    ...sheetParts,
  ];
  const omitted = new Set(workbook.omit ?? []);

  // A part to leave out is one of the workbook's own; `extra` is added after, so it can replace one.
  return buildTestZip([
    ...parts.filter((part) => !omitted.has(part.name)),
    ...(workbook.extra ?? []),
  ]);
}
