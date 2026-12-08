import type { ViewTone } from '@sheavly/protocol/view/view.types';
import type { AnsiColor, Palette } from '../theme/theme.types.js';
import { TONE_MARKS } from './views.constants.js';
import type { ToneStyle } from './views.types.js';

/** The theme's colour of a tone; `neutral` and `info` take the terminal's own (the theme has no role for `info`, and cyan only means "can be acted on"). */
function colorOfTone(params: { tone: ViewTone; palette: Palette }): AnsiColor | undefined {
  const { tone, palette } = params;
  const { colors } = palette;

  switch (tone) {
    case 'danger':
      return colors.status.error;
    case 'success':
      return colors.status.success;
    case 'warning':
      return colors.status.warning;
    case 'accent':
      return colors.text.accent;
    case 'muted':
      return colors.text.secondary;
    case 'neutral':
    case 'info':
      return undefined;
  }
}

/**
 * What a tone looks like in a terminal: the mark it carries as text, so it survives `NO_COLOR`
 * and a theme that confuses two colours, plus its theme colour unless `noColor` is set.
 */
export function toneStyle(params: {
  tone: ViewTone;
  palette: Palette;
  noColor: boolean;
}): ToneStyle {
  const { tone, palette, noColor } = params;
  const mark = TONE_MARKS[tone];
  const color = colorOfTone({ tone, palette });

  if (noColor || color === undefined) return { mark };

  return { mark, color };
}
