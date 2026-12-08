import { visibleWidth } from '@earendil-works/pi-tui';
import { Box } from 'ink';
import type { ViewTone } from '@sheavly/protocol/view/view.types';
import type { SafeText } from '../render/terminal-text.types.js';
import { cutLine } from './safe-lines.utils.js';
import { bodyColumns } from './view-bounds.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { ViewText } from './view-text.component.js';
import { TONE_MARKS } from './views.constants.js';

/**
 * One row of a view: `text` (already bounded by the caller) squeezed to one line and cut with `…` to what is
 * left of the surface after `indent` cells and the tone's mark, so a row is never wider than the
 * columns however long or hostile the text is.
 */
export function ViewRow(props: {
  text: SafeText;
  indent?: number;
  tone?: ViewTone;
  bold?: boolean;
  dim?: boolean;
}) {
  const { text, indent = 0, tone = 'neutral', bold, dim } = props;
  const { columns } = useViewEnvironment();
  const mark = TONE_MARKS[tone];
  const markCells = mark === '' ? 0 : visibleWidth(mark) + 1;
  const room = bodyColumns(columns) - indent - markCells;

  return (
    <Box paddingLeft={indent}>
      <ViewText
        text={cutLine({ text, columns: room })}
        tone={tone}
        wrap="truncate"
        {...(bold !== undefined && { bold })}
        {...(dim !== undefined && { dim })}
      />
    </Box>
  );
}
