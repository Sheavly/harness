import { useEffect, useState } from 'react';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { WebClient } from '../ports/ports.types.js';

/**
 * The title the server gave a conversation, read once when the page opens it; none until then, and
 * none for a server that does not answer (the header then says it is untitled). It is text and is
 * drawn as text.
 */
export function useConversationTitle(params: {
  client: WebClient;
  id: ConversationId;
}): string | undefined {
  const { client, id } = params;
  const [title, setTitle] = useState<string | undefined>(undefined);

  useEffect(() => {
    const stop = new AbortController();

    client.call('getConversation', { id, signal: stop.signal }).then(
      (details) => {
        setTitle(details.title);
      },
      (caughtError: unknown) => {
        // The title is a nicety: a server that does not answer leaves the header untitled.
        if (!(caughtError instanceof Error)) throw caughtError;
      },
    );

    return () => {
      stop.abort();
    };
  }, [client, id]);

  return title;
}
