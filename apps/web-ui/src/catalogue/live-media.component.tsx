import type { KeyboardEvent, MouseEvent } from 'react';
import type { AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';
import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { MediaHandle } from '@sheavly/ui-react/media/media.types';
import { useViewRef } from '@sheavly/ui-react/view-ref/view-ref.helper';
import { useCheckedFrame } from '../images/checked-frame.helper.js';
import { useApprovalsWaiting } from './approvals-waiting.helper.js';
import { useReleaseWhenAway } from './capture-release.helper.js';
import { CaptureIndicator } from './capture-indicator.component.js';
import { useCapturedKeys } from './captured-keys.helper.js';
import { MEDIA_TEXT } from './catalogue.constants.js';
import { useKeptFrame } from './kept-frames.helper.js';
import { aspectWordOf } from './look.utils.js';
import { MediaPicture } from './media-picture.component.js';
import { mediaStatusOf } from './media-status.utils.js';
import { useSlotToken } from './slot-token.helper.js';
import { useMediaStage } from './use-media-stage.helper.js';

/**
 * A key held down repeats its key down, and on a button a repeated Enter is a repeated click: so a
 * capture the user ended with Escape would begin again under the same held key. Only a fresh press
 * may capture, so a repeat is stopped here, before the browser clicks the button for it.
 */
function refuseRepeat(event: KeyboardEvent<HTMLButtonElement>): void {
  if (event.repeat) event.preventDefault();
}

/**
 * The live view of a media component the runtime mounted (`handle` is its `useMedia`): the picture
 * of its stream, the poster before the first frame, and the user's input over it, sent to the
 * view's own action through the runtime. The picture is one button, so it is reached and operated
 * from the keyboard: a click or Enter on it is the user's own gesture that captures the keyboard
 * (`isTrusted` is what the runtime checks, so no script and no extension can), and while captured
 * the indicator beside it says so, the page's shortcuts are suspended (`useCapturedKeys`) and
 * Escape, a blur, a hidden tab and leaving the page give the keyboard back. Pointer and wheel go
 * without capture, as the view offered them. Whatever the stream sends is drawn only as a checked
 * picture, never as markup, and what the user is told here is the page's own words.
 */
export function LiveMedia(props: {
  handle: MediaHandle;
  alt: string;
  /** The name of the stream it is bound to, which keys the picture the page keeps. */
  stream: string;
  aspect: { w: number; h: number };
  poster?: AttachmentRef;
}) {
  const { handle, stream, aspect, poster } = props;
  const { snapshot, capture, release, send } = handle;
  const { owner } = useViewRef('LiveMedia');
  const approvals = useApprovalsWaiting();
  const heard = useKeptFrame({ owner, stream, frame: snapshot.frame.frame });
  // A stream the runtime says is not there shows no picture, kept or not.
  const frame = useCheckedFrame(snapshot.frame.status === 'unavailable' ? undefined : heard);
  const stage = useMediaStage({ send });
  const noteId = useSlotToken('capture');
  const { captured } = snapshot;
  const canCapture = snapshot.accepts.some((kind) => kind === 'key' || kind === 'text');
  const status = mediaStatusOf({ frame, stream: snapshot.frame.status });
  const alt = safeText(props.alt);

  const letGo = useCapturedKeys({ captured, send, release });

  useReleaseWhenAway({ captured, release: letGo });

  const activate = (event: MouseEvent<HTMLButtonElement>) => {
    if (!canCapture || captured) return;

    // Enter on a focused button clicks it with no pointer: that is the keyboard's own way in.
    const via = event.detail === 0 ? 'Enter' : 'click';

    if (capture({ via, trusted: event.isTrusted }).ok) event.currentTarget.focus();
  };

  return (
    <figure className="sw-media" data-state="live">
      <button
        ref={stage.ref}
        type="button"
        className="sw-media-stage"
        aria-label={`${alt}: ${MEDIA_TEXT.picture}`}
        aria-describedby={noteId}
        aria-pressed={captured}
        data-captured={captured}
        data-aspect={aspectWordOf(aspect)}
        onClick={activate}
        onKeyDown={refuseRepeat}
        onBlur={letGo}
        {...stage.props}
      >
        <MediaPicture frame={frame} aspect={aspect} {...(poster && { poster })} />
      </button>
      <figcaption>{alt}</figcaption>
      {status !== undefined && (
        <p className="sw-media-status" role="status">
          {status}
        </p>
      )}
      <CaptureIndicator
        token={noteId}
        captured={captured}
        canCapture={canCapture}
        owner={owner}
        approvals={approvals}
      />
    </figure>
  );
}
