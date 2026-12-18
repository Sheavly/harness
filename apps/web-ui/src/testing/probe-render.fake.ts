import { createElement, type ReactNode } from 'react';
import type { ReactCatalogueComponent } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import type { RenderContext } from '@sheavly/ui-runtime/catalogue/catalogue.types';

/**
 * A runtime renderer that draws `Entry` as a React element, so React calls it as a component and
 * its hooks run in its own place, not inside the runtime's render pass (`defineReactCatalogue`
 * does the same for a map of components, but takes no renderer of the minimal catalogue).
 */
export function rendered<Component>(Entry: ReactCatalogueComponent<Component>) {
  return (params: {
    component: Component;
    children(): ReactNode[];
    context: RenderContext<ReactNode>;
  }): ReactNode =>
    createElement(
      Entry,
      { component: params.component, context: params.context },
      ...params.children(),
    );
}
