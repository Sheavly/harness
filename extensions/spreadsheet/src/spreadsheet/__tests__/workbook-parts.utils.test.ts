import { describe, expect, it, vi } from 'vitest';
import { buildTestXlsx } from '../../testing/xlsx-builder.fake.js';
import type * as PartsModule from '../zip-parts.utils.js';
import { spreadsheetLimits } from '../spreadsheet-limits.utils.js';
import { readDateStyles } from '../styles.utils.js';
import { readSharedStrings } from '../shared-strings.utils.js';
import { workbookText } from '../workbook-text.utils.js';
import { readWorkbook, readWorksheetTargets } from '../workbook-xml.utils.js';

// A part past the worker's inflate budget needs more than a hundred MiB of real data to make, so
// the part reader says it for the parts a test names.
const spent = vi.hoisted(() => ({ parts: new Set<string>() }));

vi.mock('../zip-parts.utils.js', async (importOriginal) => {
  const actual = await importOriginal<typeof PartsModule>();

  return {
    ...actual,
    createPartReader: (params: Parameters<typeof actual.createPartReader>[0]) => {
      const real = actual.createPartReader(params);

      return (name: string) => (spent.parts.has(name) ? { part: 'budget' as const } : real(name));
    },
  };
});

const REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet';
const rels = (...targets: string[]) =>
  Buffer.from(
    `<Relationships>${targets
      .map(
        (target, at) => `<Relationship Id="r${String(at)}" Type="${REL_TYPE}" Target="${target}"/>`,
      )
      .join('')}</Relationships>`,
  );

describe('where a worksheet relationship may point', () => {
  it.each([
    ['worksheets/sheet1.xml', 'xl/worksheets/sheet1.xml'],
    ['/xl/worksheets/sheet1.xml', 'xl/worksheets/sheet1.xml'],
    ['worksheets/../worksheets/sheet1.xml', 'xl/worksheets/sheet1.xml'],
    ['worksheets/sheet%31.xml', 'xl/worksheets/sheet1.xml'],
    ['worksheets%2Fsheet1.xml', 'xl/worksheets/sheet1.xml'],
  ])('follows %s to %s', (target, part) => {
    expect(readWorksheetTargets({ data: rels(target) })?.get('r0')).toBe(part);
  });

  it.each([
    '../[Content_Types].xml',
    '/[Content_Types].xml',
    'sharedStrings.xml',
    'styles.xml',
    'workbook.xml',
    '/xl/sharedStrings.xml',
    'worksheets/../sharedStrings.xml',
    '%2e%2e/[Content_Types].xml',
    '%2E%2E%2F[Content_Types].xml',
    '..%2FsharedStrings.xml',
    'worksheets/%2e%2e/sharedStrings.xml',
    'worksheets%5Csheet1.xml',
    'worksheets\\sheet1.xml',
    'worksheets/%zz.xml',
    '../../x.xml',
    'worksheets',
  ])('does not follow %s: it is not a worksheet', (target) => {
    expect(readWorksheetTargets({ data: rels(target) })?.size).toBe(0);
  });

  it('shows the sheet that names such a target as unreadable, and reads the others', () => {
    const bytes = buildTestXlsx({
      sheets: [
        { name: 'Evil', rows: [['no']] },
        { name: 'Fine', rows: [['yes']] },
      ],
      omit: ['xl/_rels/workbook.xml.rels'],
      extra: [
        {
          name: 'xl/_rels/workbook.xml.rels',
          data: `<Relationships><Relationship Id="rId1" Type="${REL_TYPE}" Target="../[Content_Types].xml"/><Relationship Id="rId2" Type="${REL_TYPE}" Target="worksheets/sheet2.xml"/></Relationships>`,
        },
      ],
    });
    const text = workbookText({ bytes, limits: spreadsheetLimits() }) ?? '';

    expect(text).toContain('--- sheet 1 of 2: "Evil" could not be read ---');
    expect(text).toContain('--- sheet 2 of 2: "Fine" ---\nyes');
    expect(text).not.toContain('\nno');
  });
});

describe('a part the worker has no inflate budget left for', () => {
  const workbook = {
    sheets: [{ name: 'S', rows: [['a', 'b']] }],
  };

  it('is a workbook it cannot read, never one with silently empty strings, or dates shown as numbers', () => {
    const bytes = buildTestXlsx(workbook);

    for (const part of ['xl/sharedStrings.xml', 'xl/styles.xml', 'xl/_rels/workbook.xml.rels']) {
      spent.parts.clear();
      spent.parts.add(part);

      expect(workbookText({ bytes, limits: spreadsheetLimits() })).toBeUndefined();
    }

    spent.parts.clear();

    expect(workbookText({ bytes, limits: spreadsheetLimits() })).toContain('a\tb');
  });

  it('is a sheet that is not read, as before, when it is a worksheet', () => {
    const bytes = buildTestXlsx(workbook);

    spent.parts.add('xl/worksheets/sheet1.xml');

    expect(workbookText({ bytes, limits: spreadsheetLimits() })).toContain(
      '"S" is not read: the workbook is larger than the limits allow',
    );

    spent.parts.clear();
  });
});

describe('the other parts of a workbook under the scan budget', () => {
  const flood = '<x/>'.repeat(100);

  it('keeps the shared strings read before the limit and says the rest are missing', () => {
    const data = Buffer.from(`<sst><si><t>kept</t></si>${flood}<si><t>lost</t></si></sst>`);
    const budget = { items: 40, bytes: 1_000_000 };

    expect(readSharedStrings({ data, maxCellChars: 100, budget })).toEqual({
      strings: ['kept'],
      truncated: true,
    });
  });

  it('refuses styles, the workbook part and the relationships a flood has cut, since read in part they would be wrong', () => {
    const budget = () => ({ items: 40, bytes: 1_000_000 });

    const styles = Buffer.from(`<styleSheet>${flood}<cellXfs/></styleSheet>`);
    const workbook = Buffer.from(`<workbook>${flood}<sheets/></workbook>`);
    const relationships = Buffer.from(`<Relationships>${flood}</Relationships>`);

    expect(readDateStyles({ data: styles, budget: budget() })).toBeUndefined();
    expect(readWorkbook({ data: workbook, budget: budget() })).toBeUndefined();
    expect(readWorksheetTargets({ data: relationships, budget: budget() })).toBeUndefined();
  });
});
