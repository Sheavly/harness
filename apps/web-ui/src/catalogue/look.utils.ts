import { BUTTON_STYLES, TEXT_WRAPS } from '@sheavly/protocol/view/component.constants';
import { SIZES } from '@sheavly/protocol/view/view.constants';
import { DEFAULT_BUTTON_STYLE, DEFAULT_SIZE, DEFAULT_TEXT_WRAP } from './catalogue.constants.js';

/** The style of a button to draw: one of the protocol's four words, else `default`; never a string of a view. */
export function buttonStyleOf(style: unknown): (typeof BUTTON_STYLES)[number] {
  return BUTTON_STYLES.find((one) => one === style) ?? DEFAULT_BUTTON_STYLE;
}

/** The size to draw: one of the protocol's three words, else `normal`; never a string of a view. */
export function sizeOf(size: unknown): (typeof SIZES)[number] {
  return SIZES.find((one) => one === size) ?? DEFAULT_SIZE;
}

/** The wrap to draw: `wrap` or `truncate`, else `wrap`. */
export function wrapOf(wrap: unknown): (typeof TEXT_WRAPS)[number] {
  return TEXT_WRAPS.find((one) => one === wrap) ?? DEFAULT_TEXT_WRAP;
}
