import {
  PAGE_DIRECTIONS,
  PAGE_LABELS,
  PAGES_NAME,
  SCREEN_READER_CLASS,
} from './catalogue.constants.js';
import type { TablePagerProps } from './catalogue.types.js';
import { formatCell } from './cell-format.utils.js';
import { useSlotToken } from './slot-token.helper.js';

/**
 * The buttons that turn a table's page: Previous and Next, each disabled when the view gave no
 * action for it (or while an action is in flight). They are plain buttons in a navigation named
 * for a screen reader, in that order, and the total is said in words when the view gives it.
 */
export function TablePager(props: TablePagerProps) {
  const { paging, controls } = props;
  const nameToken = useSlotToken('pages');

  return (
    <nav className="sw-table-pager" aria-labelledby={nameToken}>
      <span id={nameToken} className={SCREEN_READER_CLASS}>
        {PAGES_NAME}
      </span>
      {PAGE_DIRECTIONS.map((direction) => (
        <button
          key={direction}
          type="button"
          className="sw-button"
          data-style="subtle"
          data-page={direction}
          disabled={controls.pending || paging[direction] === undefined}
          onClick={(event) => {
            event.preventDefault();
            controls.onPage(direction);
          }}
        >
          {PAGE_LABELS[direction]}
        </button>
      ))}
      {paging.total !== undefined && (
        <span className="sw-table-total">
          {formatCell({ value: paging.total, format: 'number' })} in all
        </span>
      )}
    </nav>
  );
}
