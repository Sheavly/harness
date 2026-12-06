import type { z } from 'zod';
import { MAX_VIEW_ISSUES, VIEW_ISSUE_CODES } from '@sheavly/protocol/view/component.constants';
import { COMPONENT_ID_PATTERN, FIELD_NAME_PATTERN } from '@sheavly/protocol/view/view.constants';
import { validateView } from '@sheavly/protocol/view/view-validate.utils';
import type { ViewIssue } from '@sheavly/protocol/view/view.types';
import {
  viewPatchEntrySchema,
  viewPutEntrySchema,
} from '@sheavly/protocol/views/views-channel.validator';
import { ENTRY_FITS_ISSUE } from '@sheavly/protocol/views/views.constants';
import {
  applyViewEntry,
  fitsViewPutAdmission,
  headerOf,
} from '@sheavly/protocol/views/views.utils';
import type {
  CheckedPatch,
  CheckedPut,
  ViewPatchRequest,
  ViewPutRequest,
  ViewsRefusal,
} from './views.types.js';
import { CHECKED_STAMP } from './views.constants.js';
import { patchBody, putBody, stampedEntry } from './views-entries.utils.js';

/** A path segment a refusal may name: an index, an id or a field name, never any other text. */
function segmentOf(segment: PropertyKey): string {
  if (typeof segment === 'number') return String(segment);

  const text = String(segment);

  return COMPONENT_ID_PATTERN.test(text) || FIELD_NAME_PATTERN.test(text) ? text : '_';
}

/** The bound an issue of a failed parse broke: a view issue's own code, a size, or a wrong shape. */
function codeOf(issue: z.core.$ZodIssue): ViewIssue['code'] {
  const known = VIEW_ISSUE_CODES.find((code) => code === issue.message);
  const isSize = issue.code === 'too_big' || issue.message === ENTRY_FITS_ISSUE.error;

  return known ?? (isSize ? 'too_big' : 'invalid_type');
}

/**
 * What a failed parse says, as the bound each issue broke and where, each once: codes and paths,
 * no value.
 */
function issuesOf(error: z.ZodError): ViewIssue[] {
  const issues = error.issues.map((issue): ViewIssue => ({
    path: issue.path.map(segmentOf).join('.'),
    code: codeOf(issue),
  }));
  const once = issues.filter(
    (issue, index) =>
      issues.findIndex(({ path, code }) => path === issue.path && code === issue.code) === index,
  );

  return once.slice(0, MAX_VIEW_ISSUES);
}

/**
 * The refusal of a view too large to be written whole (`fitsViewPutAdmission`): `too_big` at the
 * root. The data is at most 16 KiB, so it never is the part that makes a view pass the cap alone.
 */
function tooBig(): { ok: false; refusal: ViewsRefusal } {
  return {
    ok: false,
    refusal: { code: 'invalid_view', path: '', issues: [{ path: 'root', code: 'too_big' }] },
  };
}

const invalid = (error: z.ZodError): { ok: false; refusal: ViewsRefusal } => ({
  ok: false,
  refusal: { code: 'invalid_view', path: '', issues: issuesOf(error) },
});

/**
 * The refusal of the components a writer supplies when one holds a type this version does not
 * know, or nothing when none does. The channel's schemas keep such a component, for a reader
 * that is older than the writer; here the writer is this version, so one is a mistake and is
 * refused. It is checked on what the writer brings, never on the untouched rest of a held view,
 * which may hold an opaque node a newer writer put there.
 */
function refuseUnknownTypes(
  components: readonly unknown[],
): { ok: false; refusal: ViewsRefusal } | undefined {
  const issues = components
    .flatMap((component) => validateView(component))
    .slice(0, MAX_VIEW_ISSUES);

  return issues.length > 0
    ? { ok: false, refusal: { code: 'invalid_view', path: '', issues } }
    : undefined;
}

/**
 * The components a patch brings: what a `replace` puts in and each component an `append` adds (a
 * table row or a log line is not one: its cells are core-only, which the channel's schema holds).
 */
function suppliedComponents(ops: CheckedPatch['ops']): unknown[] {
  return ops.flatMap((op): unknown[] => {
    if (op.op === 'replace') return [op.with];

    if (op.op === 'append') {
      return (op.items as readonly unknown[]).filter(
        (item) => typeof item === 'object' && item !== null && 'type' in item,
      );
    }

    return [];
  });
}

/**
 * Checks a put against the channel's contract, as a reader would, before anything is written: the
 * header's rules, the root's catalogue schema and bounds, and that the entry fits what a channel
 * stores. `rev` is the revision it would be written with.
 */
export function checkPut(params: {
  request: ViewPutRequest;
  rev: number;
}): { ok: true; checked: CheckedPut } | { ok: false; refusal: ViewsRefusal } {
  const { request, rev } = params;
  const { root, ...header } = request;
  const body = { ...putBody({ header, rev, root }), order: 0 };
  const parsed = viewPutEntrySchema.safeParse(stampedEntry({ stamp: CHECKED_STAMP, body }));

  if (!parsed.success) return invalid(parsed.error);

  const unknownType = refuseUnknownTypes([parsed.data.root]);

  if (unknownType) return unknownType;

  const checked = { header: headerOf(parsed.data), root: parsed.data.root };

  if (!fitsViewPutAdmission(checked)) return tooBig();

  return { ok: true, checked };
}

/**
 * Checks a patch against the channel's contract and then against the view it changes, as a
 * reader's fold would, before anything is written: the operations' shape, that each names a
 * component that is there, and that the result still holds every bound of a view. The result is
 * what the view becomes.
 */
export function checkPatch(params: {
  request: ViewPatchRequest;
  held: CheckedPut & { rev: number };
}): { ok: true; checked: CheckedPatch } | { ok: false; refusal: ViewsRefusal } {
  const { request, held } = params;
  const body = patchBody({ header: held.header, rev: held.rev + 1, ops: request.ops });
  const parsed = viewPatchEntrySchema.safeParse(stampedEntry({ stamp: CHECKED_STAMP, body }));

  if (!parsed.success) return invalid(parsed.error);

  const record = { ...held.header, rev: held.rev, root: held.root, placedAt: 0 };
  const folded = applyViewEntry({ views: { views: [record] }, entry: parsed.data });

  if (!folded.ok) {
    const { code, path, issues } = folded.refusal;

    return { ok: false, refusal: { code, path, ...(issues && { issues }) } };
  }

  const changed = folded.views.views[0];

  if (!changed) return { ok: false, refusal: { code: 'unknown_view', path: 'key' } };

  const unknownType = refuseUnknownTypes(suppliedComponents(parsed.data.ops));

  if (unknownType) return unknownType;

  // The merge of patches may be written as a put, so the view it makes must fit as one.
  if (!fitsViewPutAdmission({ header: held.header, root: changed.root })) return tooBig();

  return { ok: true, checked: { ops: parsed.data.ops, root: changed.root } };
}
