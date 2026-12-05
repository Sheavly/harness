import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { IndexedComponent } from '../simulation/simulation.types.js';

function isComponent(value: unknown): value is ViewComponent {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function plain(components: readonly unknown[]): IndexedComponent[] {
  return components.filter(isComponent).map((component) => ({ component }));
}

/** The components directly inside one: containers' children, actions, cells, a confirm's child. */
function childrenOf(component: ViewComponent): IndexedComponent[] {
  switch (component.type) {
    case 'stack':
      return plain(component.children);
    case 'section':
      return plain([...(component.actions ?? []), ...component.children]);
    case 'list':
      return plain(component.items);
    case 'kv':
      return plain(component.items.map(({ value }) => value));
    case 'table':
      return plain(
        component.rows.flatMap((row) => [...Object.values(row.cells), ...(row.actions ?? [])]),
      );
    case 'confirm':
      return [{ component: component.child, gatedBy: component.id }];
    default:
      return [];
  }
}

/** Every component of the view that has an id, by id; a confirm's child knows its confirm. */
export function indexComponents(root: ViewComponent): Map<string, IndexedComponent> {
  const index = new Map<string, IndexedComponent>();
  const pending: IndexedComponent[] = [{ component: root }];

  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (item.component.id !== undefined) index.set(item.component.id, item);

    pending.push(...childrenOf(item.component));
  }

  return index;
}
