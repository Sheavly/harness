import { Box } from 'ink';
import type { BoundLog } from '@sheavly/ui-runtime/live/live.types';
import { boundLogRows } from './bound-log-rows.utils.js';
import { useLiveLines } from './live-lines.component.js';
import { cutLine } from './safe-lines.utils.js';
import { ViewText } from './view-text.component.js';
import { EARLIER_LINES_MARK, LOG_TAIL_ROWS, LOG_NOT_FOLLOWED } from './views.constants.js';

/**
 * The rows of a log bound to a source: the lines the screen follows for it (an earlier-lines note,
 * then the newest lines, each one row cut to the width), then one dim row that says where the
 * source stands when the lines do not. Every line is untrusted output: it is read through
 * `sgrToRuns` and escaped like any text of a view, and it draws no style of its own.
 */
export function BoundLogRows(props: { log: BoundLog; width: number }) {
  const { log, width } = props;
  const given = useLiveLines({
    source: log.source,
    ...(log.tail !== undefined && { tail: log.tail }),
  });
  const { earlier, lines, note } = boundLogRows({
    log,
    snapshot: given?.snapshot ?? LOG_NOT_FOLLOWED,
    rows: given?.rows ?? LOG_TAIL_ROWS,
  });

  return (
    <Box flexDirection="column">
      {earlier > 0 && (
        <ViewText
          text={cutLine({
            text: `${EARLIER_LINES_MARK} ${earlier} earlier ${earlier === 1 ? 'line' : 'lines'}`,
            columns: width,
          })}
          wrap="truncate"
          dim
        />
      )}
      {lines.map((line, at) => (
        <ViewText key={at} text={cutLine({ text: line, columns: width })} wrap="truncate" />
      ))}
      {note !== undefined && (
        <ViewText text={cutLine({ text: note, columns: width })} wrap="truncate" dim />
      )}
    </Box>
  );
}
