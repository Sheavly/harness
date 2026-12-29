import { useState } from 'react';
import { CHAT_TEXT } from './chat.constants.js';
import type { ListedLine, ScreenProps } from './chat.types.js';
import { formatTime } from './format-time.utils.js';
import { routeHash } from './route.utils.js';
import { useConversationList } from './use-conversation-list.helper.js';

/** What the list says of a conversation's state: working, running, or stored. */
function stateWords(conversation: ListedLine): string {
  if (!conversation.running) return CHAT_TEXT.stored;

  return conversation.working ? CHAT_TEXT.busy : CHAT_TEXT.running;
}

/** One line of the list: its title as the server named it, whether it runs, and when it last changed. */
function Line(props: { conversation: ListedLine; go: ScreenProps['go'] }) {
  const { conversation, go } = props;
  const route = conversation.running
    ? ({ kind: 'conversation', id: conversation.id } as const)
    : ({ kind: 'stored', id: conversation.id } as const);
  const state = stateWords(conversation);

  return (
    <li className="sw-conversation-line" data-running={conversation.running}>
      <a
        className="sw-conversation-link"
        href={routeHash(route)}
        onClick={(event) => {
          event.preventDefault();
          go(route);
        }}
      >
        {conversation.title === '' ? CHAT_TEXT.untitled : conversation.title}
      </a>
      <span className="sw-chip" data-state={conversation.running ? 'running' : 'stored'}>
        {state}
      </span>
      <span className="sw-conversation-time">{formatTime(conversation.startedAt)}</span>
    </li>
  );
}

/**
 * The conversations the server keeps, the running ones marked and first among equals by time. A
 * running one opens as a conversation; a stored one opens read-only. A new conversation is one
 * button; a refused start is said in the page's own words.
 */
export function ConversationList(props: ScreenProps) {
  const { client, go } = props;
  const { state, reload } = useConversationList(client);
  const [starting, setStarting] = useState<'idle' | 'starting' | 'failed'>('idle');
  const start = () => {
    setStarting('starting');
    client.call('startConversation', { body: {} }).then(
      ({ id }) => {
        go({ kind: 'conversation', id });
      },
      (caughtError: unknown) => {
        // A refusal or a lost connection is the page's fixed message; anything else is a bug.
        if (!(caughtError instanceof Error)) throw caughtError;

        setStarting('failed');
      },
    );
  };

  return (
    <section className="sw-list" aria-label={CHAT_TEXT.heading}>
      <div className="sw-list-bar">
        <h2>{CHAT_TEXT.heading}</h2>
        <button
          type="button"
          className="sw-button"
          data-style="primary"
          disabled={starting === 'starting'}
          onClick={start}
        >
          {starting === 'starting' ? CHAT_TEXT.starting : CHAT_TEXT.newConversation}
        </button>
        <button type="button" className="sw-button" onClick={reload}>
          {CHAT_TEXT.refresh}
        </button>
      </div>
      {starting === 'failed' && <p role="alert">{CHAT_TEXT.startFailed}</p>}
      {state.kind === 'loading' && <p role="status">{CHAT_TEXT.loading}</p>}
      {state.kind === 'failed' && <p role="alert">{CHAT_TEXT.loadFailed}</p>}
      {state.kind === 'ready' && state.conversations.length === 0 && <p>{CHAT_TEXT.none}</p>}
      {state.kind === 'ready' && state.conversations.length > 0 && (
        <ul className="sw-conversation-lines">
          {state.conversations.map((conversation) => (
            <Line key={conversation.id} conversation={conversation} go={go} />
          ))}
        </ul>
      )}
    </section>
  );
}
