import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { sameElements } from '../runtime/same-elements.utils.js';

/**
 * The components a component holds that can themselves hold a log: the children of a stack and of a
 * section, the items of a list. It is the one place that says so; a component a log cannot stand in
 * (a table's cell, a confirm's child, a section's action) is not looked in. A test derives the
 * places a log may stand from the wire schemas and fails when this misses one.
 */
export function childrenHeld(component: ViewComponent): readonly ViewComponent[] {
  if (component.type === 'stack' || component.type === 'section') return component.children;

  return component.type === 'list' ? component.items : [];
}

/**
 * The component with each of the children `childrenHeld` names replaced by `map` of it; the same
 * object when no child changed, so what is unchanged stays equal by identity.
 */
export function withChildrenHeld(params: {
  component: ViewComponent;
  map: (child: ViewComponent) => ViewComponent;
}): ViewComponent {
  const { component, map } = params;

  if (component.type === 'stack' || component.type === 'section') {
    const children = component.children.map(map);

    return sameElements({ a: component.children, b: children })
      ? component
      : { ...component, children };
  }

  if (component.type === 'list') {
    const items = component.items.map(map);

    return sameElements({ a: component.items, b: items }) ? component : { ...component, items };
  }

  return component;
}
