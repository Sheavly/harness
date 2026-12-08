import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { ViewButtons } from './view-buttons.component.js';

/**
 * The `button` component, drawn and inert: `[ label ]`, with `▸` before the label of a `primary`
 * one, `·` for `subtle` and `✗` for `danger`, so the style reads without colour. The schema has
 * no disabled state, and the action it names is a wire value, not a label: neither is drawn.
 */
export function ButtonView(props: { component: ViewComponentOf<'button'> }) {
  return <ViewButtons buttons={[props.component]} />;
}
