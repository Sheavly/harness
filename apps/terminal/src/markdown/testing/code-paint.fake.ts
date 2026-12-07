import { highlightCode } from '../highlight-code.utils.js';
import type { CodePaint } from '../markdown.types.js';

/** The class and text of every piece of `code` painted as `lang`, in order. */
export function classedTokens(params: { code: string; lang: string }): [string, string][] {
  const { paint, calls } = recordingPaint();

  highlightCode({ ...params, paint });

  return calls;
}

/**
 * A `CodePaint` that tags what it paints as `<class>text</class>` and records each call (the class
 * of each piece and its text, in order), so a test reads which class every token got without
 * parsing escape codes.
 */
export function recordingPaint(): { paint: CodePaint; calls: [keyof CodePaint, string][] } {
  const calls: [keyof CodePaint, string][] = [];
  const tag = (style: keyof CodePaint) => (text: string) => {
    calls.push([style, text]);

    return `<${style}>${text}</${style}>`;
  };

  return {
    calls,
    paint: {
      keyword: tag('keyword'),
      string: tag('string'),
      number: tag('number'),
      comment: tag('comment'),
      type: tag('type'),
      regex: tag('regex'),
      decorator: tag('decorator'),
      tag: tag('tag'),
      attribute: tag('attribute'),
      property: tag('property'),
      selector: tag('selector'),
      variable: tag('variable'),
    },
  };
}
