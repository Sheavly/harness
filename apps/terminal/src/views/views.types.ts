import type { ReactNode } from 'react';
import type { ViewComponent, ViewComponentOf, ViewTone } from '@sheavly/protocol/view/view.types';
import type { ViewRecord } from '@sheavly/protocol/views/views.types';
import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { SafeText } from '../render/terminal-text.types.js';
import type { AnsiColor } from '../theme/theme.types.js';

/**
 * What one entry of the views channel did to a view, for a replay that draws each change: a put
 * or a patch leaves the view as `record`; a removal drops it, `record` being what it was, and says why.
 */
export type ViewChange =
  | { kind: 'put' | 'patch'; record: ViewRecord }
  | { kind: 'removed'; record: ViewRecord; reason: string };

/** One labelled value of a `kv`. */
export type KvItem = ViewComponentOf<'kv'>['items'][number];

/** The parts of a table the drawing reads. */
export type TableData = ViewComponentOf<'table'>;
export type ViewTableColumn = TableData['columns'][number];
export type TableRow = TableData['rows'][number];

/** One cell as the drawing holds it: one escaped row of text, or a component the runtime drew. */
export type TableCellContent =
  { kind: 'text'; text: SafeText } | { kind: 'component'; component: ViewComponent };

/**
 * How a table is laid out in the room it has: a grid of the columns that fit, their widths and
 * how many columns were left out; or, where not even the most important columns fit, one record
 * per row. `rows` are the rows drawn.
 */
export type TableLayout =
  | {
      kind: 'grid';
      columns: readonly ViewTableColumn[];
      widths: readonly number[];
      hidden: number;
      rows: readonly TableRow[];
    }
  | { kind: 'records'; columns: readonly ViewTableColumn[]; rows: readonly TableRow[] };

/** What a renderer is handed besides its component: the width class and the runtime's drawing of a component. */
export type ViewRenderContext = {
  widthClass: WidthClass;
  render(component: ViewComponent): ReactNode;
};

/** What a log bound to a source draws, before the escaping and the cut to the row: plain words, never a raw line. */
export type BoundLogRows = {
  /** How many of the lines it holds are not drawn, the older ones. */
  earlier: number;
  /** The newest lines, oldest first, each as the words that survived `sgrToRuns`. */
  lines: string[];
  /** The one row that says where the source stands, under the lines; undefined when the lines say it. */
  note: string | undefined;
};

/** What a drawn button needs: its label and style (a `button` component, a form's submit and a confirm's labels all fit). */
export type ButtonSpec = { label: string; style?: ViewComponentOf<'button'>['style'] };

/** How a tone is drawn: its text mark (always), and the colour when colour is allowed. */
export type ToneStyle = { mark: string; color?: AnsiColor };

/**
 * What `ViewText` draws: one `SafeText` of a view (a raw string does not compile; it was made
 * by `terminalBlock`, `terminalLine` or `cutLine`), in a tone with its mark in front.
 */
export type ViewTextProps = {
  text: SafeText;
  tone?: ViewTone;
  bold?: boolean;
  dim?: boolean;
  /** `truncate` keeps the text to one row, cut with `…`; `wrap` (the default) lets it take rows. */
  wrap?: 'wrap' | 'truncate';
};
