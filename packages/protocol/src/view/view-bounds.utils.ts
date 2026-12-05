import {
  CORE_COMPONENT_TYPES,
  MAX_VIEW_COMPONENTS,
  MAX_VIEW_DEPTH,
  MAX_VIEW_ISSUES,
} from './component.constants.js';
import { FORBIDDEN_VALUE_NAME } from './field.constants.js';
import { COMPONENT_ID_PATTERN, FIELD_NAME_PATTERN } from './view.constants.js';
import type { ViewIssue } from './view.types.js';

/** One place a component is expected: a component, or a table row (which counts like one). */
type Frame = { node: unknown; path: string; depth: number; isRow: boolean };

/** Whether `value` is a plain JSON object (not an array, not null). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An id that may appear in a path: one that has the shape of a component id, never any other text. */
export function pathId(value: unknown): string | undefined {
  return typeof value === 'string' && COMPONENT_ID_PATTERN.test(value) ? value : undefined;
}

/** A property name that may appear in a path: a field-name-shaped one, else `_`, never other text. */
export function pathKey(key: string): string {
  return FIELD_NAME_PATTERN.test(key) ? key : '_';
}

function frames(params: {
  items: unknown;
  path: string;
  depth: number;
  label?: (item: unknown, index: number) => string;
}): Frame[] {
  const { items, path, depth, label } = params;

  if (!Array.isArray(items)) return [];

  return items.map((node: unknown, index) => ({
    node,
    path: `${path}.${label ? label(node, index) : String(index)}`,
    depth,
    isRow: false,
  }));
}

/** The components directly inside a component or row, in document order. */
function childFrames(frame: Frame): Frame[] {
  const { node, path, depth } = frame;

  if (!isRecord(node)) return [];

  const below = depth + 1;

  if (frame.isRow) {
    const cells = isRecord(node.cells) ? Object.entries(node.cells) : [];
    const cellFrames = cells.map(([key, cell]) => ({
      node: cell,
      path: `${path}.cells.${pathKey(key)}`,
      depth: below,
      isRow: false,
    }));

    return [
      ...cellFrames,
      ...frames({ items: node.actions, path: `${path}.actions`, depth: below }),
    ];
  }

  switch (node.type) {
    case 'stack':
    case 'section':
      return [
        ...frames({ items: node.actions, path: `${path}.actions`, depth: below }),
        ...frames({ items: node.children, path: `${path}.children`, depth: below }),
      ];
    case 'list':
      return frames({ items: node.items, path: `${path}.items`, depth: below });
    case 'confirm':
      return [{ node: node.child, path: `${path}.child`, depth: below, isRow: false }];
    case 'kv':
      return kvValueFrames({ node, path, depth: below });
    case 'table':
      return tableRowFrames({ node, path, depth });
    default:
      return [];
  }
}

function kvValueFrames(params: { node: Record<string, unknown>; path: string; depth: number }) {
  const { node, path, depth } = params;
  const items: unknown[] = Array.isArray(node.items) ? node.items : [];

  return items.flatMap((item, index) =>
    isRecord(item) && isRecord(item.value)
      ? [{ node: item.value, path: `${path}.items.${index}.value`, depth, isRow: false }]
      : [],
  );
}

/** Rows sit at the table's own depth: a row is not a level, its cells are the next one. */
function tableRowFrames(params: { node: Record<string, unknown>; path: string; depth: number }) {
  const { node, path, depth } = params;
  const rows: unknown[] = Array.isArray(node.rows) ? node.rows : [];

  return rows.map((row, index) => ({
    node: row,
    path: `${path}.rows.${(isRecord(row) ? pathId(row.id) : undefined) ?? String(index)}`,
    depth,
    isRow: true,
  }));
}

/** The type of a component-shaped object, when it is a string; undefined for anything else. */
function typeOf(node: unknown): string | undefined {
  return isRecord(node) && typeof node.type === 'string' ? node.type : undefined;
}

/** Whether one frame holds a type this catalogue does not know, which a table row never does. */
function isUnknownComponent(frame: Frame): boolean {
  const type = typeOf(frame.node);

  return (
    !frame.isRow &&
    type !== undefined &&
    !(CORE_COMPONENT_TYPES as readonly string[]).includes(type)
  );
}

/**
 * Every object of the raw input that holds `__proto__` as an OWN key (as `JSON.parse` makes it),
 * as an `invalid_type` issue at that object's path. Zod copies a parsed object and drops that key
 * while the stored original keeps it, so a view that holds one is refused outright. Iterative, so
 * no depth of input can overflow the stack; the caller has bounded the size and refused a cycle.
 */
export function findForbiddenKeys(root: unknown): ViewIssue[] {
  const issues: ViewIssue[] = [];
  const pending: { node: unknown; path: string }[] = [{ node: root, path: 'root' }];

  while (pending.length > 0 && issues.length < MAX_VIEW_ISSUES) {
    const item = pending.pop();

    if (!item) break;

    const { node, path } = item;

    if (Array.isArray(node)) {
      node.forEach((child: unknown, index) =>
        pending.push({ node: child, path: `${path}.${index}` }),
      );
    } else if (isRecord(node)) {
      if (Object.hasOwn(node, FORBIDDEN_VALUE_NAME)) issues.push({ path, code: 'invalid_type' });

      for (const key of Object.keys(node)) {
        pending.push({ node: node[key], path: `${path}.${pathKey(key)}` });
      }
    }
  }

  return issues;
}

/**
 * The one walk of a view's bounds, over untrusted JSON and without recursion, so no depth of
 * input can overflow the stack. It checks the depth (the root is 1; a table's rows are not a
 * level, their cells are the next), the number of components (every component, every table
 * row and every component in a cell, a `kv` value or an action counts), that ids are unique
 * (components and table rows share one id space) and that every component has a known core
 * `type`. It stops at the first count breach and after `MAX_VIEW_ISSUES` issues. Everything else
 * (string and array caps, shapes) is the schemas' job. The serialized size is checked by the
 * caller first: it bounds the work this walk does and rejects a cyclic value.
 */
export function walkView(root: unknown): ViewIssue[] {
  const issues: ViewIssue[] = [];
  const ids = new Set<string>();
  const pending: Frame[] = [{ node: root, path: 'root', depth: 1, isRow: false }];
  let count = 0;

  while (pending.length > 0 && issues.length < MAX_VIEW_ISSUES) {
    const frame = pending.pop();

    if (!frame || !isRecord(frame.node)) continue;

    if (isUnknownComponent(frame)) {
      issues.push({ path: frame.path, code: 'unknown_component' });
      continue;
    }

    count += 1;

    if (count > MAX_VIEW_COMPONENTS) {
      issues.push({ path: frame.path, code: 'too_many_components' });
      break;
    }

    if (frame.depth > MAX_VIEW_DEPTH) {
      issues.push({ path: frame.path, code: 'too_deep' });
      continue;
    }

    const id = pathId(frame.node.id);

    if (id !== undefined && ids.has(id)) issues.push({ path: frame.path, code: 'duplicate_id' });
    else if (id !== undefined) ids.add(id);

    pending.push(...childFrames(frame).reverse());
  }

  return issues;
}
