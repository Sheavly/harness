import type { z } from 'zod';
import { formFromZod } from '../form/form-from-zod.utils.js';
import type { FormFromZodOptions } from '../form/form.types.js';
import type {
  DataRow,
  FormProps,
  FromRowsOptions,
  RowColumn,
  TableProps,
} from './builders.types.js';
import { code, image, kv, link, log, markdown, progress, text } from './content.utils.js';
import { button, choice, confirm, form } from './interaction.utils.js';
import { divider, list, section, stack } from './layout.utils.js';
import { media } from './media.utils.js';
import { table, tableFromRows } from './table.utils.js';

/**
 * The builders, one for each core component, for `media` and for the authoring-only `markdown`: pure functions that return plain JSON (the
 * authoring shape of the component), so a view is a value. Containers take their children as
 * arguments and drop the falsy ones; a button's `action` may be a name alone. Builders write
 * nothing the author did not: no defaults are filled, since a default is the reader's.
 *
 * `ui.table.fromRows` and `ui.form.fromZod` are conveniences over the same shapes. The methods
 * take positional arguments because their callers write them that way (`ui.table.fromRows(rows,
 * columns)`), not a params object.
 */
export const ui = {
  stack,
  section,
  divider,
  text,
  code,
  list,
  kv,
  progress,
  link,
  image,
  log,
  markdown,
  button,
  choice,
  confirm,
  media,
  table: Object.assign((props: TableProps) => table(props), {
    /** A table from plain data rows: see `tableFromRows`. */
    fromRows(rows: readonly DataRow[], columns: readonly RowColumn[], options?: FromRowsOptions) {
      return tableFromRows({ rows, columns, options });
    },
  }),
  form: Object.assign((props: FormProps) => form(props), {
    /** A form from a zod object schema: see `formFromZod`. Throws on a schema outside its subset. */
    fromZod(schema: z.ZodType, options: FormFromZodOptions) {
      return formFromZod({ schema, options });
    },
  }),
};
