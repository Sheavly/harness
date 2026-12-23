import type { z } from 'zod';
import type {
  CATALOGUE_STATUSES,
  CORE_COMPONENT_TYPES,
  VIEW_ISSUE_CODES,
  WIRE_EXTENDED_COMPONENT_TYPES,
} from './component.constants.js';
import type { fieldSchema, optionSchema } from './field.validator.js';
import type {
  codeSchema,
  dividerSchema,
  imageSchema,
  kvSchema,
  linkSchema,
  logSchema,
  progressSchema,
  textSchema,
} from './view-content.validator.js';
import type {
  listBaseSchema,
  sectionBaseSchema,
  stackBaseSchema,
} from './view-component.validator.js';
import type {
  buttonSchema,
  choiceSchema,
  confirmSchema,
  formSchema,
} from './view-interaction.validator.js';
import type { tableSchema } from './view-table.validator.js';
import type {
  componentIdSchema,
  inlineSchema,
  linkTargetSchema,
  runSchema,
  textRefSchema,
  toneSchema,
} from './view.validator.js';

/** A component's id, unique within one view. */
export type ComponentId = z.infer<typeof componentIdSchema>;
export type ViewTone = z.infer<typeof toneSchema>;
export type ViewRun = z.infer<typeof runSchema>;
export type ViewInline = z.infer<typeof inlineSchema>;
export type ViewLinkTarget = z.infer<typeof linkTargetSchema>;
export type ViewTextRef = z.infer<typeof textRefSchema>;
export type ViewOption = z.infer<typeof optionSchema>;
export type ViewField = z.infer<typeof fieldSchema>;

/**
 * Any core component. The containers are their schema's other props plus children that are
 * components again: the one place a type is spelled out around a schema, because a recursive
 * schema cannot be inferred.
 *
 * It is the type of what a UI draws, which is core only. A tree READ from the wire
 * (`componentSchema`, a held view's `root`) may also hold an opaque node (`opaqueComponentSchema`:
 * `type`, `id`, `alt`, `fallback`, `children`) where a container (or the root) holds components;
 * the type does not say so, to keep every `switch` on
 * `type` exhaustive over the 16. Code that reads such a tree goes through `resolveCore` or
 * `viewText`, which degrade the opaque node, and never narrows a child by `type` alone.
 */
export type ViewComponent =
  | (z.infer<typeof stackBaseSchema> & { children: ViewComponent[] })
  | (z.infer<typeof sectionBaseSchema> & { children: ViewComponent[] })
  | (z.infer<typeof listBaseSchema> & { items: ViewComponent[] })
  | z.infer<typeof dividerSchema>
  | z.infer<typeof textSchema>
  | z.infer<typeof codeSchema>
  | z.infer<typeof tableSchema>
  | z.infer<typeof kvSchema>
  | z.infer<typeof progressSchema>
  | z.infer<typeof linkSchema>
  | z.infer<typeof imageSchema>
  | z.infer<typeof logSchema>
  | z.infer<typeof buttonSchema>
  | z.infer<typeof formSchema>
  | z.infer<typeof choiceSchema>
  | z.infer<typeof confirmSchema>;

/** The component of one `type`, for code that handles one case. */
export type ViewComponentOf<T extends ViewComponent['type']> = Extract<ViewComponent, { type: T }>;

export type CoreComponentType = (typeof CORE_COMPONENT_TYPES)[number];

export type CatalogueStatus = (typeof CATALOGUE_STATUSES)[number];

/** The catalogue's `major.minor`: `major` only for a breaking change, `minor` for additive growth. */
export type CatalogueVersion = { major: number; minor: number };

export type WireExtendedComponentType = (typeof WIRE_EXTENDED_COMPONENT_TYPES)[number];

/** A component the catalogue lists: a core one, or an extended one with a schema on the wire. */
export type CatalogueComponentType = CoreComponentType | WireExtendedComponentType;

/** One row of `CATALOGUE`: what a component is, how mature, since which version, and its schema. */
export type CatalogueEntry = {
  type: CatalogueComponentType;
  tier: 'core' | 'extended';
  status: CatalogueStatus;
  since: string;
  schema: z.ZodType;
};

/**
 * One release of the catalogue: its version, a fingerprint of what the version defines (the
 * view schemas, the `viewText` fixtures and the SGR fixtures) and what changed, in a sentence.
 */
export type CatalogueChangelogEntry = {
  version: CatalogueVersion;
  fingerprint: string;
  summary: string;
};

/** Where a view is wrong and why: a path of component ids and indexes, and a code. Never a value. */
export type ViewIssueCode = (typeof VIEW_ISSUE_CODES)[number];
export type ViewIssue = { path: string; code: ViewIssueCode };
