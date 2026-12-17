import { safeLabel } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { LinkTarget } from './link-target.component.js';

/**
 * The `link` component: its label, made safe, and where it goes, which is always printed. It stands
 * on a line of its own, as every component does, so two links one after the other are two lines and
 * not one run of text; a link inside running text is drawn by the text and stays in its line.
 */
export function Link(props: ReactCatalogueProps<ViewComponentOf<'link'>>) {
  const { to, label } = props.component;

  return (
    <p className="sw-link-line">
      <LinkTarget target={to}>{label === undefined ? undefined : safeLabel(label)}</LinkTarget>
    </p>
  );
}
