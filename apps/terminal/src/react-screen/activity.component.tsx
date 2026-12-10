import { Text, useAnimation } from 'ink';
import { now } from '@sheavly/core/clock/clock.helper';
import { STATUS_LINE_SEPARATOR } from '../tui/status.constants.js';
import { fitStatus, statusSegments } from '../tui/status-segments.utils.js';
import type { StatusTone } from '../tui/tui.types.js';
import type { Theme } from '../theme/theme.types.js';
import { SPINNER_FRAMES } from './react-screen.constants.js';
import type { ActivityProps } from './react-screen.types.js';

/**
 * The props that colour a tone in the theme; the `plain` tone takes the terminal's own colour, and
 * so does every tone when `noColor` is set (the markers stay, so the state reads without colour).
 */
function colorProps(params: { tone: StatusTone; colors: Theme; noColor: boolean }): {
  color?: string;
} {
  const { tone, colors, noColor } = params;

  if (tone === 'plain' || noColor) return {};

  const byTone = {
    success: colors.status.success,
    warning: colors.status.warning,
    secondary: colors.text.secondary,
    danger: colors.status.error,
  };

  return { color: byTone[tone] };
}

/**
 * The status line: real state takes priority over motion, and what does not fit the width is
 * dropped whole, lowest priority first, with a single `…` (`fitStatus`), never cut through a word.
 * At a width where even the state and the permission mode do not fit, they shrink, the mode last.
 */
export function Activity(props: ActivityProps) {
  const { state, colors, columns, reducedMotion = false, noColor = false } = props;
  // Reduced motion still ticks once a second so elapsed times do not freeze.
  const { frame, time } = useAnimation({
    interval: reducedMotion ? 1000 : 100,
    isActive: state === 'working',
  });
  const working = state === 'working';
  const icon =
    working && !reducedMotion ? (SPINNER_FRAMES[frame % SPINNER_FRAMES.length] ?? '●') : '●';
  // Read on every tick: tool elapsed times advance even without the spinner.
  const all = statusSegments({
    info: props,
    icon,
    views: props.views,
    work: working ? { elapsedSeconds: Math.floor(time / 1000), at: now() } : undefined,
  });
  const { segments, marker } = fitStatus({ segments: all, columns });

  return (
    // The line already fits `columns`; truncating is only a backstop for a width that changed under it.
    <Text wrap="truncate-end">
      {segments.map(({ parts }, index) => (
        <Text key={index}>
          {index > 0 && (
            <Text {...colorProps({ tone: 'secondary', colors, noColor })}>
              {STATUS_LINE_SEPARATOR}
            </Text>
          )}
          {parts.map(({ text, tone }, at) => (
            <Text key={at} {...colorProps({ tone, colors, noColor })}>
              {text}
            </Text>
          ))}
        </Text>
      ))}
      {marker !== '' && (
        <Text {...colorProps({ tone: 'secondary', colors, noColor })}>{marker}</Text>
      )}
    </Text>
  );
}
