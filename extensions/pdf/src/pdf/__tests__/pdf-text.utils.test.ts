import { describe, expect, it } from 'vitest';
import { PDF_TEXT_MAX_CHARS } from '../pdf.constants.js';
import { renderPdfText, tidyPageText } from '../pdf-text.utils.js';

describe('a page’s text, tidied', () => {
  it('collapses runs of spaces and tabs, trims each line and the page, and caps blank lines', () => {
    expect(tidyPageText('  a \t b  \r\n  c\r\r\r\n\n\nd  ')).toBe('a b\nc\n\nd');
  });

  it('does not join a hyphenated break or reflow a line', () => {
    expect(tidyPageText('inter-\nnational\nsecond')).toBe('inter-\nnational\nsecond');
  });

  it('is the same on a second pass', () => {
    const once = tidyPageText('a   b\n\n\n\nc \t d');

    expect(tidyPageText(once)).toBe(once);
  });
});

describe('the text form of a document', () => {
  it('opens with the page count and marks each page by its number, in order', () => {
    expect(renderPdfText({ totalPages: 3, pages: ['one', 'two', 'three'] })).toBe(
      [
        'PDF, page count: 3.',
        '--- page 1 of 3 ---',
        'one',
        '--- page 2 of 3 ---',
        'two',
        '--- page 3 of 3 ---',
        'three',
      ].join('\n'),
    );
  });

  it('leaves out a blank page and keeps the true numbers of the others', () => {
    const text = renderPdfText({ totalPages: 3, pages: ['one', ' \n ', 'three'] });

    expect(text).not.toContain('page 2 of 3');
    expect(text).toContain('--- page 3 of 3 ---\nthree');
  });

  it('says that only the first pages were read when the document has more', () => {
    expect(renderPdfText({ totalPages: 10_000, pages: ['a', 'b'] }).split('\n')[0]).toBe(
      'PDF, page count: 10000; only the first 2 were read.',
    );
  });

  it('is the fixed no-text line, and nothing else, when no page has text', () => {
    const none =
      'This PDF has no extractable text (it may be scanned images); no OCR is available.';

    expect(renderPdfText({ totalPages: 2, pages: ['', '  \n'] })).toBe(none);
    expect(renderPdfText({ totalPages: 0, pages: [] })).toBe(none);
  });

  it('gives one character past the core’s cap when there is more, so the core says it cut', () => {
    const text = renderPdfText({
      totalPages: 3,
      pages: ['x'.repeat(PDF_TEXT_MAX_CHARS), 'y'.repeat(100), 'z'.repeat(100)],
    });

    expect(text).toHaveLength(PDF_TEXT_MAX_CHARS + 1);
  });

  it('stops tidying pages once the cap is passed', () => {
    const started = process.cpuUsage();

    renderPdfText({
      totalPages: 200,
      pages: Array.from({ length: 200 }, () => 'word '.repeat(1_000_000)),
    });

    const used = process.cpuUsage(started);

    expect((used.user + used.system) / 1000).toBeLessThan(3000);
  });
});
