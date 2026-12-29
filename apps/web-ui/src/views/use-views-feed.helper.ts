import { useMemo, useState } from 'react';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { WebClient } from '../ports/ports.types.js';
import { viewFeedOf } from '../ports/view-feed.helper.js';
import { webAttachedUi } from './web-capabilities.utils.js';

/**
 * The views of a conversation as one feed every runtime of the page shares, and whether it has
 * been lost (a closed conversation, a stream that could not be resumed). A lost feed is that of
 * the client and conversation given now: another conversation starts afresh. The feed opens its
 * watch only when a runtime subscribes, so making it costs nothing.
 */
export function useViewsFeed(params: {
  client: WebClient;
  id: ConversationId;
  /** A feed the caller made: it is used as it is, and its loss is the caller's to say. */
  given?: ViewFeed | undefined;
}): {
  feed: ViewFeed;
  lost: boolean;
} {
  const { client, id, given } = params;
  const [lostFeed, setLostFeed] = useState<ViewFeed | undefined>(undefined);
  const feed = useMemo(() => {
    const made: ViewFeed = viewFeedOf({
      client,
      id,
      capabilities: webAttachedUi(),
      onFailure: () => {
        setLostFeed(made);
      },
    });

    return made;
  }, [client, id]);

  return { feed: given ?? feed, lost: given === undefined && lostFeed === feed };
}
