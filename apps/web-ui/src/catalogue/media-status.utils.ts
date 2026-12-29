import type { FrameStatus } from '@sheavly/ui-runtime/frames/frames.types';
import { FRAME_REFUSAL_WORDS } from '../images/images.constants.js';
import type { FrameState } from '../images/images.types.js';
import { MEDIA_TEXT } from './catalogue.constants.js';

/**
 * The one line that says where a live view stands, in the page's own words, or nothing while it is
 * showing pictures: the stream cannot be followed here, it ended or was lost (the last picture
 * stays), a picture was refused and why, or the first one has not come. Nothing of what the
 * stream sent is in it.
 */
export function mediaStatusOf(params: {
  frame: FrameState;
  stream: FrameStatus;
}): string | undefined {
  const { frame, stream } = params;

  if (stream === 'unavailable') return MEDIA_TEXT.unavailable;

  // A picture that is refused is what the user sees, whether or not the stream has since ended.
  if (frame.status === 'refused') {
    return `${MEDIA_TEXT.refused}: ${FRAME_REFUSAL_WORDS[frame.reason]}`;
  }

  if (stream === 'ended') return MEDIA_TEXT.ended;

  if (stream === 'failed') return MEDIA_TEXT.failed;

  return frame.status === 'none' ? MEDIA_TEXT.waiting : undefined;
}
