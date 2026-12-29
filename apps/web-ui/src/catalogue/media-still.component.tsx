import type { MediaComponent } from '@sheavly/protocol/view/media.types';
import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import { MEDIA_TEXT } from './catalogue.constants.js';
import { MediaPicture } from './media-picture.component.js';

/**
 * A media component the page cannot make live: it has no id to bind input to, or it is not in a
 * view the page holds (a tree drawn on its own). It is drawn as every UI that does not draw media
 * draws it: the title, the poster and the line that says the live view is not here, with nothing
 * to capture and no input.
 */
export function MediaStill(props: { media: MediaComponent }) {
  const { media } = props;

  return (
    <div className="sw-media" data-state="still">
      <p className="sw-media-title">{safeText(media.alt)}</p>
      <MediaPicture
        frame={{ status: 'none' }}
        aspect={media.aspect}
        {...(media.poster && { poster: media.poster })}
      />
      <p className="sw-media-status">{MEDIA_TEXT.unavailable}</p>
    </div>
  );
}
