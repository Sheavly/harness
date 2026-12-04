import { describe, expect, it, vi } from 'vitest';
import { spreadsheetLimits } from '../spreadsheet-limits.utils.js';
import { read } from '../spreadsheet-read-worker.helper.js';
import { workbookText } from '../workbook-text.utils.js';

vi.mock('../workbook-text.utils.js', () => ({ workbookText: vi.fn() }));

const input = { bytes: new Uint8Array(), limits: spreadsheetLimits() };
const throwing = (error: Error) =>
  vi.mocked(workbookText).mockImplementation(() => {
    throw error;
  });

describe('what the spreadsheet worker answers for what throws', () => {
  it('is the verdict unreadable, kept, for a string past what V8 allows: the file asked for it', () => {
    throwing(new RangeError('Invalid string length'));

    expect(read(input)).toEqual({ status: 'unreadable' });
  });

  it.each([
    [
      'an array buffer that could not be allocated',
      new RangeError('Array buffer allocation failed'),
    ],
    ['a stack that overflowed', new RangeError('Maximum call stack size exceeded')],
    ['a bug', new TypeError('x is not a function')],
  ])(
    'is not a verdict on the file for %s: the worker ends and the read is failed, never kept',
    (_name, error) => {
      throwing(error);

      expect(() => read(input)).toThrow(error);
    },
  );

  it('is the text, or unreadable for a workbook that cannot be read', () => {
    vi.mocked(workbookText).mockReturnValueOnce('fine').mockReturnValueOnce(undefined);

    expect(read(input)).toEqual({ status: 'ok', text: 'fine' });
    expect(read(input)).toEqual({ status: 'unreadable' });
  });
});
