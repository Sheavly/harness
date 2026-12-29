import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { ViewComponent, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { viewKeySchema } from '@sheavly/protocol/view/view.validator';
import {
  holdsHeaderRules,
  viewHeaderShape,
  viewRootSchema,
} from '@sheavly/protocol/views/views.validator';
import type { PresentedView } from '../presenters/presenters.types.js';

/**
 * What is wrong with a presented view against the wire: its root is not a valid view root, its key
 * is not a view key, its header breaks the surface rules or its owner is not the harness. Empty
 * when it could be put on the views channel as it is.
 */
export function presentedViewProblems(view: PresentedView): string[] {
  const { root, ...header } = view;
  const problems: string[] = [];

  if (!viewRootSchema.safeParse(root).success) problems.push('the root is not a wire view');

  if (!viewKeySchema.safeParse(header.key).success) problems.push('the key is not a view key');

  if (header.title !== undefined && !viewHeaderShape.title.safeParse(header.title).success) {
    problems.push('the title is not a view title');
  }

  if (!holdsHeaderRules(header)) problems.push('the header breaks the surface rules');

  if (header.owner.by !== 'harness') problems.push('the owner is not the harness');

  return problems;
}

/** The components held directly by `component`: its children, items, section actions and a confirm's child. */
function heldBy(component: ViewComponent): ViewComponent[] {
  const held: ViewComponent[] = [];

  // A section's buttons are in its header: they come before what it holds.
  if (component.type === 'section') held.push(...(component.actions ?? []));

  if ('children' in component) held.push(...component.children);

  if ('items' in component && component.type === 'list') held.push(...component.items);

  if (component.type === 'confirm') held.push(component.child);

  return held;
}

/** Every component of `type` in the tree, in document order: what a test asserts a view holds. */
export function componentsOf<T extends ViewComponent['type']>(params: {
  root: ViewComponent;
  type: T;
}): ViewComponentOf<T>[] {
  const { root, type } = params;
  const found: ViewComponentOf<T>[] = [];
  const pending: ViewComponent[] = [root];

  while (pending.length > 0) {
    const next = pending.shift();

    if (next === undefined) break;

    if (next.type === type) found.push(next as ViewComponentOf<T>);

    pending.unshift(...heldBy(next));
  }

  return found;
}

/** What a core-only text UI shows of a presented view: the protocol's own plain-text rendering. */
export function presentedText(view: PresentedView): string {
  return viewText(view.root);
}
