import type { AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';
import { useCheckedImage } from '../images/checked-image.helper.js';
import type { FrameState } from '../images/images.types.js';
import { aspectWordOf } from './look.utils.js';

type Aspect = { w: number; h: number };

/** What the room for the picture is before there is one: a box of its proportions, the nearest of a few words. */
function Empty(props: { aspect: Aspect }) {
  return (
    <div className="sw-media-picture" data-state="empty" data-aspect={aspectWordOf(props.aspect)} />
  );
}

/** The poster: the attachment the extension keeps fresh, checked like any image, or the empty box until it is. */
function Poster(props: { attachment: AttachmentRef; aspect: Aspect }) {
  const state = useCheckedImage(props.attachment);

  if (state.status !== 'ready') return <Empty aspect={props.aspect} />;

  return (
    <img className="sw-media-picture" data-state="poster" alt="" src={state.url} decoding="async" />
  );
}

/**
 * What a media component shows of its stream: the live frame once there is one, else the poster,
 * else a box of the right proportions. Only a `blob:` address the page made from bytes it checked
 * is ever a source, so what the stream sends is never a place to load from. The picture has no
 * alt: what it is called is the name of the control it is in.
 */
export function MediaPicture(props: { frame: FrameState; poster?: AttachmentRef; aspect: Aspect }) {
  const { frame, poster, aspect } = props;

  if (frame.status === 'ready') {
    return (
      <img className="sw-media-picture" data-state="live" alt="" src={frame.url} decoding="async" />
    );
  }

  return poster === undefined ? (
    <Empty aspect={aspect} />
  ) : (
    <Poster attachment={poster} aspect={aspect} />
  );
}
