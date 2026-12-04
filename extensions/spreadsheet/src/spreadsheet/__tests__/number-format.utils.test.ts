import { describe, expect, it } from 'vitest';
import { isDateFormat } from '../number-format.utils.js';

describe('which number formats are dates', () => {
  it.each([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 36, 45, 46, 47, 50, 58])(
    'takes the built-in format %i as a date or a time',
    (id) => {
      expect(isDateFormat({ id, code: undefined })).toBe(true);
    },
  );

  it.each([0, 1, 2, 3, 4, 9, 10, 11, 12, 13, 37, 44, 48, 49, 59, 164])(
    'does not take the built-in format %i, or an id with no code of its own, as a date',
    (id) => {
      expect(isDateFormat({ id, code: undefined })).toBe(false);
    },
  );

  it.each([
    'yyyy-mm-dd',
    'dd/mm/yyyy;@',
    'h:mm AM/PM',
    'hh:mm:ss',
    '[h]:mm:ss',
    '[$-409]mmm d, yyyy',
    'mmmm d, yyyy "at" h:mm',
    '[$-F800]dddd, mmmm dd, yyyy',
    'yyyy\\-mm\\-dd\\ hh:mm',
  ])('takes the custom code %s as a date', (code) => {
    expect(isDateFormat({ id: 170, code })).toBe(true);
  });

  it.each([
    '',
    'General',
    '0.00',
    '#,##0.00',
    '0.00E+00',
    '[Red]0.0',
    '0.00" m"',
    '#,##0 "days"',
    '\\d0',
    '_(* #,##0_)',
    '0%;[Red]-0%',
    '@',
  ])('does not take the custom code %s as a date', (code) => {
    expect(isDateFormat({ id: 170, code })).toBe(false);
  });

  it('reads one section only: a date letter after the first section does not make a number a date', () => {
    expect(isDateFormat({ id: 170, code: '0.0;yyyy' })).toBe(false);
  });

  it('is linear on a long code: no pattern backtracks on it', () => {
    const started = performance.now();

    isDateFormat({ id: 170, code: `${'["'.repeat(50_000)}x` });

    expect(performance.now() - started).toBeLessThan(1000);
  });
});
