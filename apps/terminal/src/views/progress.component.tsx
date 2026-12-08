import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { barCells, barOfProgress, progressFraction, progressNumber } from './progress-bar.utils.js';
import { terminalBlock } from './safe-lines.utils.js';
import { bodyColumns, inlineWords } from './view-bounds.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { ViewText } from './view-text.component.js';
import { PROGRESS_STATE_TONES } from './views.constants.js';

/**
 * The `progress` component: `[███░░░] 50% label (running)`. The bar has a bounded width, the
 * number and the state's word are always written, and the state also sets the tone (its mark
 * and colour), so nothing depends on colour. With no value the bar is `▒` and the number `?`.
 */
export function ProgressView(props: { component: ViewComponentOf<'progress'> }) {
  const { value, label, state } = props.component;
  const { columns } = useViewEnvironment();
  const bar = barOfProgress({
    fraction: progressFraction(value),
    cells: barCells(bodyColumns(columns)),
  });
  const named = label === undefined ? '' : ` ${inlineWords(label)}`;

  return (
    <ViewText
      text={terminalBlock(`${bar} ${progressNumber(value)}${named} (${state})`)}
      tone={PROGRESS_STATE_TONES[state]}
    />
  );
}
