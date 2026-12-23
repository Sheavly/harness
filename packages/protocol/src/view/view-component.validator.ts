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
import { isWireComponentType } from './view-bounds.utils.js';
import { mediaSchema } from './view-media.validator.js';
import { tableSchema } from './view-table.validator.js';
import { COMPONENT_TYPE_PATTERN } from './view.constants.js';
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

/** The core components: strict objects, discriminated on `type`, so a malformed one names its own field. */
export const coreComponentSchema = z.discriminatedUnion('type', [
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

/**
 * Every component with a schema on the wire: the core ones and the wire extended ones (`media`).
 * Only where a container holds components of any type: a place that takes a core component keeps
 * its own union.
 */
const wireComponentSchema = z.discriminatedUnion('type', [
  ...coreComponentSchema.options,
  mediaSchema,
]);

/**
 * A component of a type this version does not know, kept as an opaque node so the view holding it
 * is kept too and a runtime degrades it (`resolveCore`: its `fallback`, else its `alt`, else a
 * marker, never its children). It holds only what that needs: `type`, `id`, `alt`, `fallback` and
 * `children` (components, so an id inside is still addressable by a patch). Every other prop is
 * DROPPED by the parse, never carried: a future component's props are not this version's data.
 * The type is checked first, in a step of its own, so a core component that fails its own schema
 * stops there instead of being read again, with its whole subtree, as an unknown one.
 */
export const opaqueComponentTypeSchema = z.looseObject({
  type: z
    .string()
    .regex(COMPONENT_TYPE_PATTERN)
    .refine((type) => !isWireComponentType(type), { message: 'must not be a known type' }),
});

const opaqueComponentSchema = opaqueComponentTypeSchema.pipe(
  z.object({
    type: z.string(),
    ...baseShape,
    get children() {
      return z.array(componentSchema).max(MAX_STACK_CHILDREN).exactOptional();
    },
    get fallback() {
      return componentSchema.exactOptional();
    },
  }),
);

/**
 * What a view's `root` is, and what any container holds as a child: a core component or an opaque
 * one of a type this version does not know. The three containers and the opaque node refer back
 * to the union through a getter, so this recursion does NOT enforce the bounds (depth, count,
 * size): `validateView` walks the tree iteratively first, so a hostile tree never reaches a
 * recursive parse. Nothing authoring-only is here: no `markdown`, no `diff`, and a `log` takes run
 * lines only. The inferred type is the core one: see `ViewComponent` for what a tree read from the
 * wire may also hold.
 */
export const componentSchema = z.union([
  wireComponentSchema,
  opaqueComponentSchema,
]) as unknown as z.ZodType<ViewComponent>;
