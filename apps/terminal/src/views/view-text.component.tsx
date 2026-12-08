import { Text } from 'ink';
import { terminalBlock } from './safe-lines.utils.js';
import { toneStyle } from './tone.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import type { ViewTextProps } from './views.types.js';

/**
 * The one place a view's string reaches an Ink `<Text>`: escaped first (control, escape, bidi,
 * zero-width and lone-surrogate characters are shown as visible codes), then drawn in its tone,
 * the tone's mark in front so the tone reads without colour.
 */
export function ViewText(props: ViewTextProps) {
  const { text, tone = 'neutral', bold, dim, wrap = 'wrap' } = props;
  const { palette, noColor } = useViewEnvironment();
  const { mark, color } = toneStyle({ tone, palette, noColor });
  const shown = mark === '' ? terminalBlock(text) : `${mark} ${terminalBlock(text)}`;

  return (
    <Text
      {...(color !== undefined && { color })}
      {...(bold !== undefined && { bold })}
      {...(dim !== undefined && { dimColor: dim })}
      wrap={wrap === 'truncate' ? 'truncate-end' : 'wrap'}
    >
      {shown}
    </Text>
  );
}
