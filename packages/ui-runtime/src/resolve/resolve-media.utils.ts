import { MAX_LIST_ITEMS, MAX_STACK_CHILDREN } from '@sheavly/protocol/view/component.constants';
import type { MediaComponent } from '@sheavly/protocol/view/media.types';
import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import { resolveCore } from '@sheavly/protocol/view/view-fallback.utils';
import { mediaSchema } from '@sheavly/protocol/view/view-media.validator';
import { MAX_FALLBACK_DEPTH } from '@sheavly/protocol/view/view-text.constants';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';

/** The valid media components found in a tree, and the text that stands for each while the rest is resolved. */
type Slots = { found: MediaComponent[]; nonce: string };

/** The text that stands for slot `index`: it holds this call's nonce, which no view can know. */
const slotText = (params: { slots: Slots; index: number }): string =>
  `${params.slots.nonce}:${String(params.index)}`;

/** The children of a container, each put through `each`, cut where `resolveCore` cuts them. */
function eachOf(params: { children: unknown; limit: number; each: (child: unknown) => unknown }) {
  const { children, limit, each } = params;

  return (Array.isArray(children) ? (children as unknown[]) : []).slice(0, limit).map(each);
}

/**
 * The authored tree with every valid `media` component that a UI may show replaced by a text that
 * stands for it, so the core's resolver, which knows no media, resolves everything else as it
 * always does. A media component can only be the root or a child of a stack or a section or an
 * item of a list (the places `mediaOf` looks in); an unknown or gated container is not entered,
 * so nothing it holds is ever shown, as the fallback algorithm says. A media component that does
 * not pass its schema stays where it is, and is degraded like any other.
 */
function slotted(params: { node: unknown; slots: Slots; depth: number }): unknown {
  const { node, slots, depth } = params;

  if (depth > MAX_FALLBACK_DEPTH || !isRecord(node)) return node;

  const next = (child: unknown) => slotted({ node: child, slots, depth: depth + 1 });

  if (node.type === 'media') {
    const parsed = mediaSchema.safeParse(node);

    if (!parsed.success) return node;

    slots.found.push(parsed.data);

    return { type: 'text', content: slotText({ slots, index: slots.found.length - 1 }) };
  }

  if (node.type === 'stack' || node.type === 'section') {
    return {
      ...node,
      children: eachOf({ children: node.children, limit: MAX_STACK_CHILDREN, each: next }),
    };
  }

  if (node.type === 'list') {
    return { ...node, items: eachOf({ children: node.items, limit: MAX_LIST_ITEMS, each: next }) };
  }

  return node;
}

/**
 * A media component as a node of a resolved tree. The tree is typed as the core's components,
 * which have no `media`: it is only there for a UI that announced `media`, whose catalogue draws
 * it, and every walker of a resolved tree reads `type` and leaves one it does not know alone.
 */
const asResolved = (media: MediaComponent): ViewComponent => media as unknown as ViewComponent;

/** The resolved tree with each slot's text put back as the media component it stands for. */
function unslotted(params: { node: ViewComponent; slots: Slots }): ViewComponent {
  const { node, slots } = params;
  const next = (child: ViewComponent) => unslotted({ node: child, slots });

  if (node.type === 'stack' || node.type === 'section') {
    return { ...node, children: node.children.map(next) };
  }

  if (node.type === 'list') return { ...node, items: node.items.map(next) };

  if (node.type !== 'text') return node;

  const index = slots.found.findIndex(
    (_media, at) => slotText({ slots, index: at }) === node.content,
  );
  const media = slots.found[index];

  return media === undefined ? node : asResolved(media);
}

/**
 * What to draw for a wire tree by a UI that announced `media`: the fallback algorithm of the spec
 * as `resolveCore` has it, except that a `media` component that passes its schema is kept, at the
 * root or in any stack, section or list, instead of degrading to its section. Everything else,
 * including a media component that is not valid, is exactly what `resolveCore` makes of it, so a
 * UI that announces nothing never calls this.
 */
export function resolveWithMedia(node: unknown): ViewComponent {
  const slots: Slots = { found: [], nonce: globalThis.crypto.randomUUID() };
  const stood = resolveCore(slotted({ node, slots, depth: 0 }));

  return slots.found.length === 0 ? stood : unslotted({ node: stood, slots });
}
