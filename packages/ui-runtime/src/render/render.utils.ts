import type { CoreComponentType, ViewComponent } from '@sheavly/protocol/view/view.types';
import type { Catalogue, Renderer, WidthClass } from '../catalogue/catalogue.types.js';
import type { LiveReader } from '../live/live.types.js';

/** The components a container holds as its own children, in order. */
function childrenOf(component: ViewComponent): readonly ViewComponent[] {
  switch (component.type) {
    case 'stack':
    case 'section':
      return component.children;
    case 'list':
      return component.items;
    case 'confirm':
      return [component.child];
    default:
      return [];
  }
}

/**
 * Draws a tree `resolve` returned with a UI's catalogue: each component's renderer is called with
 * the component, its rendered children and the context. The catalogue is called only with core
 * components, the ones it must have a renderer for, because `resolve` leaves no other. It recurses
 * as deep as the tree, which `resolve` bounds; a hand-built tree of 100,000 levels overflows the
 * stack. `live` is the reader of the live sources the view binds to, handed to every renderer in
 * the context; leave it out when the caller follows none.
 */
export function renderTree<Out>(params: {
  catalogue: Catalogue<Out>;
  root: ViewComponent;
  widthClass: WidthClass;
  live?: LiveReader;
}): Out {
  const { catalogue, root, widthClass, live } = params;
  const context = { widthClass, render, ...(live && { live }) };

  function render(component: ViewComponent): Out {
    // `component.type` is known to be a key of the catalogue, but the compiler cannot tie the
    // renderer it picks to the component's own variant, so the pairing is stated once here.
    const renderer = catalogue[component.type] as Renderer<CoreComponentType, Out>;

    return renderer({
      component,
      children: () => childrenOf(component).map(render),
      context,
    });
  }

  return render(root);
}
