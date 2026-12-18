import { useMemo } from 'react';
import { UiRuntimeProvider } from '@sheavly/ui-react/provider/provider.helper';
import { Surface } from '@sheavly/ui-react/surface/surface.helper';
import { ViewFrame } from '../catalogue/view-frame.component.js';
import { webCatalogue } from '../catalogue/web-catalogue.utils.js';
import { ImageLoaderProvider } from '../images/image-loader.helper.js';
import { attachmentLoaderOf } from '../ports/attachment-loader.helper.js';
import { useConversationKey } from './use-conversation-key.helper.js';
import { useFittedRuntime } from './use-fitted-runtime.helper.js';
import { useViewsFeed } from './use-views-feed.helper.js';
import { useWidthClass } from './use-width-class.helper.js';
import { VIEWS_LOST_TEXT } from './views.constants.js';
import type { ConversationViewsProps } from './views.types.js';

/**
 * The views of one conversation, drawn into a box that fits its container: the page's catalogue
 * and frame, the transcript surface, and the loader that gives an image its bytes through the
 * client. The width class comes from the container's own size (`narrow` below 480 px, `wide` from
 * 1024 px), and a change of class makes a new runtime that replaces the old one once it is filled,
 * so what was typed into a form or opened is lost when the box crosses a threshold. Mount it
 * with `createRoot` and never hydrate it. A changed `id` or `client` starts over by itself: the old
 * conversation's runtime is closed, its watch aborted and its views and images gone before the new
 * one draws anything, and nothing of the old one is kept until the new one is filled (that rule is
 * for a width change of the same conversation). Unmounting closes the runtime, which lets go of
 * the views watch.
 */
export function ConversationViews(props: ConversationViewsProps) {
  const key = useConversationKey(props);

  return <ConversationBox key={key} client={props.client} id={props.id} />;
}

/** The part that holds one conversation's runtime, feed and loader: remounted for another one. */
function ConversationBox(props: ConversationViewsProps) {
  const { client, id } = props;
  const { watch, widthClass } = useWidthClass();
  const { feed, lost } = useViewsFeed({ client, id });
  const runtime = useFittedRuntime({ client, id, feed, widthClass });
  const loader = useMemo(() => attachmentLoaderOf({ client, id }), [client, id]);

  return (
    <div className="sw-conversation" ref={watch}>
      {runtime && (
        <UiRuntimeProvider runtime={runtime} catalogue={webCatalogue} frame={ViewFrame}>
          <ImageLoaderProvider value={loader}>
            <Surface name="transcript" />
          </ImageLoaderProvider>
        </UiRuntimeProvider>
      )}
      {lost && <p role="status">{VIEWS_LOST_TEXT}</p>}
    </div>
  );
}
