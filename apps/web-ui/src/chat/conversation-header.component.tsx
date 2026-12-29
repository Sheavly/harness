import { useState } from 'react';
import { CHAT_TEXT } from './chat.constants.js';
import type { ConversationHeaderProps } from './chat.types.js';
import { phaseWords } from './phase-words.utils.js';

/**
 * What the conversation page shows above the views: where to go back to, the conversation's own
 * title (text, as the server named it), what state it is in in words, and a close button that asks
 * once more before it closes anything for good.
 */
export function ConversationHeader(props: ConversationHeaderProps) {
  const { title, status, onBack, onClose, onReconnect } = props;
  const [closing, setClosing] = useState(false);
  const ended = status.phase === 'ended';

  return (
    <div className="sw-chat-header">
      <a
        className="sw-back"
        href="#/"
        onClick={(event) => {
          event.preventDefault();
          onBack();
        }}
      >
        {CHAT_TEXT.back}
      </a>
      <h2 className="sw-chat-title">{title ?? CHAT_TEXT.untitled}</h2>
      <p className="sw-phase" data-phase={status.phase} data-busy={status.busy}>
        {phaseWords(status)}
      </p>
      {(status.phase === 'failed' || status.viewsLost) && !ended && (
        <button type="button" className="sw-button" data-style="primary" onClick={onReconnect}>
          {CHAT_TEXT.reconnect}
        </button>
      )}
      {!ended && !closing && (
        <button
          type="button"
          className="sw-button"
          onClick={() => {
            setClosing(true);
          }}
        >
          {CHAT_TEXT.close}
        </button>
      )}
      {!ended && closing && (
        <span className="sw-close-ask" role="group" aria-label={CHAT_TEXT.confirmClose}>
          <span>{CHAT_TEXT.confirmClose}</span>
          <button
            type="button"
            className="sw-button"
            data-style="danger"
            onClick={() => {
              setClosing(false);
              onClose();
            }}
          >
            {CHAT_TEXT.confirm}
          </button>
          <button
            type="button"
            className="sw-button"
            onClick={() => {
              setClosing(false);
            }}
          >
            {CHAT_TEXT.cancel}
          </button>
        </span>
      )}
    </div>
  );
}
