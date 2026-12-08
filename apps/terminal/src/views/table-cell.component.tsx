import { Box } from 'ink';
import { cutLine } from './safe-lines.utils.js';
import { bodyColumns } from './view-bounds.utils.js';
import { NarrowedEnvironment, useViewEnvironment } from './view-environment.component.js';
import { ViewText } from './view-text.component.js';
import { TABLE_JUSTIFY } from './views.constants.js';
import type { TableCellContent, ViewRenderContext, ViewTableColumn } from './views.types.js';

/**
 * One cell, in a box `width` cells wide and set at the column's alignment: text cut with `…` to
 * the box, or the component as the runtime drew it (a link, a progress, text), which wraps inside
 * the box and so never makes the row wider.
 */
export function TableCell(props: {
  cell: TableCellContent;
  width: number;
  context: ViewRenderContext;
  align?: ViewTableColumn['align'];
  bold?: boolean;
  dim?: boolean;
}) {
  const { cell, width, context, align = 'start', bold, dim } = props;
  const { columns } = useViewEnvironment();
  const outside = Math.max(bodyColumns(columns) - width, 0);

  return (
    <Box width={width} flexShrink={0} justifyContent={TABLE_JUSTIFY[align]}>
      {cell.kind === 'component' ? (
        <NarrowedEnvironment by={outside}>{context.render(cell.component)}</NarrowedEnvironment>
      ) : (
        <ViewText
          text={cutLine({ text: cell.text, columns: width })}
          wrap="truncate"
          {...(bold !== undefined && { bold })}
          {...(dim !== undefined && { dim })}
        />
      )}
    </Box>
  );
}
