import {
  CORE_COMPONENT_TYPES,
  MAX_VIEW_COMPONENTS,
  MAX_VIEW_DEPTH,
  MAX_VIEW_ISSUES,
  UNKNOWN_COMPONENT_CODE,
  WIRE_EXTENDED_COMPONENT_TYPES,
} from './component.constants.js';
import { FORBIDDEN_VALUE_NAME } from './field.constants.js';
import {
  COMPONENT_ID_PATTERN,
  COMPONENT_TYPE_PATTERN,
  FIELD_NAME_PATTERN,
} from './view.constants.js';
import type { ViewIssue } from './view.types.js';

/**
 * One place a component is expected: a component, or a table row (which counts like one). An
 * `open` place is where the schema accepts a component of any type (the root, the children of a
 * container and of an unknown component, a list's items, a fallback); every other place takes a
 * core component only.
 */
type Frame = { node: unknown; path: string; depth: number; isRow: boolean; open?: boolean };

/** Whether `value` is a plain JSON object (not an array, not null). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `type` names one of the 16 core components. */
export function isCoreComponentType(type: unknown): boolean {
  return typeof type === 'string' && (CORE_COMPONENT_TYPES as readonly string[]).includes(type);
}

/** Whether `type` has a schema on the wire: one of the 16 core components or a wire extended one. */
export function isWireComponentType(type: unknown): boolean {
  return (
    isCoreComponentType(type) ||
    (typeof type === 'string' &&
      (WIRE_EXTENDED_COMPONENT_TYPES as readonly string[]).includes(type))
  );
}

/** An id that may appear in a path: one that has the shape of a component id, never any other text. */
export function pathId(value: unknown): string | undefined {
  return typeof value === 'string' && COMPONENT_ID_PATTERN.test(value) ? value : undefined;
}

/** A property name that may appear in a path: a field-name-shaped one, else `_`, never other text. */
export function pathKey(key: string): string {
  return FIELD_NAME_PATTERN.test(key) ? key : '_';
}

function frames(params: { items: unknown; path: string; depth: number; open?: boolean }): Frame[] {
  const { items, path, depth, open = false } = params;

  if (!Array.isArray(items)) return [];

  return items.map((node: unknown, index) => ({
    node,
    path: `${path}.${String(index)}`,
    depth,
    isRow: false,
    open,
  }));
}

/**
 * What an unknown component holds that the schema keeps: its children and its fallback, both
 * components of any type. Nothing else of it is read, so nothing else of it is bounded: the schema
 * drops the rest.
 */
function unknownChildFrames(frame: Frame & { node: Record<string, unknown> }): Frame[] {
  const { node, path } = frame;
  const below = frame.depth + 1;

  return [
    ...frames({ items: node.children, path: `${path}.children`, depth: below, open: true }),
    ...(isRecord(node.fallback)
      ? [{ node: node.fallback, path: `${path}.fallback`, depth: below, isRow: false, open: true }]
      : []),
  ];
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
        ...frames({ items: node.children, path: `${path}.children`, depth: below, open: true }),
      ];
    case 'list':
      return frames({ items: node.items, path: `${path}.items`, depth: below, open: true });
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

/**
 * What a frame holds: a core component (or anything with no string `type`, which the schema
 * judges), an unknown one that is kept as an opaque node, one that is refused (an unknown type
 * where it is not kept) or one whose type is no well-formed type name (damage). An unknown type is
 * kept only on request, only where the schema takes a component of any type and only with a
 * well-formed type name; a table row is never one.
 */
function kindOfFrame(params: {
  frame: Frame;
  keepUnknown: boolean;
  authoringTypes: readonly string[];
}): 'core' | 'kept' | 'refused' | 'malformed' {
  const { frame, keepUnknown, authoringTypes } = params;
  const type = typeOf(frame.node);

  if (frame.isRow || type === undefined || isCoreComponentType(type)) return 'core';

  // An authoring-only type stands where any component may, like a wire extended one.
  if (authoringTypes.includes(type)) return frame.open === true ? 'core' : 'refused';

  // A wire extended component stands only where any component may: never in a cell, a `kv`
  // value, an action or a `confirm`, which take a core component alone.
  if (isWireComponentType(type)) return frame.open === true ? 'core' : 'refused';

  if (!keepUnknown || frame.open !== true) return 'refused';

  return COMPONENT_TYPE_PATTERN.test(type) ? 'kept' : 'malformed';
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

/** The issue of a type that is not kept: an unknown one is a newer writer's, a malformed one is damage. */
function typeIssueOf(params: { path: string; kind: 'refused' | 'malformed' }): ViewIssue {
  return {
    path: params.path,
    code: params.kind === 'refused' ? UNKNOWN_COMPONENT_CODE : 'invalid_type',
  };
}

/** Whether a component's key (its well-formed id, if any) was seen before; otherwise records it. */
function isRepeated(params: { key: string | undefined; seen: Set<string> }): boolean {
  const { key, seen } = params;

  if (key === undefined) return false;

  if (seen.has(key)) return true;

  seen.add(key);

  return false;
}

/**
 * The one walk of a view's bounds, over untrusted JSON and without recursion, so no depth of
 * input can overflow the stack. It checks the depth (the root is 1; a table's rows are not a
 * level, their cells are the next), the number of components (every component, every table
 * row and every component in a cell, a `kv` value or an action counts), that ids are unique
 * (components and table rows share one id space) and that every component has a known core
 * `type`, or, with `keepUnknown`, a well-formed one where the schema takes a component of any
 * type (such a node counts, has its depth and id checked, and its children and fallback are
 * walked like any component's; everything else of it is the schema's to drop). It stops at the
 * first count breach and after `MAX_VIEW_ISSUES` issues. `authoringTypes` are types an authoring
 * layer rewrites before the wire (a `markdown`): they count as one component where any may stand,
 * and nothing of them is walked. Everything else (string and array caps,
 * shapes) is the schemas' job. The serialized size is checked by the caller first: it bounds the
 * work this walk does and rejects a cyclic value.
 */
export function walkTree(params: {
  root: unknown;
  keepUnknown: boolean;
  authoringTypes?: readonly string[];
}): ViewIssue[] {
  const { root, keepUnknown, authoringTypes = [] } = params;
  const issues: ViewIssue[] = [];
  const ids = new Set<string>();
  const pending: Frame[] = [{ node: root, path: 'root', depth: 1, isRow: false, open: true }];
  let count = 0;

  while (pending.length > 0 && issues.length < MAX_VIEW_ISSUES) {
    const frame = pending.pop();

    if (!frame || !isRecord(frame.node)) continue;

    const kind = kindOfFrame({ frame, keepUnknown, authoringTypes });

    if (kind === 'refused' || kind === 'malformed') {
      issues.push(typeIssueOf({ path: frame.path, kind }));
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

    if (isRepeated({ key: pathId(frame.node.id), seen: ids })) {
      issues.push({ path: frame.path, code: 'duplicate_id' });
    }

    const below =
      kind === 'kept' ? unknownChildFrames({ ...frame, node: frame.node }) : childFrames(frame);

    pending.push(...below.reverse());
  }

  return issues;
}

/** `walkTree` for a view an author writes: every type must be a core one. */
export function walkView(root: unknown): ViewIssue[] {
  return walkTree({ root, keepUnknown: false });
}
