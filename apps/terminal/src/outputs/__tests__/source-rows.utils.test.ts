import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { sourceDetailLines } from '../source-rows.utils.js';

const palette = createPalette(THEMES.default);

/** The rows of a file read of `count` lines from `firstLine`, without colour. */
function rows(params: { count: number; firstLine: number }): string[] {
  const { count, firstLine } = params;
  const content = Array.from({ length: count }, (_, index) => `l${firstLine + index}`).join('\n');

  return sourceDetailLines({ content, count, source: { lang: undefined, firstLine }, palette }).map(
    (row) => stripVTControlCharacters(row),
  );
}

/** The column where the code starts in the first row. */
const codeColumn = (rowText: string | undefined): number => (rowText ?? '').indexOf('l');

describe('the number column of a file read', () => {
  it('numbers each line with its real number, right-aligned, then two plain spaces', () => {
    expect(rows({ count: 3, firstLine: 8 })).toEqual([' 8  l8', ' 9  l9', '10  l10']);
  });

  it('keeps the code in one column up to line 999 and moves it one right from line 1000', () => {
    const at999 = rows({ count: 999, firstLine: 1 });
    const at1000 = rows({ count: 1000, firstLine: 1 });
    const at1001 = rows({ count: 1001, firstLine: 1 });

    expect(codeColumn(at999[0])).toBe(codeColumn(at999[998]));
    expect(codeColumn(at1000[0])).toBe(codeColumn(at999[0]) + 1);
    expect(codeColumn(at1001[0])).toBe(codeColumn(at1000[0]));
  });
});
