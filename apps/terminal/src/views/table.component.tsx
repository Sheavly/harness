import { Box } from 'ink';
import { NO_ROWS_TEXT } from '@sheavly/protocol/view/view-text.constants';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { cutLine } from './safe-lines.utils.js';
import { TableGrid } from './table-grid.component.js';
import {
  hiddenColumnsNote,
  moreRowsNote,
  pagingNote,
  sortNote,
  tableLayout,
} from './table-layout.utils.js';
import { TableRecords } from './table-records.component.js';
import { bodyColumns, inlineWords } from './view-bounds.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { ViewText } from './view-text.component.js';
import type { ViewRenderContext } from './views.types.js';

/**
 * The `table` component (spec §8.5): a grid with aligned columns under a header and a rule at
 * every width; when the columns do not fit it leaves out the lowest priority ones first (never
 * priority 1) and says how many, and where even priority 1 does not fit it draws one record per
 * row. A narrow table that fits is still a grid. It never scrolls and no row is wider than the surface; at most 20 rows (10
 * records) and 16 columns are drawn, the rest told as counts. The caption leads; the sort is a
 * `▲`/`▼` on its header; `paging.total` is told as `rows 1-N of total`. Cells are drawn as given:
 * a column's `format` is not applied, sorting and paging are not interactive, and a row's
 * actions are not drawn (the button component is a later commit's).
 */
export function TableView(props: {
  component: ViewComponentOf<'table'>;
  context: ViewRenderContext;
}) {
  const { component, context } = props;
  const { columns } = useViewEnvironment();
  const width = bodyColumns(columns);
  const layout = tableLayout({ table: component, width });
  const note = (text: string) => (
    <ViewText text={cutLine({ text, columns: width })} wrap="truncate" dim />
  );
  const { caption, empty, paging } = component;
  const more = component.rows.length - layout.rows.length;
  const sorted = layout.kind === 'records' ? sortNote(component) : undefined;

  return (
    <Box flexDirection="column">
      {caption !== undefined && (
        <ViewText
          text={cutLine({ text: inlineWords(caption), columns: width })}
          bold
          wrap="truncate"
        />
      )}
      {component.rows.length === 0 && (
        <ViewText
          text={cutLine({
            text: empty === undefined ? NO_ROWS_TEXT : inlineWords(empty),
            columns: width,
          })}
          wrap="truncate"
          dim
        />
      )}
      {component.rows.length > 0 && layout.kind === 'grid' && (
        <TableGrid table={component} layout={layout} context={context} />
      )}
      {component.rows.length > 0 && layout.kind === 'records' && (
        <TableRecords layout={layout} width={width} context={context} />
      )}
      {layout.kind === 'grid' && layout.hidden > 0 && note(hiddenColumnsNote(layout.hidden))}
      {sorted !== undefined && note(sorted)}
      {more > 0 && note(moreRowsNote(more))}
      {paging?.total !== undefined &&
        layout.rows.length > 0 &&
        note(pagingNote({ total: paging.total, shown: layout.rows.length }))}
    </Box>
  );
}
