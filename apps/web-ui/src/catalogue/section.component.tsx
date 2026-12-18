import { Fragment } from 'react';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { CollapsibleSection } from './collapsible-section.component.js';
import { InlineRuns } from './inline-runs.component.js';
import { useSectionDepth } from './section-depth.helper.js';
import { headingTagOf } from './section-level.utils.js';
import { SectionShell } from './section-shell.component.js';
import { useSlotToken } from './slot-token.helper.js';

/**
 * The `section` component: a titled region whose heading level follows how deep it sits, with the
 * buttons the view gave it (at most 4, drawn by the runtime) and its children. A section the view
 * lets fold, and that has an id to keep its state under, is a disclosure; one without an id is
 * drawn open and inert, since nothing could remember that the user folded it.
 */
export function Section(props: ReactCatalogueProps<ViewComponentOf<'section'>>) {
  const { component, children, context } = props;
  const depth = useSectionDepth();
  const headingToken = useSlotToken('heading');
  const bodyToken = useSlotToken('body');
  const folds = component.collapsible !== undefined && component.id !== undefined;
  // The title of a section that folds is the content of a button, where an anchor may not stand.
  const title = <InlineRuns inline={component.title} plain={folds} />;
  const shell = {
    tag: headingTagOf({ level: component.level, depth }),
    headingToken,
    actions: (component.actions ?? []).map((action, index) => (
      // The buttons are the view's own, in a fixed order.
      <Fragment key={index}>{context.render(action)}</Fragment>
    )),
    widthClass: context.widthClass,
    children,
  };

  if (folds && component.collapsible !== undefined && component.id !== undefined) {
    return (
      <CollapsibleSection
        id={component.id}
        startsOpen={component.collapsible === 'open'}
        bodyToken={bodyToken}
        title={title}
        shell={shell}
      />
    );
  }

  return <SectionShell {...shell} heading={title} />;
}
