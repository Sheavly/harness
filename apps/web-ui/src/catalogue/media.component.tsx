import { useContext } from 'react';
import type { ComponentId } from '@sheavly/protocol/view/view.types';
import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import { mediaSchema } from '@sheavly/protocol/view/view-media.validator';
import type { MediaComponent } from '@sheavly/protocol/view/media.types';
import type { ExtendedComponent } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { useMedia } from '@sheavly/ui-react/media/media.helper';
import { ViewRefContext } from '@sheavly/ui-react/view-ref/view-ref.helper';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { LiveMedia } from './live-media.component.js';
import { MediaStill } from './media-still.component.js';

/** A media component of a held view, that the runtime may or may not give a session. */
function BoundMedia(props: { media: MediaComponent; id: ComponentId }) {
  const { media, id } = props;
  const handle = useMedia({ id });

  if (handle.snapshot.frame.status === 'idle') return <MediaStill media={media} />;

  return (
    <LiveMedia
      handle={handle}
      alt={media.alt}
      stream={media.source.stream}
      aspect={media.aspect}
      {...(media.poster && { poster: media.poster })}
    />
  );
}

/**
 * The `media` component, which the page announces by registering it: the runtime hands it the
 * component itself, valid and with no children (wherever a stack, a section or a list holds one),
 * and keeps the degradation for a UI that did not announce it. What arrives is read once more
 * against the protocol's schema (its type here is only a name), and one that is not valid is its
 * title alone. A valid one that cannot be live (it has no `id`, it is drawn outside a view the page
 * holds, or the runtime gave it no session: another extension's stream, a view not held) is drawn
 * as a UI without media draws it. Nothing else, no section and no id, ever becomes a live view.
 */
export function Media(props: ReactCatalogueProps<ExtendedComponent<'media'>>) {
  const viewRef = useContext(ViewRefContext);
  const parsed = mediaSchema.safeParse(props.component);

  if (!parsed.success) {
    const { alt } = props.component;

    return <p className="sw-media-title">{typeof alt === 'string' ? safeText(alt) : ''}</p>;
  }

  const media = parsed.data;

  if (viewRef === undefined || media.id === undefined) return <MediaStill media={media} />;

  return <BoundMedia media={media} id={media.id} />;
}
