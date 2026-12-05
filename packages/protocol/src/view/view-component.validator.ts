import { z } from 'zod';
import {
  COLLAPSIBLE_STATES,
  MAX_LIST_ITEMS,
  MAX_SECTION_ACTIONS,
  MAX_STACK_CHILDREN,
  STACK_GAPS,
} from './component.constants.js';
import {
  codeSchema,
  dividerSchema,
  imageSchema,
  kvSchema,
  linkSchema,
  logSchema,
  progressSchema,
  textSchema,
} from './view-content.validator.js';
import {
  buttonSchema,
  choiceSchema,
  confirmSchema,
  formSchema,
} from './view-interaction.validator.js';
import { tableSchema } from './view-table.validator.js';
import type { ViewComponent } from './view.types.js';
import { baseShape, inlineSchema } from './view.validator.js';

/**
 * What the three containers hold apart from their children. Kept apart so `ViewComponent` can be
 * written as these shapes plus the recursive part without the type referring to itself through
 * a schema.
 */
export const stackBaseSchema = z.strictObject({
  ...baseShape,
  type: z.literal('stack'),
  gap: z.enum(STACK_GAPS).exactOptional(),
});

export const sectionBaseSchema = z.strictObject({
  ...baseShape,
  type: z.literal('section'),
  title: inlineSchema,
  level: z.literal([1, 2, 3]).exactOptional(),
  collapsible: z.enum(COLLAPSIBLE_STATES).exactOptional(),
  actions: z.array(buttonSchema).max(MAX_SECTION_ACTIONS).exactOptional(),
});

export const listBaseSchema = z.strictObject({
  ...baseShape,
  type: z.literal('list'),
  ordered: z.boolean().exactOptional(),
});

export const stackSchema = z.strictObject({
  ...stackBaseSchema.shape,
  get children() {
    return z.array(componentSchema).max(MAX_STACK_CHILDREN);
  },
});

export const sectionSchema = z.strictObject({
  ...sectionBaseSchema.shape,
  get children() {
    return z.array(componentSchema).max(MAX_STACK_CHILDREN);
  },
});

export const listSchema = z.strictObject({
  ...listBaseSchema.shape,
  get items() {
    return z.array(componentSchema).max(MAX_LIST_ITEMS);
  },
});

/**
 * Any core component: what a view's `root` is. The wire shape: strict objects, discriminated on
 * `type`. The three containers refer back to the union through a getter, so this recursion
 * does NOT enforce the bounds (depth, count, size): `validateView` walks the tree iteratively
 * first, so a hostile tree never reaches a recursive parse. Nothing authoring-only is here: no
 * `markdown`, no `diff`, and a `log` takes run lines only.
 */
export const componentSchema: z.ZodType<ViewComponent> = z.discriminatedUnion('type', [
  stackSchema,
  sectionSchema,
  dividerSchema,
  textSchema,
  codeSchema,
  listSchema,
  tableSchema,
  kvSchema,
  progressSchema,
  linkSchema,
  imageSchema,
  logSchema,
  buttonSchema,
  formSchema,
  choiceSchema,
  confirmSchema,
]);
