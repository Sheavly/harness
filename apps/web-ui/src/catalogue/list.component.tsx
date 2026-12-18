import { Children } from 'react';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';

/**
 * The `list` component: an ordered or unordered list, one item for each component the runtime
 * drew. The numbers of an ordered list are the browser's own, so a screen reader says the position.
 */
export function List(props: ReactCatalogueProps<ViewComponentOf<'list'>>) {
  const { component, children } = props;
  const items = Children.map(children, (item) => <li>{item}</li>);

  return component.ordered ? (
    <ol className="sw-list">{items}</ol>
  ) : (
    <ul className="sw-list">{items}</ul>
  );
}
