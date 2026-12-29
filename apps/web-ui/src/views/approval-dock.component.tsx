import { ViewFrame } from '@sheavly/ui-react/surface/view-frame.helper';
import { LAYOUT_TEXT } from './views.constants.js';
import type { ViewListProps } from './views.types.js';

/**
 * What waits for the user's answer, docked above the prompt box where nothing scrolls it away: a
 * command that wants to run is the one thing the conversation cannot go on without. Each is the
 * runtime's own view of the request (the real command, what a grant keeps, exactly the options
 * offered), drawn in its frame like any other. The count is an alert, so it is announced when the
 * first one arrives.
 */
export function ApprovalDock(props: ViewListProps) {
  const { views } = props;

  return (
    <section className="sw-approvals" aria-label={LAYOUT_TEXT.approvals} data-tone="warning">
      <p className="sw-approvals-title" role="alert">
        {views.length} {LAYOUT_TEXT.approvals.toLowerCase()}
      </p>
      <div className="sw-approvals-list">
        {views.map((view) => (
          <ViewFrame key={view.key} view={view} />
        ))}
      </div>
    </section>
  );
}
