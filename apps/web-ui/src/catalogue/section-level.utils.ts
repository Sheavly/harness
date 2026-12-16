import { DEFAULT_SECTION_LEVEL } from '@sheavly/protocol/view/view-text.constants';
import { FIRST_SECTION_HEADING, LAST_SECTION_HEADING } from './catalogue.constants.js';
import type { HeadingTag } from './catalogue.types.js';

/**
 * The heading element of a section: its `level` (relative to its container, 2 when it names none)
 * plus the sections around it, kept between the first level a view may use (the page has its own
 * heading above) and the sixth, the last HTML has.
 */
export function headingTagOf(params: { level: number | undefined; depth: number }): HeadingTag {
  const { level = DEFAULT_SECTION_LEVEL, depth } = params;
  const number = Math.min(Math.max(level + depth, FIRST_SECTION_HEADING), LAST_SECTION_HEADING);

  return `h${number}` as HeadingTag;
}
