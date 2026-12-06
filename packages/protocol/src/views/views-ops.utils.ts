import { isCoreComponentType, isRecord } from '../view/view-bounds.utils.js';
import type { ComponentId } from '../view/view.types.js';
import { APPEND_FIELDS, APPEND_ITEM_KINDS, REMOVABLE_FIELDS } from './views.constants.js';
import type { PatchApplied, ViewPatchOp, ViewRefusalCode } from './views.types.js';

/** Where in a view something sits: the keys and indexes from the root. */
type Path = (string | number)[];

/** A place a component or a table row may be, and what is there. */
type Slot = { path: Path; node: unknown };

const refuse = (code: ViewRefusalCode): PatchApplied => ({
  ok: false,
  refusal: { code, path: '', resync: false },
});

/** The items of the list a node holds in `field`, or none when it holds no list there. */
function listOf(params: { node: Record<string, unknown>; field: string }): unknown[] {
  const list: unknown = params.node[params.field];

  return Array.isArray(list) ? Array.from<unknown>(list) : [];
}

function listSlots(params: { node: Record<string, unknown>; field: string; path: Path }): Slot[] {
  const { node, field, path } = params;

  return listOf({ node, field }).map((item, index) => ({
    path: [...path, field, index],
    node: item,
  }));
}

/** The places directly inside a table row: its cells and its actions. */
function rowSlots(params: { row: Record<string, unknown>; path: Path }): Slot[] {
  const { row, path } = params;
  const cells = isRecord(row.cells) ? Object.entries(row.cells) : [];

  return [
    ...cells.map(([key, cell]) => ({ path: [...path, 'cells', key], node: cell })),
    ...listSlots({ node: row, field: 'actions', path }),
  ];
}

function kvSlots(params: { kv: Record<string, unknown>; path: Path }): Slot[] {
  const { kv, path } = params;

  return listSlots({ node: kv, field: 'items', path }).flatMap((item) =>
    isRecord(item.node) ? [{ path: [...item.path, 'value'], node: item.node.value }] : [],
  );
}

/** The places inside a component of a type this version does not know: its children and its fallback. */
function opaqueSlots(params: { node: Record<string, unknown>; path: Path }): Slot[] {
  const { node, path } = params;

  return [
    ...listSlots({ node, field: 'children', path }),
    { path: [...path, 'fallback'], node: node.fallback },
  ];
}

/**
 * The places directly inside a component or a table row where a component or a row may sit. This
 * is the one other place that knows where a catalogue component holds its children (the bounds
 * walk is the first), and a test holds the two to the same set of ids.
 */
function slotsOf({ node, path }: Slot): Slot[] {
  if (!isRecord(node)) return [];

  if (typeof node.type !== 'string') return rowSlots({ row: node, path });

  switch (node.type) {
    case 'stack':
    case 'section':
      return [
        ...listSlots({ node, field: 'actions', path }),
        ...listSlots({ node, field: 'children', path }),
      ];
    case 'list':
      return listSlots({ node, field: 'items', path });
    case 'confirm':
      return [{ path: [...path, 'child'], node: node.child }];
    case 'kv':
      return kvSlots({ kv: node, path });
    case 'table':
      return listSlots({ node, field: 'rows', path });
    default:
      return isCoreComponentType(node.type) ? [] : opaqueSlots({ node, path });
  }
}

/**
 * Where the component or row with `id` sits in `root`, at most two places reported: one is the
 * answer, two means the id is ambiguous. Walks the places a component may be, never other JSON
 * (an action's payload may hold an `id` of its own).
 */
export function locateById(params: { root: unknown; id: ComponentId }): Slot[] {
  const found: Slot[] = [];
  const pending: Slot[] = [{ path: [], node: params.root }];

  while (pending.length > 0 && found.length < 2) {
    const slot = pending.pop();

    if (!slot) break;

    if (isRecord(slot.node) && slot.node.id === params.id) found.push(slot);

    pending.push(...slotsOf(slot));
  }

  return found;
}

/** `node` with the value at `path` replaced by what `update` makes of it; the rest is shared, not copied. */
function updateAt(params: {
  node: unknown;
  path: Path;
  update: (target: unknown) => unknown;
}): unknown {
  const { node, path, update } = params;
  const [head, ...rest] = path;

  if (head === undefined) return update(node);

  if (Array.isArray(node)) {
    return node.map((child: unknown, index) =>
      index === head ? updateAt({ node: child, path: rest, update }) : child,
    );
  }

  if (isRecord(node)) {
    return { ...node, [head]: updateAt({ node: node[String(head)], path: rest, update }) };
  }

  return node;
}

/** What an array of items to append is made of: components, table rows or log lines. */
function kindOfItems(items: readonly unknown[]): 'component' | 'row' | 'line' {
  if (items.every((item) => isRecord(item) && typeof item.type === 'string')) return 'component';

  return items.every((item) => isRecord(item) && 'cells' in item) ? 'row' : 'line';
}

/** The one place `op` names in `root`, or why there is not one. */
function targetOf(params: { root: unknown; op: ViewPatchOp }): Slot | PatchApplied {
  const [found, other] = locateById({ root: params.root, id: params.op.id });

  if (!found) return refuse('unknown_id');

  return other ? refuse('ambiguous_id') : found;
}

const isRefusal = (target: Slot | PatchApplied): target is PatchApplied => 'ok' in target;

function replaceOp(params: {
  root: unknown;
  op: Extract<ViewPatchOp, { op: 'replace' }>;
}): PatchApplied {
  const { root, op } = params;
  const target = targetOf({ root, op });

  if (isRefusal(target)) return target;

  // A row is not a component, so nothing that is a component replaces it.
  if (!isRecord(target.node) || typeof target.node.type !== 'string') {
    return refuse('cannot_replace');
  }

  return { ok: true, root: updateAt({ node: root, path: target.path, update: () => op.with }) };
}

/** The field an `append` adds to in `node`: its type's, or `children` for a component of an unknown type. */
function appendFieldOf(node: Record<string, unknown>): keyof typeof APPEND_ITEM_KINDS | undefined {
  if (typeof node.type === 'string' && !isCoreComponentType(node.type)) return 'children';

  return Object.entries(APPEND_FIELDS).find(([type]) => type === node.type)?.[1];
}

function appendOp(params: {
  root: unknown;
  op: Extract<ViewPatchOp, { op: 'append' }>;
}): PatchApplied {
  const { root, op } = params;
  const target = targetOf({ root, op });

  if (isRefusal(target)) return target;

  const node = target.node;
  const field = isRecord(node) ? appendFieldOf(node) : undefined;

  if (!isRecord(node) || field === undefined) return refuse('cannot_append');

  if (APPEND_ITEM_KINDS[field] !== kindOfItems(op.items)) return refuse('cannot_append');

  const held: unknown = node[field];

  if (held !== undefined && !Array.isArray(held)) return refuse('cannot_append');

  const items: unknown[] = op.items;
  const grown = { ...node, [field]: [...listOf({ node, field }), ...items] };

  return { ok: true, root: updateAt({ node: root, path: target.path, update: () => grown }) };
}

function removeOp(params: {
  root: unknown;
  op: Extract<ViewPatchOp, { op: 'remove' }>;
}): PatchApplied {
  const { root, op } = params;
  const target = targetOf({ root, op });

  if (isRefusal(target)) return target;

  const index = target.path.at(-1);
  const field = target.path.at(-2);

  if (
    typeof index !== 'number' ||
    typeof field !== 'string' ||
    !(REMOVABLE_FIELDS as readonly string[]).includes(field)
  ) {
    return refuse('cannot_remove');
  }

  const update = (list: unknown) =>
    Array.isArray(list) ? list.filter((_: unknown, at) => at !== index) : list;

  return { ok: true, root: updateAt({ node: root, path: target.path.slice(0, -1), update }) };
}

function applyOp(params: { root: unknown; op: ViewPatchOp }): PatchApplied {
  const { root, op } = params;

  switch (op.op) {
    case 'replace':
      return replaceOp({ root, op });
    case 'append':
      return appendOp({ root, op });
    case 'remove':
      return removeOp({ root, op });
  }
}

/**
 * Applies a patch's operations to `root`, one after another, each on what the one before left. A
 * refusal says which (`ops.<index>`) and why, and nothing is changed: the tree is never mutated.
 * The result is not checked against the view bounds: that is the caller's, on the whole result.
 */
export function applyPatchOps(params: {
  root: unknown;
  ops: readonly ViewPatchOp[];
}): PatchApplied {
  let current = params.root;

  for (const [index, op] of params.ops.entries()) {
    const step = applyOp({ root: current, op });

    if (!step.ok) return { ok: false, refusal: { ...step.refusal, path: `ops.${String(index)}` } };

    current = step.root;
  }

  return { ok: true, root: current };
}
