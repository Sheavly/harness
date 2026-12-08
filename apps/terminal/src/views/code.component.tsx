import { Box } from 'ink';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { codeRows } from './code-rows.utils.js';
import { terminalBlock } from './safe-lines.utils.js';
import { bodyColumns, inlineWords } from './view-bounds.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { ViewPaintedRow } from './view-painted.component.js';
import { ViewText } from './view-text.component.js';

/**
 * The `code` component: an optional title, then numbered, highlighted rows (at most `CODE_ROWS`,
 * then how many lines were left out), never a raw fence. Code kept in an attachment is named,
 * not fetched.
 */
export function CodeView(props: { component: ViewComponentOf<'code'> }) {
  const { text, language, title, startLine = 1, highlight = [], wrap = false } = props.component;
  const { columns, palette, noColor } = useViewEnvironment();
  const heading =
    title === undefined ? undefined : <ViewText text={terminalBlock(inlineWords(title))} dim />;

  if (typeof text !== 'string') {
    return (
      <Box flexDirection="column">
        {heading}
        <ViewText text={terminalBlock(`[code in attachment:${text.attachment}, not shown]`)} dim />
      </Box>
    );
  }

  const { rows, more } = codeRows({
    text,
    language,
    startLine,
    highlight,
    columns: bodyColumns(columns),
    wrap,
    palette,
    noColor,
  });

  return (
    <Box flexDirection="column">
      {heading}
      {rows.map((row, at) => (
        <ViewPaintedRow key={at} row={row} wrap={wrap} />
      ))}
      {more > 0 && <ViewText text={terminalBlock(`… ${String(more)} more lines not shown`)} dim />}
    </Box>
  );
}
