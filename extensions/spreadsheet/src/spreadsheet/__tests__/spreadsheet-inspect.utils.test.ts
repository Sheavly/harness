import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { buildTestXlsx } from '../../testing/xlsx-builder.fake.js';
import { buildTestZip, withEndRecord } from '../../testing/zip-writer.fake.js';
import { inspectSpreadsheet } from '../spreadsheet-inspect.utils.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MIB = 1_048_576;
const sheets = [
  { name: 'a', rows: [['x']] },
  { name: 'b', rows: [['y']] },
];

function inspect(bytes: Uint8Array) {
  return inspectSpreadsheet({ bytes, mediaType: XLSX });
}

function refusal(bytes: Uint8Array): string {
  try {
    inspect(bytes);
  } catch (caughtError) {
    if (caughtError instanceof AttachmentError && caughtError.reason === 'invalid_attachment') {
      return caughtError.message;
    }

    throw caughtError;
  }

  return 'accepted';
}

describe('inspecting a workbook', () => {
  it('keeps the number of parts and, from a small workbook part, the number of sheets', () => {
    expect(inspect(buildTestXlsx({ sheets }))).toEqual({ entries: 7, sheets: 2 });
  });

  it('leaves the sheet count to the text form when the workbook part is too large to inflate here', () => {
    const listed = Array.from(
      { length: 1000 },
      (_unused, index) =>
        `<sheet name="sheet ${String(index)}" sheetId="${String(index)}" r:id="rId${String(index)}"/>`,
    ).join('');
    const workbookXml = `<workbook xmlns:r="urn:r"><sheets>${listed}</sheets></workbook>`;
    const facts = inspect(buildTestXlsx({ sheets: [{ name: 'a' }], workbookXml }));

    expect(workbookXml.length).toBeGreaterThan(32_768);
    expect(facts).toEqual({ entries: 6 });
  });

  it('takes a workbook that carries macros, never reading them: a vbaProject.bin is only a part', () => {
    const facts = inspect(
      buildTestXlsx({
        sheets,
        extra: [{ name: 'xl/vbaProject.bin', data: Buffer.from('macro bytes') }],
      }),
    );

    expect(facts).toEqual({ entries: 8, sheets: 2 });
  });

  it('inflates nothing past a few KiB, however large the file: a workbook of 20 MB is checked in milliseconds', () => {
    const big = buildTestXlsx({
      sheets,
      extra: [
        {
          name: 'xl/media/image1.bin',
          data: Buffer.alloc(0),
          packed: randomBytes(20 * MIB),
          declaredUncompressed: 20 * MIB,
        },
      ],
    });
    const started = performance.now();

    expect(inspect(big)).toMatchObject({ sheets: 2 });
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('what inspecting refuses, with a fixed message', () => {
  it('refuses a Word or PowerPoint file labelled .xlsx: a zip with no workbook part', () => {
    const docx = buildTestZip([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'word/document.xml', data: '<w:document/>' },
    ]);

    expect(refusal(docx)).toBe(
      'This zip file is not an Excel workbook: it has no xl/workbook.xml (a Word or PowerPoint file, perhaps).',
    );
  });

  it('refuses a zip that has the workbook part but no content types', () => {
    expect(refusal(buildTestZip([{ name: 'xl/workbook.xml', data: '<workbook/>' }]))).toContain(
      'not an Excel workbook',
    );
  });

  it.each([
    ['garbage', Buffer.from('definitely not a spreadsheet')],
    ['an empty file', Buffer.alloc(0)],
    [
      'a legacy .xls (OLE2)',
      Buffer.from('d0cf11e0a1b11ae1000000000000000000000000000000003e00', 'hex'),
    ],
  ])('refuses %s as not a zip', (_name, bytes) => {
    expect(refusal(bytes)).toContain('it is not a zip file');
  });

  it('refuses a workbook cut short', () => {
    const file = buildTestXlsx({ sheets });

    expect(refusal(file.subarray(0, file.length - 30))).toContain('damaged');
  });

  it('refuses an encrypted workbook part', () => {
    const file = buildTestZip([{ name: '[Content_Types].xml', data: '<Types/>', flags: 1 }]);

    expect(refusal(file)).toContain('encrypted');
  });

  it('refuses a zip bomb by what its directory declares: hundreds of MiB from a few KB', () => {
    const bomb = buildTestXlsx({
      sheets,
      extra: [
        {
          name: 'xl/worksheets/bomb.xml',
          data: '<a/>',
          packed: randomBytes(2000),
          declaredUncompressed: 400 * MIB,
        },
      ],
    });

    expect(refusal(bomb)).toContain('declares more than a workbook has');
  });

  it('refuses a directory of a million entries, as the end record may claim them', () => {
    const file = buildTestXlsx({ sheets });

    expect(refusal(withEndRecord({ file, entries: 5000 }))).toContain(
      'declares more than a workbook has',
    );
    expect(refusal(withEndRecord({ file, entries: 0xffff }))).toContain(
      'zip feature that is not supported',
    );
  });

  it('refuses a part whose name is a path out of the file', () => {
    expect(
      refusal(buildTestXlsx({ sheets, extra: [{ name: '../../evil.xml', data: '<a/>' }] })),
    ).toContain('not a plain path');
  });

  it('refuses a workbook part that holds a DOCTYPE, before anything is stored', () => {
    expect(
      refusal(buildTestXlsx({ sheets, workbookXml: '<!DOCTYPE w [<!ENTITY e "x">]><workbook/>' })),
    ).toContain('holds XML a workbook never has');
  });

  it('refuses a workbook part that is not what its directory declared', () => {
    const file = buildTestXlsx({ sheets, workbookXml: '<workbook/>' });
    // The directory claims one size and the data another.
    const lying = buildTestZip([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'xl/workbook.xml', data: '<workbook/>', declaredUncompressed: 400 },
    ]);

    expect(refusal(file)).toBe('accepted');
    expect(refusal(lying)).toContain('damaged');
  });

  it('never carries anything the file said: the message is the fixed one', () => {
    const named = buildTestZip([{ name: '../secret-path/ünïcode.xml', data: '<a/>' }]);

    expect(refusal(named)).not.toContain('secret-path');
  });
});
