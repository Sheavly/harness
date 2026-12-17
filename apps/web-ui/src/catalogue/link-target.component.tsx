import type { LinkDestination, LinkTargetProps } from './catalogue.types.js';
import { linkDestinationOf } from './link-target.utils.js';

/**
 * A link, as the `link` component and a run of text with a link both draw it, so the rule is kept
 * in one place: the destination is always printed beside the label, in angle brackets, whatever
 * the label says. A destination the browser may follow is an anchor that opens in another tab and
 * hands that tab nothing (`noopener noreferrer`), and a `mailto:` stays on the page. Anything else
 * is shown and not followed. A label that is the destination is not said twice, and a link with no
 * label shows the destination as its own text.
 */
export function LinkTarget(props: LinkTargetProps) {
  const { target, children, followable = true } = props;
  const found = linkDestinationOf(target);
  const destination: LinkDestination =
    followable || found.kind === 'text' ? found : { kind: 'text', shown: found.shown };
  const label = children === destination.shown || children === '' ? undefined : children;
  const printed = <span className="sw-link-destination">{`<${destination.shown}>`}</span>;

  if (destination.kind === 'text') {
    return (
      <span className="sw-link">
        {label !== undefined && <>{label} </>}
        {printed}
      </span>
    );
  }

  return (
    <span className="sw-link">
      <a
        className="sw-link-anchor"
        href={destination.href}
        rel="noopener noreferrer"
        {...(destination.external && { target: '_blank' })}
      >
        {label ?? destination.shown}
      </a>
      {label !== undefined && <> {printed}</>}
    </span>
  );
}
