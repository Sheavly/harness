import type { z } from 'zod';
import { jsonBytes } from '../extension/extension.utils.js';
import { MAX_VIEW_BYTES, MAX_VIEW_ISSUES } from './component.constants.js';
import { findForbiddenKeys, isRecord, pathId, pathKey, walkView } from './view-bounds.utils.js';
import { componentSchema } from './view-component.validator.js';
import type { ViewIssue } from './view.types.js';

/**
 * The path of a schema issue, in the terms an author reads: `root.children.2.rows.r17.cells.status`.
 * A table row is named by its id when it has a well-formed one; any other name is replaced by `_`
 * and no value is ever copied into a path.
 */
function pathOfSegments(params: { root: unknown; segments: readonly PropertyKey[] }): string {
  const { root, segments } = params;
  const parts = ['root'];
  let current: unknown = root;
  let previous: PropertyKey | undefined;

  for (const segment of segments) {
    const parent: unknown = current;

    if (typeof segment === 'number') {
      const item: unknown = Array.isArray(parent) ? parent[segment] : undefined;
      const rowId = previous === 'rows' && isRecord(item) ? pathId(item.id) : undefined;

      parts.push(rowId ?? String(segment));
      current = item;
    } else {
      parts.push(pathKey(String(segment)));
      current = isRecord(parent) ? parent[String(segment)] : undefined;
    }

    previous = segment;
  }

  return parts.join('.');
}

/** What a schema failure is called: a cap is `too_big`, everything else a wrong shape. */
function issueOf(params: { root: unknown; issue: z.core.$ZodIssue }): ViewIssue {
  const { root, issue } = params;

  return {
    path: pathOfSegments({ root, segments: issue.path }),
    code: issue.code === 'too_big' ? 'too_big' : 'invalid_type',
  };
}

/** The issues of a bounds walk that mean the tree is too big to be parsed at all. */
function isStructural(issue: ViewIssue): boolean {
  return issue.code === 'too_deep' || issue.code === 'too_many_components';
}

function dedupe(issues: readonly ViewIssue[]): ViewIssue[] {
  const seen = new Set<string>();

  return issues.filter((issue) => {
    const key = `${issue.code}@${issue.path}`;

    if (seen.has(key)) return false;

    seen.add(key);

    return true;
  });
}

/**
 * Validates a view's root against the wire contract and the bounds of the spec: serialized size
 * first (a cyclic value is too big), then a view that holds `__proto__` as an own key anywhere is
 * refused, then the one iterative walk, and only when the tree is
 * within depth and count the schema. At most `MAX_VIEW_ISSUES` issues, in document order; paths
 * and codes only, never a value. An empty list means the view is valid.
 */
export function validateView(root: unknown): ViewIssue[] {
  if (jsonBytes(root) > MAX_VIEW_BYTES) return [{ path: 'root', code: 'too_big' }];

  const forbidden = findForbiddenKeys(root);

  if (forbidden.length > 0) return forbidden;

  const walked = walkView(root);

  if (walked.some(isStructural)) return walked;

  const parsed = componentSchema.safeParse(root);
  const schemaIssues = parsed.success
    ? []
    : parsed.error.issues.map((issue) => issueOf({ root, issue }));

  const unknown = walked.filter(({ code }) => code === 'unknown_component');
  // The walk already said which components are unknown; the union's own complaint about the
  // same place is the same fact twice.
  const fresh = schemaIssues.filter(
    ({ path }) =>
      !unknown.some((issue) => path === issue.path || path.startsWith(`${issue.path}.`)),
  );

  return dedupe([...walked, ...fresh]).slice(0, MAX_VIEW_ISSUES);
}
