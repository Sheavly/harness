import { MAX_VIEW_COMPONENTS } from '@sheavly/protocol/view/component.constants';
import { isCoreComponentType, isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import type { ComponentId, ViewComponent } from '@sheavly/protocol/view/view.types';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { INTERACTIVE_TYPES } from './action.constants.js';
import type { IndexedTarget, ViewIndex } from './view-index.types.js';

/** A node of a tree on its way through the walk, with what the walk knows of where it stands. */
type Visit = {
  node: Record<string, unknown>;
  gatedBy: ComponentId | undefined;
  /** The id of the opaque node whose fallback this is, or of the outermost one around it. */
  standsFor: ComponentId | undefined;
};

/** A node that has an id, and what the walk knows of where it stands. */
type Identified = Visit & { id: ComponentId };

/** The id a node carries when it is a well-formed component id. */
function idOf(node: Record<string, unknown>): ComponentId | undefined {
  const parsed = componentIdSchema.safeParse(node.id);

  return parsed.success ? parsed.data : undefined;
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

/** The components directly inside a core component, as the wire shapes hold them. */
function innerOf(node: Record<string, unknown>): unknown[] {
  switch (node.type) {
    case 'stack':
      return listOf(node.children);
    case 'section':
      return [...listOf(node.actions), ...listOf(node.children)];
    case 'list':
      return listOf(node.items);
    case 'kv':
      return listOf(node.items).map((item) => (isRecord(item) ? item.value : undefined));
    case 'table':
      return listOf(node.rows).flatMap((row) =>
        isRecord(row)
          ? [...Object.values(isRecord(row.cells) ? row.cells : {}), ...listOf(row.actions)]
          : [],
      );
    case 'confirm':
      return [node.child];
    default:
      return [];
  }
}

/**
 * What a visit leads to. An opaque node (a type this version does not know) leads to its
 * `fallback` only and never to its children, which a future gate may hold: the rule `resolve`
 * applies, so a component the UI cannot show is never reachable through it.
 */
function nextVisits(visit: Visit): Visit[] {
  const { node, gatedBy, standsFor } = visit;
  const next = (child: unknown, overrides: Partial<Visit>): Visit[] =>
    isRecord(child) ? [{ node: child, gatedBy, standsFor, ...overrides }] : [];

  if (!isCoreComponentType(node.type)) {
    return next(node.fallback, { standsFor: standsFor ?? idOf(node) });
  }

  if (node.type === 'confirm') {
    return next(node.child, { gatedBy: idOf(node) ?? gatedBy });
  }

  return innerOf(node).flatMap((child) => next(child, {}));
}

/**
 * Every node of a tree that has an id, in document order, from an iterative walk that stops after
 * the most components a view may hold (a valid view never reaches it).
 */
function identifiedNodes(root: unknown): Identified[] {
  const found: Identified[] = [];
  const pending: Visit[] = isRecord(root)
    ? [{ node: root, gatedBy: undefined, standsFor: undefined }]
    : [];
  let visited = 0;

  for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
    visited += 1;

    if (visited > MAX_VIEW_COMPONENTS) break;

    const id = idOf(visit.node);

    if (id !== undefined) found.push({ ...visit, id });

    pending.push(...nextVisits(visit).reverse());
  }

  return found;
}

/** The id each node of the authored tree answers to, when it stands in for an opaque one. */
function authoredIds(authored: unknown): Map<string, ComponentId> {
  const answers = new Map<string, ComponentId>();

  for (const { id, standsFor } of identifiedNodes(authored)) {
    if (standsFor !== undefined && !answers.has(id)) answers.set(id, standsFor);
  }

  return answers;
}

function isUsedDirectly(target: IndexedTarget): boolean {
  const { component, gatedBy } = target;

  if (gatedBy !== undefined) return false;

  if (component.type === 'table') {
    return (
      component.paging?.next !== undefined ||
      component.paging?.prev !== undefined ||
      component.paging?.sortAction !== undefined
    );
  }

  return (INTERACTIVE_TYPES as readonly string[]).includes(component.type);
}

/**
 * The index of a view: `resolved` is what the UI draws and decides which ids exist, and `authored`
 * is the tree as the writer sent it, which says which authored component a stand-in answers for
 * (spec: a degraded interactive component dispatches as the authored one). Both are read as
 * untrusted trees; the first of two components with one id wins.
 */
export function viewIndexOf(params: { authored: unknown; resolved: ViewComponent }): ViewIndex {
  const { authored, resolved } = params;
  const answers = authoredIds(authored);
  const targets = new Map<string, IndexedTarget>();

  for (const { id, node, gatedBy } of identifiedNodes(resolved)) {
    if (targets.has(id)) continue;

    targets.set(id, {
      component: node as ViewComponent,
      authoredId: answers.get(id) ?? id,
      ...(gatedBy !== undefined && { gatedBy }),
    });
  }

  const interactiveIds = [...targets.entries()]
    .filter(([, target]) => isUsedDirectly(target))
    .map(([id]) => id);

  return { targets, interactiveIds };
}
