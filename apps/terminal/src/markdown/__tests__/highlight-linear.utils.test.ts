import { afterEach, describe, expect, it, vi } from 'vitest';
import { languageFor } from '../code-languages.utils.js';
import { highlightLine } from '../highlight-code.utils.js';
import { recordingPaint } from '../testing/code-paint.fake.js';

const LENGTHS = [250, 1_000, 2_000];
const FAMILIES = ['a(;', ';a(', ' a(;b:', 'a(;b{'];
/** Most characters examined per character of the line; a rescan per `;` would be hundreds. */
const MOST_PER_CHARACTER = 40;

/** How many characters one scan of `line` looks at: every `charAt` the scanners make. */
function charactersExamined(params: { line: string; lang: string }): number {
  const language = languageFor(params.lang);

  if (language === undefined) throw new Error(`no language ${params.lang}`);

  const spy = vi.spyOn(String.prototype, 'charAt');

  try {
    highlightLine({
      line: params.line,
      language,
      state: undefined,
      paint: recordingPaint().paint,
    });

    return spy.mock.calls.length;
  } finally {
    spy.mockRestore();
  }
}

describe('the CSS scanner on a line with a parenthesis that never closes', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['css', 'scss', 'less'])('%s: the work grows at most linearly with the line', (lang) => {
    for (const family of FAMILIES) {
      const work = LENGTHS.map((length) => {
        const line = family.repeat(Math.ceil(length / family.length)).slice(0, length);

        return charactersExamined({ line, lang }) / length;
      });

      for (const perCharacter of work) expect(perCharacter).toBeLessThanOrEqual(MOST_PER_CHARACTER);
      // The cost per character does not grow with the line (a quadratic scan's would, 8x).
      expect((work.at(-1) ?? 0) / (work.at(0) ?? 1)).toBeLessThanOrEqual(2);
    }
  });
});
