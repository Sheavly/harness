import { useRef, useState, type SyntheticEvent, type KeyboardEvent } from 'react';
import type { SessionStatus } from '../conversation/conversation.types.js';
import { CHAT_TEXT } from './chat.constants.js';
import type { PromptBoxProps } from './chat.types.js';

/** A prompt is sent with Enter; Shift+Enter, and Enter while an input method composes, add to it. */
function isSendKey(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  return event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing;
}

/** What the box says under itself: what waits, and what went wrong with the last request. */
function Notes(props: { status: SessionStatus }) {
  const { queued, problem } = props.status;

  return (
    <>
      {queued > 0 && (
        <p className="sw-prompt-note">
          {queued} {CHAT_TEXT.queued}
        </p>
      )}
      {problem !== undefined && (
        <p className="sw-prompt-note" role="alert" data-tone="danger">
          {problem}
        </p>
      )}
    </>
  );
}

/**
 * The prompt box, fixed under the transcript. A prompt sent while one runs waits in the
 * conversation's queue, so the box stays usable while the agent works; the text stays in the box
 * when the server did not take it. Stop shows only while a prompt runs, and a conversation that has
 * ended or is not yet connected takes no prompt.
 */
export function PromptBox(props: PromptBoxProps) {
  const { status, onSend, onStop } = props;
  const [text, setText] = useState('');
  const open = status.phase === 'live';
  // A ref, not state: two Enters, or Enter and a click, can arrive before a render shows the first.
  const sending = useRef(false);
  const [inFlight, setInFlight] = useState(false);
  const canSend = open && !inFlight && text.trim() !== '';
  const send = () => {
    if (!canSend || sending.current) return;

    sending.current = true;
    setInFlight(true);
    void onSend(text)
      .then((taken) => {
        if (taken) setText('');
      })
      .finally(() => {
        sending.current = false;
        setInFlight(false);
      });
  };

  return (
    <form
      className="sw-prompt"
      aria-label={CHAT_TEXT.prompt}
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        send();
      }}
    >
      <label className="sw-sr-only" htmlFor="sw-prompt-text">
        {CHAT_TEXT.prompt}
      </label>
      <textarea
        id="sw-prompt-text"
        className="sw-prompt-text"
        rows={2}
        value={text}
        disabled={!open}
        placeholder={CHAT_TEXT.promptHint}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (!isSendKey(event)) return;

          event.preventDefault();
          send();
        }}
      />
      <div className="sw-prompt-actions">
        {status.busy && (
          <button type="button" className="sw-button" data-style="danger" onClick={onStop}>
            {CHAT_TEXT.stop}
          </button>
        )}
        <button type="submit" className="sw-button" data-style="primary" disabled={!canSend}>
          {CHAT_TEXT.send}
        </button>
      </div>
      <Notes status={status} />
    </form>
  );
}
