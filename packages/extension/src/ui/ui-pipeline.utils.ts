import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { copyAuthoredInput, normaliseView } from '@sheavly/ui/normalise/normalise.utils';
import { MAX_APPEND_ITEMS_PER_CALL, MAX_UI_ISSUES } from './ui.constants.js';
import type { UiChecked, UiIssue, UiPolicy } from './ui.types.js';
import { undeclaredAuthoredUse } from './ui-authored.utils.js';
import { undeclaredRowUse, undeclaredWireUse } from './ui-wire.utils.js';

const failed = (issues: readonly UiIssue[]): { ok: false; issues: UiIssue[] } => ({
  ok: false,
  issues: issues.slice(0, MAX_UI_ISSUES),
});

/**
 * The one plain copy of what an author passed a public call (the params of a `put` or a `notify`,
 * the change of a handle's method), taken at the entry of the call by a single read of the
 * author's object. Everything the call does after reads the copy only, so an object that answers
 * differently on each read cannot show a check one thing and the registry another. The copy is
 * JSON: a field that is `undefined` is gone and a `toJSON` is applied. `field`, when given, is
 * the member that holds the authored view: an issue inside it is reported at `at` instead, as
 * the view's own path. Never throws.
 */
export function copiedCall(params: {
  authored: unknown;
  field?: string;
  at?: string;
}): UiChecked<unknown> {
  const taken = copyAuthoredInput(params.authored);

  if (taken.ok) return { ok: true, value: taken.copy };

  const { field, at } = params;

  return failed(
    field === undefined || at === undefined
      ? taken.issues
      : reroot({ issues: taken.issues, from: `root.${field}`, at }),
  );
}

/** `issues` whose paths start `root`, as paths starting `at`: the same place, named for where the author put it. */
function reroot(params: { issues: readonly UiIssue[]; from: string; at: string }): UiIssue[] {
  const { issues, from, at } = params;

  return issues.map(({ path, code }) => ({
    code,
    path: path === from || path.startsWith(`${from}.`) ? `${at}${path.slice(from.length)}` : path,
  }));
}

/**
 * An authored component as the wire carries it, or why not (spec §10.5): the authored value is
 * copied once (its size and `__proto__` keys are checked in that read, so nothing walks or
 * recurses on a hostile value) and everything after reads the copy; then what it uses that the
 * manifest does not declare; then `normaliseView`, which bounds and validates it, expands it and
 * re-checks the wire bounds on the result, reporting an issue at the authored component that
 * produced it; then what the normalised tree uses that the extension may not (actions it does not
 * serve, a `danger` button outside a `confirm`, a source it does not own). `root` names the
 * component in the issues (`root` for a view, `with` for a replacement). Never throws.
 */
export function checkedComponent(params: {
  authored: unknown;
  policy: UiPolicy;
  root: string;
}): UiChecked<ViewComponent> {
  const { policy, root } = params;
  const taken = copyAuthoredInput(params.authored);

  if (!taken.ok) return failed(reroot({ issues: taken.issues, from: 'root', at: root }));

  const authored = taken.copy;
  const undeclared = undeclaredAuthoredUse({ authored, policy, root });

  if (undeclared.length > 0) return failed(undeclared);

  const normalised = normaliseView(authored);

  if (!normalised.ok) return failed(reroot({ issues: normalised.issues, from: 'root', at: root }));

  const used = undeclaredWireUse({ node: normalised.view, policy, path: root });

  return used.length > 0 ? failed(used) : { ok: true, value: normalised.view };
}

/** The kind of items an `append` adds, read from their shape: components, table rows or log lines. */
function itemsKind(
  items: readonly Record<string, unknown>[],
): 'components' | 'rows' | 'lines' | undefined {
  if (items.every((item) => typeof item.type === 'string')) return 'components';

  if (items.every((item) => !('type' in item) && isRecord(item.cells))) return 'rows';

  if (items.every((item) => !('type' in item) && !('cells' in item) && 'text' in item)) {
    return 'lines';
  }

  return undefined;
}

/** Raw log lines as wire lines: normalised as the lines of a log of their own, in `strip` mode. */
function checkedLines(items: readonly unknown[]): UiChecked<unknown[]> {
  const normalised = normaliseView({ type: 'log', lines: items });

  if (!normalised.ok) {
    return failed(reroot({ issues: normalised.issues, from: 'root.lines', at: 'items' }));
  }

  return normalised.view.type === 'log' && normalised.view.lines
    ? { ok: true, value: normalised.view.lines }
    : failed([{ path: 'items', code: 'invalid_type' }]);
}

/** Each authored component of an `append` as the wire carries it, with the issues of all of them. */
function checkedItemComponents(params: {
  items: readonly unknown[];
  policy: UiPolicy;
}): UiChecked<unknown[]> {
  const { items, policy } = params;
  const issues: UiIssue[] = [];
  const values: unknown[] = [];

  items.forEach((authored, index) => {
    const checked = checkedComponent({ authored, policy, root: `items.${String(index)}` });

    if (checked.ok) values.push(checked.value);
    else issues.push(...checked.issues);
  });

  return issues.length > 0 ? failed(issues) : { ok: true, value: values };
}

/**
 * The items an `append` adds, as the wire carries them. They must be an array of 1 to
 * `MAX_APPEND_ITEMS_PER_CALL` objects, within the authored size, all components, all table rows
 * or all log lines (the shape says which; the registry then checks them against the container it
 * names). Components and lines are normalised; rows are wire shapes, so only their buttons'
 * actions are looked at here.
 */
function checkedItems(params: { items: unknown; policy: UiPolicy }): UiChecked<unknown[]> {
  const { items, policy } = params;

  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_APPEND_ITEMS_PER_CALL) {
    return failed([
      {
        path: 'items',
        code: Array.isArray(items) && items.length > 0 ? 'too_big' : 'invalid_type',
      },
    ]);
  }

  const list: unknown[] = items;
  const records = list.filter(isRecord);
  const kind = records.length === list.length ? itemsKind(records) : undefined;

  if (kind === 'components') return checkedItemComponents({ items: list, policy });

  if (kind === 'lines') return checkedLines(list);

  if (kind === 'rows') {
    const used = undeclaredRowUse({ rows: list, policy, path: 'items' });

    return used.length > 0 ? failed(used) : { ok: true, value: list };
  }

  return failed([{ path: 'items', code: 'invalid_type' }]);
}

/**
 * One change to a view as the registry takes it: the component id well formed, and a replacement
 * or the items normalised and held to the manifest like a view. A replacement that is a `danger`
 * button is refused unless it sits in a `confirm` of its own (the host does not know where it
 * will stand): replace the `confirm` instead. `op` must be the plain copy of the author's change
 * (`copiedCall`): this reads it as data and never reads the author's own object.
 */
export function checkedOp(params: { op: unknown; policy: UiPolicy }): UiChecked<unknown> {
  const { op, policy } = params;
  const change: Record<string, unknown> = isRecord(op) ? op : {};
  const id = componentIdSchema.safeParse(change.id);

  if (!id.success) return failed([{ path: 'id', code: 'invalid_type' }]);

  if (change.op === 'remove') return { ok: true, value: { op: 'remove', id: id.data } };

  if (change.op === 'replace') {
    const checked = checkedComponent({ authored: change.with, policy, root: 'with' });

    return checked.ok
      ? { ok: true, value: { op: 'replace', id: id.data, with: checked.value } }
      : checked;
  }

  const checked = checkedItems({ items: change.items, policy });

  return checked.ok
    ? { ok: true, value: { op: 'append', id: id.data, items: checked.value } }
    : checked;
}
