import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import { textRefText } from '@sheavly/protocol/view/view-text-inline.utils';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { MAX_CODE_LINES_DRAWN } from './catalogue.constants.js';
import type { CodeLines } from './catalogue.types.js';

/**
 * The lines of a code component, each with its number and whether a highlight covers it, and how
 * many were left out past the cap. The text is made safe line by line (no escape, control or bidi
 * character survives); code held in an attachment is a marker line, since loading it is not done
 * here. A highlight is in the numbers the lines are shown with, so it follows `startLine`.
 */
export function codeLinesOf(code: ViewComponentOf<'code'>): CodeLines {
  const { text, startLine = 1, highlight = [] } = code;
  const all = typeof text === 'string' ? safeText(text).split('\n') : [textRefText(text)];
  const drawn = all.slice(0, MAX_CODE_LINES_DRAWN).map((line, index) => {
    const number = startLine + index;

    return {
      number,
      text: line,
      highlighted: highlight.some(({ from, to }) => from <= number && number <= to),
    };
  });

  return { lines: drawn, hidden: all.length - drawn.length };
}
