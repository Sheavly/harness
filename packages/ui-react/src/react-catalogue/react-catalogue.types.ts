import type { ReactNode } from 'react';
import type { CoreComponentType, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type {
  ExtendedComponent,
  ExtendedComponentType,
  RenderContext,
} from '@sheavly/ui-runtime/catalogue/catalogue.types';

/**
 * What a component of a React catalogue receives as its props: the resolved wire component, its
 * children already rendered (`undefined` when it has none, else one node or several: render it as
 * `{children}`) and the runtime's render context (the width class, and `render` for a component it
 * holds apart from its children: a table cell, a `kv` value, a section action).
 */
export type ReactCatalogueProps<Component> = {
  component: Component;
  children?: ReactNode;
  context: RenderContext<ReactNode>;
};

/** A function component of a React catalogue: synchronous, as `renderTree` draws it in one pass. */
export type ReactCatalogueComponent<Component> = (
  props: ReactCatalogueProps<Component>,
) => ReactNode;

/**
 * What a React UI supplies, one component for each core component (a map that omits one does not
 * compile) and optionally one for each extended component it can draw, which is what it announces.
 * Each is a real React component, so it may use hooks.
 */
export type ReactCatalogueComponents = {
  [T in CoreComponentType]: ReactCatalogueComponent<ViewComponentOf<T>>;
} & {
  [T in ExtendedComponentType]?: ReactCatalogueComponent<ExtendedComponent<T>>;
};
