import { Box } from 'ink';
import { visibleWidth } from '@earendil-works/pi-tui';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { cutLine } from './safe-lines.utils.js';
import { bodyColumns, inlineWords } from './view-bounds.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { ViewText } from './view-text.component.js';
import { EARLIER_LINES_MARK, LOG_TAIL_ROWS, TONE_MARKS } from './views.constants.js';

/**
 * The `log` component: a title, then the last lines of an inline log, at most 20 (or its `tail`
 * when that is fewer) with `▸ N earlier lines` above them when some are left out. A line is one
 * row, its runs read as plain words, escaped (a log line is untrusted output: an escape sequence
 * is shown as a code, never sent) and cut with `…` to the row. Its tone is the level, `info`,
 * `warning` or `danger`, and the tone's mark in front of the line says it without colour. A log
 * bound to a `source` draws what the runtime hands it, which is nothing but the binding yet:
 * following live output is the runtime's, so the row names the node and `ansi` is not read.
 */
export function LogView(props: { component: ViewComponentOf<'log'> }) {
  const { title, lines = [], source, tail = LOG_TAIL_ROWS } = props.component;
  const { columns } = useViewEnvironment();
  const width = bodyColumns(columns);
  const shown = lines.slice(Math.max(lines.length - Math.min(tail, LOG_TAIL_ROWS), 0));
  const earlier = lines.length - shown.length;

  return (
    <Box flexDirection="column">
      {title !== undefined && (
        <ViewText
          text={cutLine({ text: inlineWords(title), columns: width })}
          bold
          wrap="truncate"
        />
      )}
      {source !== undefined && (
        <ViewText
          text={cutLine({ text: `(live log: ${source.node})`, columns: width })}
          wrap="truncate"
          dim
        />
      )}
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
      {shown.map((line, at) => {
        // The mark takes cells of the row, so the text is cut to what is left of it.
        const mark = TONE_MARKS[line.tone ?? 'neutral'];
        const room = mark === '' ? width : width - visibleWidth(mark) - 1;

        return (
          <ViewText
            key={at}
            text={cutLine({ text: inlineWords(line.text), columns: room })}
            {...(line.tone !== undefined && { tone: line.tone })}
            wrap="truncate"
          />
        );
      })}
    </Box>
  );
}
