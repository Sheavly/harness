import { createPortal } from 'react-dom';
import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import { MEDIA_TEXT } from './catalogue.constants.js';

/** The name of whoever the user's typing goes to: the extension the host stamped on the view. */
const recipientOf = (owner: ViewOwner): string =>
  owner.by === 'extension' ? `${MEDIA_TEXT.to} ${safeText(owner.extension)}` : MEDIA_TEXT.to;

/**
 * Says whether the keyboard is captured, and plainly. While it is: a bold line that cannot be
 * mistaken for the page's own, who gets what is typed (the extension the host stamped on the view,
 * never a string of the view), how to leave, and, when an approval arrives meanwhile, that it is
 * waiting, as an alert. While it is not: how to capture, when the view can be typed into at all.
 */
export function CaptureIndicator(props: {
  token: string;
  captured: boolean;
  canCapture: boolean;
  owner: ViewOwner;
  approvals: number;
}) {
  const { token, captured, canCapture, owner, approvals } = props;

  if (!captured) {
    return (
      <p id={token} className="sw-media-capture" data-state="released" role="status">
        {canCapture ? MEDIA_TEXT.canCapture : MEDIA_TEXT.pointerOnly}
      </p>
    );
  }

  // A bar fixed to the top of the window and rendered into the body, so it is in view at any
  // size and scroll position and no ancestor of the view (a scrolling panel, a clipped box, a
  // stacking context) can hide or sit over it. What a view draws is made of the page's own
  // elements with no class or style of its own, so nothing a view holds can imitate it.
  return createPortal(
    <div
      id={token}
      className="sw-media-capture"
      data-state="captured"
      data-tone={approvals > 0 ? 'danger' : 'warning'}
      role={approvals > 0 ? 'alert' : 'status'}
    >
      <p className="sw-media-capture-title">{MEDIA_TEXT.captured}</p>
      <p>
        {recipientOf(owner)}. {MEDIA_TEXT.capturedLine}
      </p>
      {approvals > 0 && <p className="sw-media-capture-approval">{MEDIA_TEXT.approval}</p>}
    </div>,
    document.body,
  );
}
