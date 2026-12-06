import { MAX_VIEW_ISSUES } from '@sheavly/protocol/view/component.constants';
import { findForbiddenKeys, isRecord, walkView } from '@sheavly/protocol/view/view-bounds.utils';
import { componentSchema } from '@sheavly/protocol/view/view-component.validator';
import { validateView } from '@sheavly/protocol/view/view-validate.utils';
import type { ViewIssue } from '@sheavly/protocol/view/view.types';
import { CONTAINER_CHILD_KEYS, MAX_AUTHORED_BYTES } from './normalise.constants.js';
import type { NormaliseResult, NormaliseRule } from './normalise.types.js';
import { logLinesRule } from './normalise-log.utils.js';
import { issuesAtAuthoredPaths } from './normalise-paths.utils.js';

/**
 * The rules, in the order they run. A new authoring shape (a `markdown`, a `diff`) is a rule
 * added here: the pipeline below does not change.
 */
export function normalisationRules(): readonly NormaliseRule[] {
  return [logLinesRule()];
}

/**
 * The serialized size of what the author wrote, or the issue that says why it has none. A value
 * that cannot be serialized (a cycle, a BigInt, nesting too deep for the stack) is too big. Code
 * of the author's own that throws while the value is read (a getter, a Proxy trap, a `toJSON`)
 * is not JSON data: it is refused as a wrong shape, so that an extension's broken data cannot
 * throw out of the host. The error is not kept: an issue holds no value.
 */
function authoredSize(authored: unknown): number | ViewIssue {
  try {
    return new TextEncoder().encode(JSON.stringify(authored)).length;
  } catch (caughtError) {
    const unserializable = caughtError instanceof TypeError || caughtError instanceof RangeError;

    return { path: 'root', code: unserializable ? 'too_big' : 'invalid_type' };
  }
}

/** What is wrong with an authored view before any rule runs, or nothing. */
function refuseAuthored(authored: unknown): ViewIssue[] {
  const size = authoredSize(authored);

  if (typeof size !== 'number') return [size];

  if (size > MAX_AUTHORED_BYTES) return [{ path: 'root', code: 'too_big' }];

  const forbidden = findForbiddenKeys(authored);

  // The walk bounds depth and count, so the recursion of `normaliseNode` is bounded by it.
  return forbidden.length > 0 ? forbidden : walkView(authored);
}

type Run = {
  rules: readonly NormaliseRule[];
  rewritten: string[];
  issues: ViewIssue[];
};

/** Applies every rule that applies to the node, in order; stops at the first refusal. */
function rewriteNode(params: { node: Record<string, unknown>; path: string; run: Run }) {
  const { path, run } = params;
  let current = params.node;

  for (const rule of run.rules) {
    if (!rule.applies(current)) continue;

    const result = rule.rewrite(current);

    if (!result.ok) {
      run.issues.push(
        ...result.issues.map((issue) => ({
          path: issue.path === '' ? path : `${path}.${issue.path}`,
          code: issue.code,
        })),
      );

      return current;
    }

    current = result.node;
    run.rewritten.push(path);
  }

  return current;
}

/** The node and everything below it, normalised. The caller has bounded the depth. */
function normaliseNode(params: { node: unknown; path: string; run: Run }): unknown {
  const { node, path, run } = params;

  if (!isRecord(node)) return node;

  const current = rewriteNode({ node, path, run });
  const type = current.type;
  const key =
    typeof type === 'string' && Object.hasOwn(CONTAINER_CHILD_KEYS, type)
      ? CONTAINER_CHILD_KEYS[type]
      : undefined;
  const below = key === undefined ? undefined : current[key];

  if (key === undefined || !Array.isArray(below)) return current;

  const children: unknown[] = below;

  return {
    ...current,
    [key]: children.map((child, index) =>
      normaliseNode({ node: child, path: `${path}.${key}.${String(index)}`, run }),
    ),
  };
}

/**
 * Turns an authored view into the wire view, or refuses with issues (a path and a code, never a
 * value). Never throws on JSON data, however hostile (deep, huge, `__proto__` keys), and does not
 * throw on code of the author's that throws while the input is first read (a getter, a Proxy
 * trap, a `toJSON`): that is refused at `root`. A getter that throws only on a later read, or
 * that answers differently each time, is not JSON data and is not covered: its own error
 * propagates.
 *
 * 1. Validate the authored input before anything recurses: its size, `__proto__` keys, then
 *    the bounds walk (depth, components, unique ids, known types).
 * 2. Run the rules (`normalisationRules`), in order, on every component.
 * 3. Re-check the result against the wire (`validateView`: size, depth, count, ids, schema). An
 *    issue found here is reported at the authored component that produced the part it is in.
 *
 * On success the view is a fresh tree that parses with the wire schema: it shares nothing with
 * the input.
 */
export function normaliseView(authored: unknown): NormaliseResult {
  return normaliseWithRules({ authored, rules: normalisationRules() });
}

/**
 * The pipeline of `normaliseView` with the rules given: the extension point a new authoring
 * shape uses, and what a test uses to try a rule that expands a component.
 */
export function normaliseWithRules(params: {
  authored: unknown;
  rules: readonly NormaliseRule[];
}): NormaliseResult {
  const { authored, rules } = params;
  const refused = refuseAuthored(authored);

  if (refused.length > 0) return { ok: false, issues: refused };

  const run: Run = { rules, rewritten: [], issues: [] };
  const tree = normaliseNode({ node: authored, path: 'root', run });

  if (run.issues.length > 0) return { ok: false, issues: run.issues.slice(0, MAX_VIEW_ISSUES) };

  try {
    return checkWire({ tree, rewritten: run.rewritten });
  } catch (caughtError) {
    // The protocol bounds every JSON it parses, so this is a backstop: a stack overflow on JSON
    // data is a refusal, anything else (a throwing getter is not JSON) is not ours to hide.
    if (caughtError instanceof RangeError) {
      return { ok: false, issues: [{ path: 'root', code: 'too_deep' }] };
    }

    throw caughtError;
  }
}

/** The normalised tree against the wire contract: the view, or the issues at authored paths. */
function checkWire(params: { tree: unknown; rewritten: readonly string[] }): NormaliseResult {
  const { tree, rewritten } = params;
  const found = validateView(tree);

  if (found.length > 0) {
    return { ok: false, issues: issuesAtAuthoredPaths({ issues: found, rewritten }) };
  }

  const parsed = componentSchema.safeParse(tree);

  // `validateView` ran this schema: the copy it makes is the output, so nothing shared remains.
  return parsed.success
    ? { ok: true, view: parsed.data }
    : { ok: false, issues: [{ path: 'root', code: 'invalid_type' }] };
}
