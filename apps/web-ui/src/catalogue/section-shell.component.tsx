import type { SectionShellProps } from './catalogue.types.js';
import { SectionDepthProvider, useSectionDepth } from './section-depth.helper.js';

/**
 * What every section draws: a labelled region with its heading, the buttons the view gave it and
 * its body. Its children are drawn one section deeper, so a section inside it takes the next
 * heading level. A body that has an `id` belongs to a disclosure button and is `hidden` when
 * folded, which takes it out of the page and the accessibility tree.
 */
export function SectionShell(props: SectionShellProps) {
  const { tag: Heading, headingToken, heading, actions, widthClass, children, body } = props;
  const depth = useSectionDepth();

  return (
    <section className="sw-section" aria-labelledby={headingToken} data-width={widthClass}>
      <Heading id={headingToken} className="sw-section-title">
        {heading}
      </Heading>
      {actions.length > 0 && (
        <div role="group" aria-labelledby={headingToken} className="sw-section-actions">
          {actions}
        </div>
      )}
      <div
        className="sw-section-body"
        {...(body !== undefined && { id: body.token, hidden: !body.open })}
      >
        <SectionDepthProvider value={depth + 1}>{children}</SectionDepthProvider>
      </div>
    </section>
  );
}
