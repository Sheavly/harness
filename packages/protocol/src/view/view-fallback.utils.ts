import { MAX_LIST_ITEMS, MAX_STACK_CHILDREN } from './component.constants.js';
import { degrade } from './degrade.utils.js';
import { isCoreComponentType, isRecord } from './view-bounds.utils.js';
import { componentSchema } from './view-component.validator.js';
import { mediaSchema } from './view-media.validator.js';
import { MAX_FALLBACK_DEPTH, UNKNOWN_TYPE_NAME } from './view-text.constants.js';
import { COMPONENT_TYPE_PATTERN, MAX_INLINE_TEXT_CHARS } from './view.constants.js';
import type { ViewComponent } from './view.types.js';

type TextComponent = Extract<ViewComponent, { type: 'text' }>;

/** The muted marker for a component this version cannot show. It names the type only if it is a plain word. */
function marker(node: unknown): TextComponent {
  const type = isRecord(node) ? node.type : undefined;
  const name =
    typeof type === 'string' && COMPONENT_TYPE_PATTERN.test(type) ? type : UNKNOWN_TYPE_NAME;

  return { type: 'text', content: `[${name} not shown]`, tone: 'muted' };
}

/**
 * What stands in for a component that is not shown: its `fallback` (resolved in turn), else its
 * `alt` as text, else a muted marker. NEVER its children: an unknown container may be gated by
 * semantics this version does not know (a future `confirm`), so what it holds stays unreachable.
 */
function standIn(params: { node: unknown; depth: number }): ViewComponent {
  const { node, depth } = params;

  if (!isRecord(node)) return marker(node);

  if (isRecord(node.fallback)) return resolveAt({ node: node.fallback, depth: depth + 1 });

  if (typeof node.alt === 'string' && node.alt !== '') {
    return { type: 'text', content: node.alt.slice(0, MAX_INLINE_TEXT_CHARS) };
  }

  return marker(node);
}

/** The component with the children of a container resolved one by one, an unknown one replaced. */
function withResolvedChildren(params: {
  node: Record<string, unknown>;
  depth: number;
}): Record<string, unknown> {
  const { node, depth } = params;
  const resolveEach = (children: unknown, limit: number) =>
    (Array.isArray(children) ? children : [])
      .slice(0, limit)
      .map((child: unknown) => resolveAt({ node: child, depth: depth + 1 }));

  if (node.type === 'stack' || node.type === 'section') {
    return { ...node, children: resolveEach(node.children, MAX_STACK_CHILDREN) };
  }

  if (node.type === 'list') return { ...node, items: resolveEach(node.items, MAX_LIST_ITEMS) };

  return node;
}

/**
 * A known component, checked against its schema with its resolved children in place: what is
 * returned has passed the schema as a whole. One that does not pass is replaced like an unknown one.
 */
function resolveKnown(params: { node: Record<string, unknown>; depth: number }): ViewComponent {
  const parsed = componentSchema.safeParse(withResolvedChildren(params));

  return parsed.success ? parsed.data : standIn(params);
}

function resolveAt(params: { node: unknown; depth: number }): ViewComponent {
  const { node, depth } = params;

  if (depth > MAX_FALLBACK_DEPTH) return marker(undefined);

  if (isRecord(node) && isCoreComponentType(node.type)) return resolveKnown({ node, depth });

  if (isRecord(node) && node.type === 'media') return resolveMedia({ node, depth });

  return standIn({ node, depth });
}

/**
 * A `media` component for a UI that draws core components only: its degradation, resolved in
 * turn. One that does not pass its schema is replaced like an unknown component, so a malformed
 * one never reaches `degrade`.
 */
function resolveMedia(params: { node: Record<string, unknown>; depth: number }): ViewComponent {
  const parsed = mediaSchema.safeParse(params.node);

  if (!parsed.success) return standIn(params);

  return resolveAt({ node: degrade(parsed.data), depth: params.depth + 1 });
}

/**
 * Resolves a tree for a UI that implements the 16 core components (the fallback algorithm of the
 * spec, core only): every component this version knows is kept, every other one is replaced by
 * its `fallback`, else its `alt`, else a muted marker, and never shows its children. The result
 * is made of valid core components only. `node` is expected to be within the wire bounds
 * (`validateView` checks size and depth for a tree it knows; a newer host's tree is bounded
 * the same way); the nesting this follows is cut at `MAX_FALLBACK_DEPTH`.
 */
export function resolveCore(node: unknown): ViewComponent {
  return resolveAt({ node, depth: 0 });
}
