import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import { TITLED_VIEW_SURFACES } from '@sheavly/protocol/views/views.constants';
import type { ViewHeader } from '@sheavly/protocol/views/views.types';
import { viewHeaderShape } from '@sheavly/protocol/views/views.validator';
import { z } from 'zod';
import { PLAIN_FIELD_NAME, PUT_FIELD_NAMES } from './ui.constants.js';
import type { UiIssue, UiPolicy } from './ui.types.js';

/** What the host takes of a put's own fields, apart from the view: the protocol's header, minus the owner and `data`. */
const putFieldsSchema = z.strictObject({
  key: viewHeaderShape.key,
  kind: viewHeaderShape.kind,
  surface: viewHeaderShape.surface,
  anchor: viewHeaderShape.anchor,
  title: viewHeaderShape.title,
  ttl: viewHeaderShape.ttl,
});

/** Where a zod issue of the fields is: the field's name, which is the host's own, never a value. */
function pathOf(issue: z.core.$ZodIssue): string {
  const [field] = issue.path;

  return typeof field === 'string' ? field : '';
}

/**
 * The members of `params` that `allowed` does not name, as `invalid_type` issues: at the member's
 * name when that is a short plain identifier, else at `root`. Never the member's value.
 */
export function unknownFieldIssues(params: {
  params: Record<string, unknown>;
  allowed: readonly string[];
}): UiIssue[] {
  return Object.keys(params.params)
    .filter((name) => !params.allowed.includes(name))
    .map((name) => ({
      path: PLAIN_FIELD_NAME.test(name) ? name : 'root',
      code: 'invalid_type' as const,
    }));
}

/** The fields of a put the author wrote, each read once: what is checked is what is sent. */
function readFields(params: Record<string, unknown>): Record<string, unknown> {
  const { key, kind, surface, anchor, title, ttl } = params;

  return {
    key,
    surface,
    ...(kind !== undefined && { kind }),
    ...(anchor !== undefined && { anchor }),
    ...(title !== undefined && { title }),
    ...(ttl !== undefined && { ttl }),
  };
}

/** What the surface asks of the title and the ttl, as `surface_constraint` issues: a panel and a notification are titled, only a notification expires. */
function surfaceIssues(header: ViewHeader): UiIssue[] {
  const needsTitle = (TITLED_VIEW_SURFACES as readonly string[]).includes(header.surface);

  return [
    ...(needsTitle && header.title === undefined
      ? [{ path: 'title', code: 'surface_constraint' as const }]
      : []),
    ...(header.ttl === undefined || header.surface === 'notification'
      ? []
      : [{ path: 'ttl', code: 'surface_constraint' as const }]),
  ];
}

/** The kind and the surface of a put against what the manifest declares. */
function declaredIssues(params: { header: ViewHeader; policy: UiPolicy }): UiIssue[] {
  const { header, policy } = params;

  return [
    ...(header.kind === undefined || policy.kinds.has(header.kind)
      ? []
      : [{ path: 'kind', code: 'undeclared_view_kind' as const }]),
    ...(policy.surfaces.has(header.surface)
      ? []
      : [{ path: 'surface', code: 'undeclared_surface' as const }]),
  ];
}

/**
 * The header of a view an extension puts: its key, kind, surface, anchor, title and ttl read from
 * `params` once, checked with the protocol's own header schema (a key's charset and length, a
 * kind's shape, a one-line title of at most 120 characters, a ttl of 1 to 60 seconds, a node id),
 * then against the manifest (a declared kind, a declared surface) and what the surface asks of the
 * title and the ttl. A member of `put` that is not one of those or `view` (an `owner`, a typo) is
 * refused. The owner is the extension's own name, never anything `params` holds. Answers
 * the header, or the issues (paths are field names, codes never carry a value); `params` that are
 * not an object are refused whole.
 */
export function checkedHeader(params: {
  put: unknown;
  policy: UiPolicy;
}): { ok: true; header: ViewHeader } | { ok: false; issues: UiIssue[] } {
  const { put, policy } = params;

  if (!isRecord(put)) return { ok: false, issues: [{ path: '', code: 'invalid_type' }] };

  const strays = unknownFieldIssues({ params: put, allowed: PUT_FIELD_NAMES });

  if (strays.length > 0) return { ok: false, issues: strays };

  const parsed = putFieldsSchema.safeParse(readFields(put));

  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        path: pathOf(issue),
        code: issue.code === 'too_big' || issue.code === 'too_small' ? 'too_big' : 'invalid_type',
      })),
    };
  }

  const header: ViewHeader = {
    ...parsed.data,
    owner: { by: 'extension', extension: policy.extension },
  };
  const issues = [...declaredIssues({ header, policy }), ...surfaceIssues(header)];

  return issues.length > 0 ? { ok: false, issues } : { ok: true, header };
}
