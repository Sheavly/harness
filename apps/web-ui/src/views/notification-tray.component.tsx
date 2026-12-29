import { ViewFrame } from '@sheavly/ui-react/surface/view-frame.helper';
import { LAYOUT_TEXT } from './views.constants.js';
import type { ViewListProps } from './views.types.js';

/**
 * The notifications, over the top corner of the page, each with a button that dismisses it when the
 * page can (a notice the page raised itself; the host expires an extension's). They are announced
 * politely: a notice is news, never a reason to take the focus.
 */
export function NotificationTray(
  props: ViewListProps & { onDismiss?: ((key: string) => void) | undefined },
) {
  const { views, onDismiss } = props;

  return (
    <section className="sw-notices" aria-label={LAYOUT_TEXT.notices} aria-live="polite">
      {views.map((view) => (
        <div className="sw-notice" key={view.key}>
          <ViewFrame view={view} />
          {onDismiss && view.owner.by === 'harness' && (
            <button
              type="button"
              className="sw-notice-dismiss"
              onClick={() => {
                onDismiss(view.key);
              }}
            >
              {LAYOUT_TEXT.dismiss}
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
