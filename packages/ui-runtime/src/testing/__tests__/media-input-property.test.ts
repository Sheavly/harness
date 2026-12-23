import { describe, expect, it } from 'vitest';
import type { MediaSession } from '../../media/media.types.js';
import { settleFrames } from '../frame-builders.fake.js';
import { mediaComponent } from '../conformance-media.fake.js';
import { key, pointer, text, wheel } from '../media-events.fake.js';
import { startMediaRuntime } from '../media-runtime.fake.js';
import { escapeSpellings, flush, generator, sayEscape, sentEvents } from '../media-safety.fake.js';

/**
 * The closing guardrail, part three: a property loop. Each seed is a random sequence of gestures
 * and events against one mounted component, run against a small model of what the user has done
 * (is the component captured?). After every step the session must agree with the model, a key or
 * text event must be accepted exactly when the model says captured, and at the end no batch holds
 * Escape, no batch is over 64 events, and every key or text event that was sent is one the model
 * had accepted, in order. The same seed gives the same run, so a failure replays.
 */
type Started = ReturnType<typeof startMediaRuntime>;

/** What the model knows of the run so far. */
type RunModel = { captured: boolean; ended: boolean; accepted: string[] };

type Step = (params: {
  session: MediaSession | undefined;
  started: Started;
  next: () => number;
  model: RunModel;
  step: number;
}) => Promise<void> | void;

const LETTERS = ['a', 'b', 'Enter', 'Tab', ' ', 'ArrowLeft', 'é', 'Escapee', 'Escap'];
const PHASES = ['down', 'up', 'move'] as const;

const pickFrom = <T>(items: readonly T[], next: () => number): T =>
  items[Math.floor(next() * items.length)]!;

/** One kind of step each, so the loop is a table and not a chain of branches. */
const STEPS: Record<string, Step> = {
  'capture-click': ({ session, model }) => {
    if (session?.capture({ via: 'click', trusted: true }).ok) model.captured = true;
  },
  'capture-enter': ({ session, model }) => {
    if (session?.capture({ via: 'Enter', trusted: true }).ok) model.captured = true;
  },
  'capture-untrusted': ({ session }) => {
    session?.capture({ via: 'click', trusted: false });
  },
  release: ({ session, model }) => {
    session?.release();
    model.captured = false;
  },
  dispose: ({ session, next, model }) => {
    if (next() >= 0.1) return;

    session?.dispose();
    model.captured = false;
    model.ended = true;
  },
  pointer: ({ session, next }) => {
    session?.send({ input: pointer({ x: next(), y: next(), phase: pickFrom(PHASES, next) }) });
  },
  wheel: ({ session, next }) => {
    session?.send({ input: wheel(Math.floor(next() * 200)) });
  },
  keyboard: ({ session, next, model }) => {
    const name = pickFrom(LETTERS, next);
    const asKey = next() < 0.5;
    const result = session?.send({ input: asKey ? key({ key: name }) : text(name) });

    expect(result?.ok).toBe(model.captured && !model.ended);

    if (result?.ok) model.accepted.push(`${asKey ? 'key' : 'text'}:${name}`);
  },
  escape: ({ session, next, model }) => {
    const spelling = pickFrom(escapeSpellings(), next);
    const result = session?.send({
      input: spelling.input,
      ...(spelling.legacyCode !== undefined && { legacyCode: spelling.legacyCode }),
    });

    expect(result?.ok).toBe(false);
    model.captured = false;
  },
  tick: async ({ started, next }) => {
    started.timers.advance(Math.floor(next() * 120));
    await settleFrames();
  },
  revision: ({ started, step }) => {
    started.put(mediaComponent({ alt: `Revision ${String(step)}` }));
  },
};

const STEP_NAMES = Object.keys(STEPS);

/** The keys and texts that were sent, as the model writes them. */
function keyboardSent(started: Started): string[] {
  return sentEvents(started).flatMap((event) => {
    if (event.t === 'key') return [`key:${event.key}`];

    return event.t === 'text' ? [`text:${event.text}`] : [];
  });
}

describe('a property loop over random sequences of gestures and events', () => {
  it.each(Array.from({ length: 40 }, (_, index) => index + 1))(
    'seed %i: no batch holds Escape, and every key sent was typed while captured',
    async (seed) => {
      const next = generator(seed);
      const started = startMediaRuntime();
      const session = await started.mount();
      const model: RunModel = { captured: false, ended: false, accepted: [] };

      for (let step = 0; step < 120; step += 1) {
        await STEPS[pickFrom(STEP_NAMES, next)]!({ session, started, next, model, step });

        expect(session?.snapshot().captured).toBe(model.captured);
      }

      await flush(started);

      expect(sentEvents(started).some(sayEscape)).toBe(false);
      // A session that ended drops what was still queued, so what was sent is a prefix.
      expect(model.accepted.slice(0, keyboardSent(started).length)).toEqual(keyboardSent(started));

      for (const call of started.actions.sent) {
        expect(call.by === 'extension' ? (call.body.input ?? []).length : 0).toBeLessThanOrEqual(
          64,
        );
      }
    },
  );
});
