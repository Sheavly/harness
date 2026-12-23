import { describe, expect, it } from 'vitest';
import type { MediaSession } from '../../media/media.types.js';
import { mediaComponent } from '../conformance-media.fake.js';
import { key, pointer, text } from '../media-events.fake.js';
import { startMediaRuntime } from '../media-runtime.fake.js';
import { flush, sentEvents } from '../media-safety.fake.js';

/**
 * The closing guardrail, part two: only a captured media component produces key events. Each path
 * below is a way the component can be NOT captured (or never able to be), and in each the keyboard
 * is refused and nothing of it reaches the action port, the one place an extension's input comes
 * from. The last test sends the same events to a captured component, so the guard is not a refusal
 * of everything.
 */
type Started = ReturnType<typeof startMediaRuntime>;

const KEYBOARD: { name: string; input: unknown }[] = [
  { name: 'a key down', input: key({ key: 'a' }) },
  { name: 'a key up', input: key({ key: 'a', phase: 'up' }) },
  { name: 'Enter', input: key({ key: 'Enter', code: 'Enter' }) },
  { name: 'a letter with Control', input: key({ key: 'c', ctrl: true }) },
  { name: 'typed text', input: text('hello') },
  { name: 'pasted text with a newline', input: text('a\nb') },
];

const POINTER_ONLY = { input: { action: { name: 'page-input' }, events: ['pointer'] } };

async function captured(started: Started): Promise<MediaSession | undefined> {
  const session = await started.mount();

  session?.capture({ via: 'click', trusted: true });

  return session;
}

/** Every way the keyboard must not get through, each as a state the component is put in. */
const UNCAPTURED: {
  name: string;
  prepare: (started: Started) => Promise<MediaSession | undefined>;
}[] = [
  { name: 'never captured', prepare: (started) => started.mount() },
  {
    name: 'a capture from a script (untrusted)',
    prepare: async (started) => {
      const session = await started.mount();

      session?.capture({ via: 'click', trusted: false });

      return session;
    },
  },
  {
    name: 'a capture by a way that is not a gesture',
    prepare: async (started) => {
      const session = await started.mount();

      session?.capture({ via: 'script' as never, trusted: true });

      return session;
    },
  },
  {
    name: 'new revisions of the view, which cannot capture by themselves',
    prepare: async (started) => {
      const session = await started.mount();

      started.put(mediaComponent({ alt: 'Other' }));
      started.put(mediaComponent({ alt: 'Another' }));

      return session;
    },
  },
  {
    name: 'released',
    prepare: async (started) => {
      const session = await captured(started);

      session?.release();

      return session;
    },
  },
  {
    name: 'released by Escape',
    prepare: async (started) => {
      const session = await captured(started);

      session?.send({ input: key({ key: 'Escape' }) });

      return session;
    },
  },
  {
    name: 'a revision that stopped offering the keyboard, and offers it again',
    prepare: async (started) => {
      const session = await captured(started);

      started.put(mediaComponent(POINTER_ONLY));
      started.put(mediaComponent());

      return session;
    },
  },
  {
    name: 'a component that forwards no keyboard',
    prepare: async (started) => {
      const session = await started.mount();

      started.put(mediaComponent(POINTER_ONLY));
      session?.capture({ via: 'click', trusted: true });

      return session;
    },
  },
  {
    name: 'a session that was disposed',
    prepare: async (started) => {
      const session = await captured(started);

      session?.dispose();

      return session;
    },
  },
  {
    name: 'a runtime that was closed',
    prepare: async (started) => {
      const session = await captured(started);

      started.runtime.close();

      return session;
    },
  },
];

describe('only a captured media component produces key events', () => {
  for (const path of UNCAPTURED) {
    describe(path.name, () => {
      it.each(KEYBOARD)('refuses $name and sends nothing of it', async (event) => {
        const started = startMediaRuntime();
        const session = await path.prepare(started);

        expect(session?.send({ input: event.input })?.ok).toBe(false);

        session?.send({ input: pointer({ phase: 'down' }) });
        await flush(started);

        expect(sentEvents(started).filter(({ t }) => t === 'key' || t === 'text')).toEqual([]);
      });
    });
  }

  it('sends nothing of the keyboard where there is nowhere to send it: no port, or a harness view', async () => {
    const noPort = startMediaRuntime({ withActions: false });
    const harness = startMediaRuntime({ owner: 'harness' });

    const session = await captured(noPort);

    for (const event of KEYBOARD) expect(session?.send({ input: event.input })?.ok).toBe(false);

    await flush(noPort);

    expect(noPort.actions.sent).toEqual([]);
    // A harness view follows no stream, so there is no session to capture or type into.
    expect(await harness.mount()).toBeUndefined();
  });

  it('sends the keyboard of a captured component, so the guard is not a refusal of everything', async () => {
    const started = startMediaRuntime();
    const session = await captured(started);

    for (const event of KEYBOARD) {
      expect(session?.send({ input: event.input })).toEqual({ ok: true });
    }

    await flush(started);

    expect(sentEvents(started)).toHaveLength(KEYBOARD.length);
  });
});
