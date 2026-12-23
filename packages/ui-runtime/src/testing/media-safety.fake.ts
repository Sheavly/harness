import type { MediaInput } from '@sheavly/protocol/view/media.types';
import { settleFrames } from './frame-builders.fake.js';
import { key, text } from './media-events.fake.js';
import type { startMediaRuntime } from './media-runtime.fake.js';

type Started = ReturnType<typeof startMediaRuntime>;

const ESC = '\u001b';

/** One way to spell Escape: the event, and the legacy key code that goes beside it, when it has one. */
type EscapeSpelling = { name: string; input: unknown; legacyCode?: unknown };

/** Every event of every batch the action port received, in order. */
export function sentEvents(started: Started): MediaInput[] {
  return started.actions.sent.flatMap((call) =>
    call.by === 'extension' ? (call.body.input ?? []) : [],
  );
}

/** Lets what was queued go out: the window, the rate and the delivery. */
export async function flush(started: Started): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    started.timers.advance(200);
    await settleFrames();
  }
}

function foldedIs(params: { value: string | undefined }): boolean {
  const { value } = params;

  return (
    value !== undefined &&
    /^(esc|escape)$/i.test(value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}\s]/gu, ''))
  );
}

/**
 * Whether an event of a batch says Escape, read the way a hostile extension author would: an
 * oracle independent of the code under test, which a test holds every sent event against.
 */
export function sayEscape(event: MediaInput): boolean {
  if (event.t === 'text') return event.text.includes(ESC);

  if (event.t !== 'key') return false;

  return (
    foldedIs({ value: event.key }) ||
    foldedIs({ value: event.code }) ||
    event.key.includes(ESC) ||
    (event.mods.ctrl &&
      (event.key === '[' ||
        event.key === '3' ||
        event.code === 'BracketLeft' ||
        event.code === 'Digit3'))
  );
}

/** Every way a browser, a terminal or a script can spell Escape for a key or text event. */
export function escapeSpellings(): EscapeSpelling[] {
  return [
    { name: 'key Escape', input: key({ key: 'Escape' }) },
    { name: 'key Escape with its code', input: key({ key: 'Escape', code: 'Escape' }) },
    { name: 'key Esc', input: key({ key: 'Esc' }) },
    { name: 'key escape', input: key({ key: 'escape' }) },
    { name: 'key ESCAPE', input: key({ key: 'ESCAPE' }) },
    { name: 'key eScApE', input: key({ key: 'eScApE' }) },
    { name: 'key with spaces', input: key({ key: '  Escape  ' }) },
    { name: 'key with a tab', input: key({ key: 'Esc\t' }) },
    { name: 'key with a zero-width space', input: key({ key: 'Esc\u200Bape' }) },
    { name: 'key with a soft hyphen', input: key({ key: 'Esc\u00ADape' }) },
    { name: 'key with a bidi mark', input: key({ key: '\u202EEscape' }) },
    { name: 'key in full-width letters', input: key({ key: 'Ｅｓｃａｐｅ' }) },
    { name: 'key Esc in full-width letters', input: key({ key: 'ＥＳＣ' }) },
    { name: 'key as the control character', input: key({ key: ESC }) },
    { name: 'key holding the control character', input: key({ key: `a${ESC}` }) },
    { name: 'code alone', input: key({ key: 'Unidentified', code: 'Escape' }) },
    { name: 'code Esc', input: key({ key: 'Unidentified', code: 'Esc' }) },
    { name: 'code in capitals', input: key({ key: 'x', code: 'ESCAPE' }) },
    { name: 'key up', input: key({ key: 'Escape', phase: 'up' }) },
    { name: 'key with Control', input: key({ key: 'Escape', ctrl: true }) },
    { name: 'Control and [', input: key({ key: '[', ctrl: true }) },
    { name: 'Control and 3', input: key({ key: '3', ctrl: true }) },
    {
      name: 'Control and the BracketLeft code',
      input: key({ key: 'x', code: 'BracketLeft', ctrl: true }),
    },
    { name: 'Control and the Digit3 code', input: key({ key: 'x', code: 'Digit3', ctrl: true }) },
    { name: 'keyCode 27', input: key({ key: 'Unidentified' }), legacyCode: 27 },
    { name: 'keyCode "27"', input: key({ key: 'a' }), legacyCode: '27' },
    { name: 'keyCode " 27 "', input: key({ key: 'a' }), legacyCode: ' 27 ' },
    { name: 'which 27 on a key up', input: key({ key: 'a', phase: 'up' }), legacyCode: 27 },
    { name: 'text with the character', input: text(ESC) },
    { name: 'text with the character inside', input: text(`before${ESC}after`) },
    { name: 'text with a CSI sequence', input: text(`${ESC}[A`) },
  ];
}

/** A small deterministic generator: the same seed gives the same run, so a failure replays. */
export function generator(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return state / 0x1_0000_0000;
  };
}
