import { Surface } from '@sheavly/ui-react/surface/surface.helper';
import { useViews } from '@sheavly/ui-react/views/views.helper';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { ApprovalDock } from './approval-dock.component.js';
import { NotificationTray } from './notification-tray.component.js';
import { SidePanels } from './side-panels.component.js';
import { TranscriptPane } from './transcript-pane.component.js';
import { APPROVAL_KEY_PREFIX, LAYOUT_TEXT, VIEWS_LOST_TEXT } from './views.constants.js';
import type { ChatLayoutProps } from './views.types.js';

/** An approval waiting for an answer: the harness's own panel view of a request. */
function isApproval(view: ResolvedView): boolean {
  return view.owner.by === 'harness' && view.key.startsWith(APPROVAL_KEY_PREFIX);
}

/**
 * Where each surface goes on the page: the status bar under the header, the transcript filling
 * what is left (the only part that scrolls), the panels beside it or folded under it, the approvals
 * docked above the prompt box, and the notifications over the corner. The header and the prompt
 * box are the page's own and arrive as they are. Drawn inside the runtime's provider.
 */
export function ChatLayout(props: ChatLayoutProps) {
  const { header, composer, leftOut = 0, onDismiss, lost } = props;
  const status = useViews('status');
  const notices = useViews('notification');
  const panels = useViews('panel');
  const approvals = panels.filter(isApproval);
  const others = panels.filter((view) => !isApproval(view));

  return (
    <div className="sw-chat">
      {header}
      {status.length > 0 && (
        <section className="sw-statusbar" aria-label={LAYOUT_TEXT.status}>
          <Surface name="status" />
        </section>
      )}
      {lost && <p role="status">{VIEWS_LOST_TEXT}</p>}
      <div className="sw-chat-body">
        <TranscriptPane leftOut={leftOut} />
        {others.length > 0 && <SidePanels views={others} />}
      </div>
      {approvals.length > 0 && <ApprovalDock views={approvals} />}
      {notices.length > 0 && <NotificationTray views={notices} onDismiss={onDismiss} />}
      {composer}
    </div>
  );
}
