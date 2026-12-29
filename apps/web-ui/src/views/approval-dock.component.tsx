import { ViewFrame } from '@sheavly/ui-react/surface/view-frame.helper';
import { CHAT_TEXT } from '../chat/chat.constants.js';
import { LAYOUT_TEXT } from './views.constants.js';
import type { ApprovalDockProps } from './views.types.js';

/**
 * What waits for the user's answer, docked above the prompt box where nothing scrolls it away: a
 * command that wants to run is the one thing the conversation cannot go on without. Each is the
 * runtime's own view of the request (the real command, what a grant keeps, exactly the options
 * offered), drawn in its frame like any other. The count is an alert, so it is announced when the
 * first one arrives. When the conversation ended or its stream is lost the buttons are disabled
 * (a disabled `fieldset` disables them all) and the dock says why; before, they stayed live and an
 * answer reached a server that refused it, or answered a request the page could no longer see
 * resolve. Approvals the runtime had no room to draw are counted, with a way to skip them.
 */
export function ApprovalDock(props: ApprovalDockProps) {
  const { views, hidden, lockedReason, onSkip } = props;
  const locked = lockedReason !== undefined;

  return (
    <section className="sw-approvals" aria-label={LAYOUT_TEXT.approvals} data-tone="warning">
      <p className="sw-approvals-title" role="alert">
        {views.length + hidden.length} {LAYOUT_TEXT.approvals.toLowerCase()}
      </p>
      {locked && (
        <p className="sw-approvals-locked" role="status">
          {lockedReason}
        </p>
      )}
      {hidden.length > 0 && (
        <p className="sw-approvals-hidden">
          {hidden.length} {CHAT_TEXT.hiddenApprovals}{' '}
          <button
            type="button"
            className="sw-button"
            data-style="danger"
            disabled={locked}
            onClick={() => {
              onSkip(hidden.map(({ id }) => id));
            }}
          >
            {CHAT_TEXT.skipHidden}
          </button>
        </p>
      )}
      <fieldset className="sw-approvals-list" disabled={locked}>
        {views.map((view) => (
          <ViewFrame key={view.key} view={view} />
        ))}
      </fieldset>
    </section>
  );
}
