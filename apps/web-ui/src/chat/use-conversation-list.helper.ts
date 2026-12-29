import { useCallback, useEffect, useState } from 'react';
import type { WebClient } from '../ports/ports.types.js';
import type { ListState } from './chat.types.js';
import { listedConversations } from './listed-conversations.utils.js';

/**
 * The conversations the server keeps, running and stored, and a way to read them again. A failure
 * is a state of the list, never an exception: the page says it could not load and offers the
 * same refresh.
 */
export function useConversationList(client: WebClient): { state: ListState; reload: () => void } {
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [round, setRound] = useState(0);
  const reload = useCallback(() => {
    setRound((before) => before + 1);
  }, []);

  useEffect(() => {
    const stop = new AbortController();

    Promise.all([
      client.call('queryStoredConversations', { body: {}, signal: stop.signal }),
      client.call('listConversations', { signal: stop.signal }),
    ]).then(
      ([stored, live]) => {
        setState({
          kind: 'ready',
          conversations: listedConversations({
            stored: stored.conversations,
            live: live.conversations,
          }),
        });
      },
      (caughtError: unknown) => {
        // A refusal or a lost connection is a state of the list; anything else is a bug.
        if (!(caughtError instanceof Error)) throw caughtError;

        if (!stop.signal.aborted) setState({ kind: 'failed' });
      },
    );

    return () => {
      stop.abort();
    };
  }, [client, round]);

  return { state, reload };
}
