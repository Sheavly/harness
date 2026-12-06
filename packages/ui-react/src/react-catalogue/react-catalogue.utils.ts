import { createElement, type ReactNode } from 'react';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type {
  Catalogue,
  ExtendedComponent,
  RenderContext,
} from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { ReactCatalogueComponent, ReactCatalogueComponents } from './react-catalogue.types.js';

/** Any one entry of the map: the compiler cannot tie each key to its own component type in a loop. */
type AnyEntry = ReactCatalogueComponent<ViewComponent | ExtendedComponent>;

/**
 * A runtime renderer that draws `entry` as a React element, so React calls it as a component
 * (it may use hooks, and shows by its name in React's tools). The children are passed as the
 * element's own children, which needs no keys.
 */
function rendererOf(entry: AnyEntry) {
  return (params: {
    component: ViewComponent | ExtendedComponent;
    children(): ReactNode[];
    context: RenderContext<ReactNode>;
  }): ReactNode =>
    createElement(
      entry,
      { component: params.component, context: params.context },
      ...params.children(),
    );
}

/**
 * Builds the `Catalogue<ReactNode>` a `UiRuntimeProvider` takes from React components. It is a thin
 * adapter over `defineCatalogue`, which stays the one place that requires every core component,
 * checks that each is an own function and freezes the result: a map that omits a core component
 * does not compile, and a JavaScript caller gets the `TypeError` `defineCatalogue` throws, naming
 * what is missing. What the catalogue announces is derived from its keys (`capabilitiesOf`).
 *
 * Only the map's own enumerable keys are used. A value that is not a function is passed on as it
 * is, for `defineCatalogue` to refuse.
 *
 * @throws TypeError when a core component has no component of its own, or an extended key holds
 * anything but an own function.
 */
export function defineReactCatalogue(components: ReactCatalogueComponents): Catalogue<ReactNode> {
  const renderers: Record<string, unknown> = {};

  for (const [type, entry] of Object.entries(components)) {
    renderers[type] = typeof entry === 'function' ? rendererOf(entry as AnyEntry) : entry;
  }

  // `defineCatalogue` checks at run time what the type states: every core key holds a function.
  return defineCatalogue(renderers as Catalogue<ReactNode>);
}
