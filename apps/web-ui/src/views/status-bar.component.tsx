import { ViewFrame } from '@sheavly/ui-react/surface/view-frame.helper';
import { LAYOUT_TEXT } from './views.constants.js';
import type { ViewListProps } from './views.types.js';

/**
 * The status bar: the first status view is the one line that is always there, and any others are
 * its detail, folded behind a toggle so the bar stays one line on a phone. Each is the runtime's
 * own view of the usage, drawn in its frame like any other.
 */
export function StatusBar(props: ViewListProps) {
  const { views } = props;
  const [line, ...detail] = views;

  if (line === undefined) return null;

  return (
    <section className="sw-statusbar" aria-label={LAYOUT_TEXT.status}>
      <ViewFrame view={line} />
      {detail.length > 0 && (
        <details className="sw-statusbar-details">
          <summary>{LAYOUT_TEXT.details}</summary>
          {detail.map((view) => (
            <ViewFrame key={view.key} view={view} />
          ))}
        </details>
      )}
    </section>
  );
}
