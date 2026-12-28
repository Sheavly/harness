import {
  EXTRA_REMOVED_CODE_POINTS,
  KEPT_CHARACTERS,
  REMOVED_CATEGORIES,
  REMOVED_SELECTOR_RANGE,
} from './normalise-markdown.constants.js';

/** Whether the escape rule removes `char` (one code point). */
function isRemoved(char: string): boolean {
  if (KEPT_CHARACTERS.includes(char)) return false;

  const code = char.codePointAt(0) ?? 0;
  const isSelector = code >= REMOVED_SELECTOR_RANGE.from && code <= REMOVED_SELECTOR_RANGE.to;

  return isSelector || EXTRA_REMOVED_CODE_POINTS.includes(code) || REMOVED_CATEGORIES.test(char);
}

/**
 * The source as the parser reads it: line breaks are `\n`, a lone surrogate is U+FFFD, and every
 * character the escape rule of `sgrToRuns` removes is gone, so none can reach a text run, a URL
 * or a code block (text is held to the same rule as a log line). Done before parsing so that
 * what the parser sees is what the wire can hold.
 */
export function cleanMarkdownSource(source: string): string {
  const wellFormed = source.toWellFormed().replaceAll(/\r\n?/g, '\n');
  let clean = '';

  for (const char of wellFormed) {
    if (!isRemoved(char)) clean += char;
  }

  return clean;
}
