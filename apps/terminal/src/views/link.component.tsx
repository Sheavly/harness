import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { ViewLink } from './view-link.component.js';

/**
 * The `link` component: label and destination, both always visible (see `ViewLink`); an OSC 8
 * link only for a checked URL on a terminal that opens links, text for every other target.
 */
export function LinkView(props: { component: ViewComponentOf<'link'> }) {
  const { to, label } = props.component;

  return <ViewLink target={to} {...(label !== undefined && { label })} />;
}
