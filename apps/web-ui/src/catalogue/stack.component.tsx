import { STACK_GAPS } from '@sheavly/protocol/view/component.constants';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { DEFAULT_STACK_GAP } from './catalogue.constants.js';

/**
 * The `stack` component: its children one after the other, `gap` apart. The reading order is the
 * tree order and the stack adds no role, so a screen reader reads it as the children. The gap is
 * one of the protocol's three words, checked again here, and the stylesheet gives each its size.
 */
export function Stack(props: ReactCatalogueProps<ViewComponentOf<'stack'>>) {
  const { component, children } = props;
  const gap = STACK_GAPS.find((one) => one === component.gap) ?? DEFAULT_STACK_GAP;

  return (
    <div className="sw-stack" data-gap={gap}>
      {children}
    </div>
  );
}
