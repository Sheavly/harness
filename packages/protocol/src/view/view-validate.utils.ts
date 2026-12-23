import type { z } from 'zod';
import { jsonBytes } from '../extension/extension.utils.js';
import { MAX_VIEW_BYTES, MAX_VIEW_ISSUES, UNKNOWN_COMPONENT_CODE } from './component.constants.js';
import {
  findForbiddenKeys,
  isRecord,
  isWireComponentType,
  pathId,
  pathKey,
  walkTree,
} from './view-bounds.utils.js';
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

/** The value of `root` at `segments`, or undefined where there is none. */
function valueAt(params: { root: unknown; segments: readonly PropertyKey[] }): unknown {
  let current: unknown = params.root;

  for (const segment of params.segments) {
    if (Array.isArray(current) && typeof segment === 'number') current = current[segment];
    else if (isRecord(current)) current = current[String(segment)];
    else return undefined;
  }

  return current;
}

/**
 * What a schema failure is called: a cap is `too_big`, everything else a wrong shape. A component
 * is a union of the core ones and an opaque one, whose own failure is reported instead of the
 * union's: the core branch's for a core `type`, the opaque branch's for any other.
 */
function issuesOf(params: { root: unknown; issue: z.core.$ZodIssue }): ViewIssue[] {
  const { root, issue } = params;
  const path = pathOfSegments({ root, segments: issue.path });

  if (issue.code !== 'invalid_union') {
    return [{ path, code: issue.code === 'too_big' ? 'too_big' : 'invalid_type' }];
  }

  const node = valueAt({ root, segments: issue.path });
  const isKnown = isRecord(node) && isWireComponentType(node.type);
  const branch = issue.errors[isKnown ? 0 : 1] ?? [];

  if (branch.length === 0) return [{ path, code: 'invalid_type' }];

  // A branch's issues are relative to the union's own value.
  return branch.flatMap((inner) =>
    issuesOf({ root, issue: { ...inner, path: [...issue.path, ...inner.path] } }),
  );
}

/**
 * Whether a bounds walk left part of the tree unread, so the recursive schema must not run on it:
 * a tree too deep or too big, and a node the walk refused (an unknown or malformed type), below
 * which it does not go. A walk cut short by its issue cap left unread nodes as well.
 */
function leftUnread(walked: readonly ViewIssue[]): boolean {
  return (
    walked.length >= MAX_VIEW_ISSUES ||
    walked.some(({ code }) =>
      ['too_deep', 'too_many_components', UNKNOWN_COMPONENT_CODE, 'invalid_type'].includes(code),
    )
  );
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

function validateTree(params: { root: unknown; keepUnknown: boolean }): ViewIssue[] {
  const { root, keepUnknown } = params;

  if (jsonBytes(root) > MAX_VIEW_BYTES) return [{ path: 'root', code: 'too_big' }];

  const forbidden = findForbiddenKeys(root);

  if (forbidden.length > 0) return forbidden;

  const walked = walkTree({ root, keepUnknown });

  // The schema recurses through everything it is given, so it only ever sees a tree the walk read
  // whole; a refused tree is refused with the walk's issues alone.
  if (leftUnread(walked)) return walked;

  const parsed = componentSchema.safeParse(root);
  const schemaIssues = parsed.success
    ? []
    : parsed.error.issues.flatMap((issue) => issuesOf({ root, issue }));

  return dedupe([...walked, ...schemaIssues]).slice(0, MAX_VIEW_ISSUES);
}

/**
 * Validates a view an author writes against the wire contract and the bounds of the spec:
 * serialized size first (a cyclic value is too big), then a view that holds `__proto__` as an own
 * key anywhere is refused, then the one iterative walk, and only when the tree is within depth
 * and count the schema. A component of a type this version does not know is refused
 * (`unknown_component`): at the writer it is a mistake. At most `MAX_VIEW_ISSUES` issues, in
 * document order; paths and codes only, never a value. An empty list means the view is valid.
 */
export function validateView(root: unknown): ViewIssue[] {
  return validateTree({ root, keepUnknown: false });
}

/**
 * `validateView` for a view read from the wire (a put, a patch, a held view): the same order and
 * bounds, but a component of an unknown type, where a container holds components, is kept as an
 * opaque node (`opaqueComponentSchema`) for the runtime to degrade, so a newer writer's view is
 * not lost. An unknown type that is not a well-formed type name, or that stands where only a
 * core component fits (a table cell, a `kv` value, an action, a `confirm`'s child), is still refused.
 */
export function validateWireView(root: unknown): ViewIssue[] {
  return validateTree({ root, keepUnknown: true });
}
