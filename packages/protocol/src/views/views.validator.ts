import { z } from 'zod';
import { MAX_CHANNEL_ENTRY_CHARS } from '../channel/channel.constants.js';
import { jsonBytes } from '../extension/extension.utils.js';
import {
  extensionNameSchema,
  extensionQualifiedNameSchema,
  jsonValueSchema,
} from '../extension/extension.validator.js';
import { SINGLE_LINE_PATTERN } from '../node/node.constants.js';
import { nodeIdSchema } from '../node/node.validator.js';
import { MAX_VIEW_BYTES } from '../view/component.constants.js';
import { isRecord } from '../view/view-bounds.utils.js';
import { componentSchema } from '../view/view-component.validator.js';
import { logSchema } from '../view/view-content.validator.js';
import { tableSchema } from '../view/view-table.validator.js';
import { validateView } from '../view/view-validate.utils.js';
import type { ViewIssue } from '../view/view.types.js';
import { componentIdSchema, viewKeySchema } from '../view/view.validator.js';
import {
  MAX_APPEND_ITEMS,
  MAX_NOTIFICATION_TTL_MS,
  MAX_VIEW_TITLE_CHARS,
  MIN_NOTIFICATION_TTL_MS,
  TITLED_VIEW_SURFACES,
  VIEW_SURFACES,
} from './views.constants.js';
import { isDataWithinBounds } from './views.utils.js';

/** A table row and a log line, as the components they are appended to hold them. */
const rowSchema = tableSchema.shape.rows.element;
const logLineSchema = logSchema.shape.lines.unwrap().element;

/** The catalogue's `major.minor`: what a views channel's `opened` entry says it was written with. */
export const catalogueVersionSchema = z.strictObject({
  major: z.int().nonnegative(),
  minor: z.int().nonnegative(),
});

/** Who may change a view: the extension that owns it, or the harness itself (its presenters). */
export const viewOwnerSchema = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('extension'), extension: extensionNameSchema }),
  z.strictObject({ by: z.literal('harness') }),
]);

/**
 * Reports each issue of a view as a zod issue: its code as the message and its path below the
 * value checked (`validateView` names the root `root`, which is the value itself here), never a
 * value.
 */
function addViewIssues(params: {
  context: z.RefinementCtx;
  issues: ViewIssue[];
  prefix?: string[];
}) {
  const { context, issues, prefix = [] } = params;

  for (const { path, code } of issues) {
    const below = path.split('.').slice(1);

    context.addIssue({ code: 'custom', message: code, path: [...prefix, ...below] });
  }
}

/**
 * A view's root, or a subtree that replaces a part of it: a catalogue component within the view
 * bounds. `validateView` runs first (it walks the untrusted value without recursion and checks
 * size, depth and count), and only a value within them reaches the recursive component schema, so
 * a hostile tree can never overflow the stack of a parse.
 */
export const viewRootSchema = z
  .unknown()
  .superRefine((value, context) => addViewIssues({ context, issues: validateView(value) }))
  .pipe(componentSchema);

/**
 * What an `append` adds: components, table rows or log lines. Each component is checked against
 * the view bounds first, and the whole stays within a view's size, before the schemas that
 * recurse run on it.
 */
const appendItemsSchema = z
  .unknown()
  .superRefine((value, context) => {
    if (!Array.isArray(value)) return;

    if (jsonBytes(value) > MAX_VIEW_BYTES) {
      context.addIssue({ code: 'custom', message: 'too_big', path: [] });

      return;
    }

    value.forEach((item: unknown, index) => {
      if (isRecord(item) && typeof item.type === 'string') {
        addViewIssues({ context, issues: validateView(item), prefix: [String(index)] });
      }
    });
  })
  .pipe(
    z.union([
      z.array(componentSchema).min(1).max(MAX_APPEND_ITEMS),
      z.array(rowSchema).min(1).max(MAX_APPEND_ITEMS),
      z.array(logLineSchema).min(1).max(MAX_APPEND_ITEMS),
    ]),
  );

/**
 * One change to a view, addressed by a component's id: `replace` swaps a component for another,
 * `append` adds to a container's children or items, a table's rows or a log's lines, and `remove`
 * takes a component out of a list or a row out of a table.
 */
export const viewPatchOpSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('replace'), id: componentIdSchema, with: viewRootSchema }),
  z.strictObject({ op: z.literal('append'), id: componentIdSchema, items: appendItemsSchema }),
  z.strictObject({ op: z.literal('remove'), id: componentIdSchema }),
]);

/** What a view is, apart from its content: who owns it, which one it is and where it goes. */
export const viewHeaderShape = {
  owner: viewOwnerSchema,
  key: viewKeySchema,
  /** For an override and for an installer's listing. */
  kind: extensionQualifiedNameSchema.exactOptional(),
  surface: z.enum(VIEW_SURFACES),
  /** Draw with this node's card. */
  anchor: z.strictObject({ node: nodeIdSchema }).exactOptional(),
  /** One line; required for a panel and a notification. */
  title: z.string().min(1).max(MAX_VIEW_TITLE_CHARS).regex(SINGLE_LINE_PATTERN).exactOptional(),
  /** How long a notification stays, in milliseconds. */
  ttl: z.int().min(MIN_NOTIFICATION_TTL_MS).max(MAX_NOTIFICATION_TTL_MS).exactOptional(),
  /** For an override only; never needed to draw the view. */
  data: z
    .unknown()
    .superRefine((data, context) => {
      if (!isDataWithinBounds(data)) context.addIssue({ code: 'custom', message: 'too_big' });
    })
    .pipe(jsonValueSchema)
    .exactOptional(),
};

/** What ties a header's fields together: a panel and a notification are titled, and only a notification has a ttl. */
export function holdsHeaderRules(header: {
  surface: (typeof VIEW_SURFACES)[number];
  title?: string | undefined;
  ttl?: number | undefined;
}): boolean {
  const needsTitle = (TITLED_VIEW_SURFACES as readonly string[]).includes(header.surface);

  return (
    (!needsTitle || header.title !== undefined) &&
    (header.ttl === undefined || header.surface === 'notification')
  );
}

/** Whether `entry` fits the most a channel may store of one: its JSON is at most `MAX_CHANNEL_ENTRY_CHARS`. */
export function fitsChannelEntry(entry: unknown): boolean {
  // A refinement still runs on an entry whose root was refused, and a root nested deeper than the
  // stack allows must not throw out of the parse: it has no size (`jsonBytes`), so it does not fit.
  // Bytes are never fewer than characters, so a finite size means the stringify below succeeds.
  if (!Number.isFinite(jsonBytes(entry))) return false;

  return JSON.stringify(entry).length <= MAX_CHANNEL_ENTRY_CHARS;
}
