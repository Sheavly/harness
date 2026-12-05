import { z } from 'zod';
import {
  COLUMN_ALIGNS,
  COLUMN_FORMATS,
  MAX_COLUMN_LABEL_CHARS,
  MAX_ROW_ACTIONS,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  SORT_DIRECTIONS,
} from './component.constants.js';
import { leafComponentSchema } from './view-content.validator.js';
import { buttonSchema } from './view-interaction.validator.js';
import {
  actionRefSchema,
  baseShape,
  componentIdSchema,
  fieldNameSchema,
  inlineSchema,
  runsSchema,
} from './view.validator.js';
import { MAX_INLINE_TEXT_CHARS } from './view.constants.js';

/** A cell: a scalar, runs, or a core component with no children (text, progress, link). */
const cellSchema = z.union([
  z.string().max(MAX_INLINE_TEXT_CHARS),
  z.number(),
  z.boolean(),
  z.null(),
  runsSchema,
  leafComponentSchema,
]);

const columnSchema = z.strictObject({
  key: fieldNameSchema,
  label: z.string().min(1).max(MAX_COLUMN_LABEL_CHARS),
  align: z.enum(COLUMN_ALIGNS).exactOptional(),
  format: z.enum(COLUMN_FORMATS).exactOptional(),
  /** Lower priority hides first when the surface is narrow. */
  priority: z.literal([1, 2, 3]).exactOptional(),
  sortable: z.boolean().exactOptional(),
});

const rowSchema = z.strictObject({
  id: componentIdSchema,
  cells: z.record(fieldNameSchema, cellSchema),
  actions: z.array(buttonSchema).max(MAX_ROW_ACTIONS).exactOptional(),
});

const pagingSchema = z.strictObject({
  total: z.int().min(0).exactOptional(),
  next: actionRefSchema.exactOptional(),
  prev: actionRefSchema.exactOptional(),
  sortAction: actionRefSchema.exactOptional(),
});

/**
 * A table. Column keys are unique, `sort.by` and every cell key name a column, so a UI never
 * meets a cell it has no column for. Row ids share the view's one id space (the bounds walk
 * checks that they are unique).
 */
export const tableSchema = z
  .strictObject({
    ...baseShape,
    type: z.literal('table'),
    caption: inlineSchema.exactOptional(),
    columns: z.array(columnSchema).max(MAX_TABLE_COLUMNS),
    rows: z.array(rowSchema).max(MAX_TABLE_ROWS),
    sort: z.strictObject({ by: fieldNameSchema, dir: z.enum(SORT_DIRECTIONS) }).exactOptional(),
    paging: pagingSchema.exactOptional(),
    empty: inlineSchema.exactOptional(),
  })
  .superRefine((table, context) => {
    const keys = new Set(table.columns.map(({ key }) => key));

    if (keys.size !== table.columns.length) {
      context.addIssue({
        code: 'custom',
        message: 'column keys must be unique',
        path: ['columns'],
      });
    }

    if (table.sort && !keys.has(table.sort.by)) {
      context.addIssue({
        code: 'custom',
        message: 'sort.by must name a column',
        path: ['sort', 'by'],
      });
    }

    table.rows.forEach((row, index) => {
      if (Object.keys(row.cells).some((key) => !keys.has(key))) {
        context.addIssue({
          code: 'custom',
          message: 'every cell must name a column',
          path: ['rows', index, 'cells'],
        });
      }
    });
  });
