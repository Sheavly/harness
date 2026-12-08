import type { ViewComponentOf, ViewTone } from '@sheavly/protocol/view/view.types';
import type { AnsiColor } from '../theme/theme.types.js';

/** One labelled value of a `kv`. */
export type KvItem = ViewComponentOf<'kv'>['items'][number];

/** How a tone is drawn: its text mark (always), and the colour when colour is allowed. */
export type ToneStyle = { mark: string; color?: AnsiColor };

/**
 * What `ViewText` draws: one string of a view, escaped there (every string passes
 * `terminalBlock`), in a tone with its mark in front, or cut to the row.
 */
export type ViewTextProps = {
  text: string;
  tone?: ViewTone;
  bold?: boolean;
  dim?: boolean;
  /** `truncate` keeps the text to one row, cut with `…`; `wrap` (the default) lets it take rows. */
  wrap?: 'wrap' | 'truncate';
};
