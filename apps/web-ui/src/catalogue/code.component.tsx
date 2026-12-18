import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { codeLinesOf } from './code-lines.utils.js';
import { InlineRuns } from './inline-runs.component.js';

/**
 * The `code` component: an optional title over a block of numbered lines. Each line is a text node
 * and the number beside it is the stylesheet's, so copying the code copies no numbers. A highlighted
 * line is in a `<mark>`, which a screen reader announces, as well as the marker the stylesheet
 * draws, so colour is not the only signal. The block is a keyboard-focusable scroll region, so a
 * long line can be read without a pointer. At most 2,000 lines are drawn, and the rest are counted.
 */
export function Code(props: ReactCatalogueProps<ViewComponentOf<'code'>>) {
  const { component } = props;
  const { lines, hidden } = codeLinesOf(component);

  return (
    <figure className="sw-code" data-wrap={component.wrap ? 'wrap' : 'scroll'}>
      {component.title !== undefined && (
        <figcaption>
          <InlineRuns inline={component.title} />
        </figcaption>
      )}
      <pre className="sw-code-block" tabIndex={0}>
        <code>
          {lines.map(({ number, text, highlighted }) => (
            <span key={number} className="sw-code-line" data-line={number}>
              {highlighted ? <mark>{text}</mark> : text}
              {'\n'}
            </span>
          ))}
        </code>
      </pre>
      {hidden > 0 && <p className="sw-code-cut">{hidden} more lines not shown</p>}
    </figure>
  );
}
