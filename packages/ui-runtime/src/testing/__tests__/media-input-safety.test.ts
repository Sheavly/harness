import { describe, expect, it } from 'vitest';
import type { MediaSession } from '../../media/media.types.js';
import { key, pointer, shiftingKey } from '../media-events.fake.js';
import { startMediaRuntime } from '../media-runtime.fake.js';
import { escapeSpellings, flush, sayEscape, sentEvents } from '../media-safety.fake.js';

/**
 * The closing guardrail, part one: no batch that reaches the extension holds Escape in any
 * spelling, in any state of the component, captured or not. Every test reads the batches off the
 * action port, the one place an extension's input comes from, so a path that skipped the session
 * would show. Part two (the keyboard goes only while captured) is `media-input-keyboard.test.ts`
 * and the property loop over random sequences is `media-input-property.test.ts`.
 */
type Started = ReturnType<typeof startMediaRuntime>;

/** Ways the component can be, each one a state in which Escape must still go nowhere. */
const STATES: { name: string; ready: (started: Started) => Promise<MediaSession | undefined> }[] = [
  { name: 'never captured', ready: (started) => started.mount() },
  {
    name: 'captured by a click',
    ready: async (started) => {
      const session = await started.mount();

      session?.capture({ via: 'click', trusted: true });

      return session;
    },
  },
  {
    name: 'captured by Enter',
    ready: async (started) => {
      const session = await started.mount();

      session?.capture({ via: 'Enter', trusted: true });

      return session;
    },
  },
  {
    name: 'released and captured again',
    ready: async (started) => {
      const session = await started.mount();

      session?.capture({ via: 'click', trusted: true });
      session?.release();
      session?.capture({ via: 'click', trusted: true });

      return session;
    },
  },
];

const MODS = ['shift', 'ctrl', 'alt', 'meta'] as const;

describe('no batch holds Escape, in any spelling, in any state', () => {
  for (const state of STATES) {
    describe(state.name, () => {
      it.each(escapeSpellings())('$name is refused as Escape and never sent', async (spelling) => {
        const started = startMediaRuntime();
        const session = await state.ready(started);

        session?.send({ input: pointer({ phase: 'down' }) });

        const result = session?.send({
          input: spelling.input,
          ...(spelling.legacyCode !== undefined && { legacyCode: spelling.legacyCode }),
        });

        expect(result).toEqual({ ok: false, reason: 'escape' });
        expect(session?.snapshot().captured).toBe(false);

        session?.send({ input: pointer({ phase: 'up' }) });
        await flush(started);

        expect(sentEvents(started).some(sayEscape)).toBe(false);
        expect(sentEvents(started).map((event) => event.t)).toEqual(['pointer', 'pointer']);
      });
    });
  }

  it.each(MODS.flatMap((mod) => (['down', 'up'] as const).map((phase) => ({ mod, phase }))))(
    'is refused with $mod held, on a key $phase',
    async ({ mod, phase }) => {
      const started = startMediaRuntime();
      const session = await started.mount();
      const base = key({ key: 'Escape', phase });

      session?.capture({ via: 'click', trusted: true });

      const result = session?.send({ input: { ...base, mods: { ...base.mods, [mod]: true } } });

      expect(result).toEqual({ ok: false, reason: 'escape' });
      await flush(started);

      expect(sentEvents(started)).toEqual([]);
    },
  );

  it('is refused when a getter says Escape only on the second read: what was checked is what is used', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    session?.capture({ via: 'click', trusted: true });
    session?.send({ input: shiftingKey({ first: 'a', later: 'Escape' }) });
    await flush(started);

    expect(sentEvents(started).some(sayEscape)).toBe(false);
  });

  it('sends the keys typed before Escape and none after it', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    session?.capture({ via: 'click', trusted: true });

    for (const letter of ['a', 'b', 'c']) session?.send({ input: key({ key: letter }) });

    session?.send({ input: key({ key: 'Escape' }) });
    session?.send({ input: key({ key: 'd' }) });
    await flush(started);

    expect(sentEvents(started).map((event) => (event.t === 'key' ? event.key : event.t))).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('judges the oracle itself: it sees Escape in a batch that was not guarded', () => {
    for (const spelling of escapeSpellings().filter(({ legacyCode }) => legacyCode === undefined)) {
      const event = spelling.input as Parameters<typeof sayEscape>[0];

      expect(sayEscape(event)).toBe(true);
    }
  });
});
