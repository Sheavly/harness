import { describe, expect, it } from 'vitest';
import { describeTypeBehaviour } from '@sheavly/worker-pool/testing/reader-suite.fake';
import { useTrackedPools } from '@sheavly/worker-pool/testing/tracked-pools.fake';
import { testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import { spreadsheetFormat } from '../../testing/spreadsheet-format.fake.js';
import { testSpreadsheetReader } from '../../testing/spreadsheet-reader.fake.js';
import { buildTestXlsx } from '../../testing/xlsx-builder.fake.js';
import { spreadsheetType } from '../spreadsheet-type.helper.js';

const track = useTrackedPools();

function typeWith() {
  return spreadsheetType({
    reader: testSpreadsheetReader({ pool: track(testWorkerPool()) }).reader,
  });
}

const workbook = () =>
  buildTestXlsx({
    sheets: [
      {
        name: 'Sales',
        rows: [
          ['Region', 'Units', 'Day'],
          ['North', 12, { date: 45_000 }],
          [],
          ['South', { formula: 'SUM(B2:B2)', value: 12 }, null, 'tail'],
        ],
      },
      { name: 'Notes', rows: [['one cell']] },
    ],
  });

describe('the text of a workbook', () => {
  it('is each sheet under a marker, the rows as tab-separated cells, after the sheet count', async () => {
    const text = await typeWith().toText?.({
      bytes: workbook(),
      mediaType: spreadsheetFormat.mediaType,
      signal: new AbortController().signal,
    });

    expect(text).toBe(
      [
        'Excel workbook, sheet count: 2.',
        '--- sheet 1 of 2: "Sales" ---',
        'Region\tUnits\tDay',
        'North\t12\t2023-03-15',
        'South\t12\t\ttail',
        '--- sheet 2 of 2: "Notes" ---',
        'one cell',
      ].join('\n'),
    );
  });

  it('keeps the facts of the zip with the reference: its parts and the sheets it lists', () => {
    expect(
      typeWith().inspect({ bytes: workbook(), mediaType: spreadsheetFormat.mediaType }),
    ).toEqual({ entries: 7, sheets: 2 });
  });
});

describeTypeBehaviour(spreadsheetFormat);
