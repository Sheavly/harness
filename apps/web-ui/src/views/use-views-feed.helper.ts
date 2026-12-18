import { useMemo, useState } from 'react';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { WebClient } from '../ports/ports.types.js';
import { viewFeedOf } from '../ports/view-feed.helper.js';

/**
 * The views of a conversation as one feed every runtime of the page shares, and whether it has
 * been lost (a closed conversation, a stream that could not be resumed). A lost feed is that of
 * the client and conversation given now: another conversation starts afresh. The feed opens its
 * watch only when a runtime subscribes, so making it costs nothing.
 */
export function useViewsFeed(params: { client: WebClient; id: ConversationId }): {
  feed: ViewFeed;
  lost: boolean;
} {
  const { client, id } = params;
  const [lostFeed, setLostFeed] = useState<ViewFeed | undefined>(undefined);
  const feed = useMemo(() => {
    const made: ViewFeed = viewFeedOf({
      client,
      id,
      onFailure: () => {
        setLostFeed(made);
      },
    });

    return made;
  }, [client, id]);

  return { feed, lost: lostFeed === feed };
}
