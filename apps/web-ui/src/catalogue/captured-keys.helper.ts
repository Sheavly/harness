import { useCallback, useEffect, useRef } from 'react';
import { isEscapeKey } from '@sheavly/protocol/view/media-escape.utils';
import type { MediaInput } from '@sheavly/protocol/view/media.types';
import type { MediaHandle } from '@sheavly/ui-react/media/media.types';
import { keyInputOf } from './media-input.utils.js';

/** The keys this capture saw go down and not up, by their `code`, each with the key up that undoes it. */
type HeldKeys = Map<string, MediaInput>;

type KeyPhase = 'down' | 'up';

/** The chord that pastes: the one key the browser keeps, so the paste reaches the picture as text. */
const isPasteChord = (event: KeyboardEvent): boolean =>
  (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v';

/** The legacy `keyCode`, which only the runtime's Escape check reads (`keyCode` itself is deprecated). */
const legacyCodeOf = (event: KeyboardEvent): unknown => Reflect.get(event, 'keyCode');

/** Whether the event is Escape in any spelling the protocol knows, the one definition the runtime uses. */
const isEscape = (event: KeyboardEvent): boolean =>
  isEscapeKey({
    key: event.key,
    code: event.code,
    legacyCode: legacyCodeOf(event),
    ctrl: event.ctrlKey,
  });

/**
 * Sends the key up of every key still held, and forgets them. The runtime takes key input only
 * while the keyboard is captured, so this has to come before the release: what is queued then is
 * still delivered after it, in order, so the view is never left with a key it was told went down
 * and never that it came up (a Shift or a Control stuck on).
 */
function sendKeyUps(params: { held: HeldKeys; send: MediaHandle['send'] }): void {
  const { held, send } = params;

  for (const input of held.values()) send({ input });

  held.clear();
}

/** One key of the user's, while captured: what is forwarded, what is let go of, and what is never sent. */
function handleKey(params: {
  event: KeyboardEvent;
  phase: KeyPhase;
  held: HeldKeys;
  send: MediaHandle['send'];
}): void {
  const { event, phase, held, send } = params;

  // Before anything else: nothing of the page may see a key typed into the view.
  event.stopImmediatePropagation();

  // Escape always gives the keyboard back, even in the middle of an input method's composition,
  // which has no place in a picture. The runtime releases on it and never forwards it, and what
  // was held is let go of first.
  if (isEscape(event)) {
    event.preventDefault();

    if (phase === 'down') sendKeyUps({ held, send });

    send({ input: keyInputOf({ phase, event }), legacyCode: legacyCodeOf(event) });

    return;
  }

  if (event.isComposing || isPasteChord(event)) return;

  event.preventDefault();

  if (phase === 'up') {
    // A key up whose key down this capture did not see (the Enter that began it) goes nowhere.
    if (!held.delete(event.code)) return;
  } else if (!held.has(event.code)) {
    // The repeat of a key that was already down when the capture began (the Enter that began it,
    // still held) is not the user typing into the view; the repeat of one this capture saw is.
    if (event.repeat) return;

    held.set(event.code, keyInputOf({ phase: 'up', event }));
  }

  send({ input: keyInputOf({ phase, event }), legacyCode: legacyCodeOf(event) });
}

/**
 * While the user has captured a media component, every key goes to it and to nothing else: the
 * page's own shortcuts (the prompt's Enter, the approvals' keys) do not see it. This is the one
 * place the page listens for keys on the window, and only while `captured`: it is a capture phase
 * listener on the window, the first place an event passes, so it runs before anything the page
 * attached to the document or below and stops the event there (a capture listener registered on
 * the window before this one would still run first; the lint rule `harness/no-web-document-keys`
 * keeps every other file from registering one). Escape goes through `send` like any key and the
 * runtime releases the capture on it, which takes this listener off; it is never forwarded.
 *
 * Returns what to call to give the keyboard back from anywhere else (a blur, a hidden tab): it
 * sends the key up of each key still held first, then releases, so the view is left no key down.
 */
export function useCapturedKeys(params: {
  captured: boolean;
  send: MediaHandle['send'];
  release: MediaHandle['release'];
}): () => void {
  const { captured, send, release } = params;
  const held = useRef<HeldKeys>(new Map());

  // A capture begins with no key held, and what an earlier one held is not this one's to undo.
  useEffect(() => {
    held.current.clear();
  }, [captured]);

  useEffect(() => {
    if (!captured) return undefined;

    const keys = held.current;
    const onDown = (event: KeyboardEvent) => {
      handleKey({ event, phase: 'down', held: keys, send });
    };
    const onUp = (event: KeyboardEvent) => {
      handleKey({ event, phase: 'up', held: keys, send });
    };

    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);

    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
    };
  }, [captured, send]);

  return useCallback(() => {
    sendKeyUps({ held: held.current, send });
    release();
  }, [send, release]);
}
