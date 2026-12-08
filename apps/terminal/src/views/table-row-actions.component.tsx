import { MAX_ROW_ACTIONS } from '@sheavly/protocol/view/component.constants';
import { ViewButtons } from './view-buttons.component.js';
import { INDENT_CELLS } from './views.constants.js';
import type { TableRow } from './views.types.js';

/**
 * A row's actions (at most 3) as inert buttons on a line of their own under the row, set in two
 * cells. A trailing column would take its width from the data columns and hide them sooner; a
 * line under the row leaves the grid and its bounds as they are, and wraps where the buttons do
 * not fit.
 */
export function TableRowActions(props: { row: TableRow }) {
  const { actions } = props.row;

  if (actions === undefined || actions.length === 0) return null;

  return <ViewButtons buttons={actions.slice(0, MAX_ROW_ACTIONS)} indent={INDENT_CELLS} />;
}
