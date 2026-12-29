import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { WebClient } from '../ports/ports.types.js';
import { viewFeedOf } from '../ports/view-feed.helper.js';
import { webAttachedUi } from '../views/web-capabilities.utils.js';
import { NOT_STARTED_STATUS } from './conversation.constants.js';
import { ConversationSession } from './conversation-session.service.js';
import type { SessionStatus } from './conversation.types.js';

const quietSubscribe = () => () => undefined;
const notStarted = () => NOT_STARTED_STATUS;

/**
 * The session of one conversation, and its status as it changes. The session is made when the
 * page is on the conversation and let go of when it leaves (or when the strict-mode double effect
 * runs, which starts it twice and ends the first): nothing of it outlives the page that shows it.
 * `session` is `undefined` for the one render before it is made.
 */
export function useConversationSession(params: { client: WebClient; id: ConversationId }): {
  session: ConversationSession | undefined;
  status: SessionStatus;
  /** Reads the conversation again from its snapshots, as a reload does, in a new session. */
  reconnect: () => void;
} {
  const { client, id } = params;
  const [session, setSession] = useState<ConversationSession | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const reconnect = useCallback(() => {
    setAttempt((before) => before + 1);
  }, []);

  useEffect(() => {
    const made = new ConversationSession({
      client,
      id,
      channel: (onFailure) => viewFeedOf({ client, id, onFailure, capabilities: webAttachedUi() }),
    });

    setSession(made);
    void made.start();

    return () => {
      made.dispose();
    };
  }, [client, id, attempt]);

  const status = useSyncExternalStore(
    session?.subscribe ?? quietSubscribe,
    session?.getStatus ?? notStarted,
  );

  return { session, status, reconnect };
}
