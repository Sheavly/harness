import { useEffect, useState } from 'react';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { CHAT_TEXT, STORED_STATE_TEXT } from './chat.constants.js';
import type { ScreenProps } from './chat.types.js';
import { formatTime } from './format-time.utils.js';

/** What the page knows of a stored conversation: not yet, not kept, or its entry in the store. */
type Kept =
  { kind: 'loading' } | { kind: 'missing' } | { kind: 'kept'; conversation: StoredConversation };

/** The kept conversation `id`, read from the store's list. */
function useKept(params: Pick<ScreenProps, 'client'> & { id: ConversationId }): Kept {
  const { client, id } = params;
  const [kept, setKept] = useState<Kept>({ kind: 'loading' });

  useEffect(() => {
    const stop = new AbortController();

    client.call('queryStoredConversations', { body: {}, signal: stop.signal }).then(
      ({ conversations }) => {
        const found = conversations.find((conversation) => conversation.id === id);

        setKept(found ? { kind: 'kept', conversation: found } : { kind: 'missing' });
      },
      (caughtError: unknown) => {
        // A refusal or a lost connection is the page's fixed message; anything else is a bug.
        if (!(caughtError instanceof Error)) throw caughtError;

        if (!stop.signal.aborted) setKept({ kind: 'missing' });
      },
    );

    return () => {
      stop.abort();
    };
  }, [client, id]);

  return kept;
}

/**
 * A conversation that is stored and not running, read-only. The server has no read of a stored
 * conversation's history that does not bring it back, so this page shows what the store lists of it
 * and offers one explicit step: resume, which reopens it from its stored history and opens it as a
 * running conversation. Nothing is written until the user asks.
 */
export function StoredConversation(props: ScreenProps & { id: ConversationId }) {
  const { client, go, id } = props;
  const kept = useKept({ client, id });
  const [resuming, setResuming] = useState<'idle' | 'resuming' | 'failed'>('idle');
  const resume = () => {
    setResuming('resuming');
    client.call('reopenConversation', { id }).then(
      () => {
        go({ kind: 'conversation', id });
      },
      (caughtError: unknown) => {
        if (!(caughtError instanceof Error)) throw caughtError;

        setResuming('failed');
      },
    );
  };

  return (
    <section className="sw-stored" aria-label={CHAT_TEXT.storedHeading}>
      <a
        className="sw-back"
        href="#/"
        onClick={(event) => {
          event.preventDefault();
          go({ kind: 'list' });
        }}
      >
        {CHAT_TEXT.back}
      </a>
      <h2>
        {kept.kind === 'kept'
          ? kept.conversation.title || CHAT_TEXT.untitled
          : CHAT_TEXT.storedHeading}
      </h2>
      <p>{CHAT_TEXT.storedExplanation}</p>
      {kept.kind === 'loading' && <p role="status">{CHAT_TEXT.loading}</p>}
      {kept.kind === 'missing' && <p role="alert">{CHAT_TEXT.loadFailed}</p>}
      {kept.kind === 'kept' && (
        <dl className="sw-stored-facts">
          <dt>{CHAT_TEXT.state}</dt>
          <dd>{STORED_STATE_TEXT[kept.conversation.status]}</dd>
          <dt>{CHAT_TEXT.model}</dt>
          <dd>{kept.conversation.modelId}</dd>
          <dt>{CHAT_TEXT.workspace}</dt>
          <dd>{kept.conversation.workspace}</dd>
          <dt>{CHAT_TEXT.started}</dt>
          <dd>{formatTime(kept.conversation.startedAt)}</dd>
          <dt>{CHAT_TEXT.updated}</dt>
          <dd>{formatTime(kept.conversation.updatedAt)}</dd>
        </dl>
      )}
      {kept.kind === 'kept' && (
        <button
          type="button"
          className="sw-button"
          data-style="primary"
          disabled={resuming === 'resuming'}
          onClick={resume}
        >
          {resuming === 'resuming' ? CHAT_TEXT.resuming : CHAT_TEXT.resume}
        </button>
      )}
      {resuming === 'failed' && <p role="alert">{CHAT_TEXT.resumeFailed}</p>}
    </section>
  );
}
