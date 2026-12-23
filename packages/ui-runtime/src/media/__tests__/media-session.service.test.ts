import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { mediaInvocationOf } from '@sheavly/ui/invocation/invocation.validator';
import { describe, expect, it, vi } from 'vitest';
import { refusal } from '../../testing/action-port.fake.js';
import type { MediaSession } from '../media.types.js';
import { mediaComponent } from '../../testing/conformance-media.fake.js';
import { portFrame, settleFrames } from '../../testing/frame-builders.fake.js';
import { key, pointer, text, wheel } from '../../testing/media-events.fake.js';
import { startMediaRuntime } from '../../testing/media-runtime.fake.js';
import { entryEvent, removedEntry } from '../../testing/view-entries.fake.js';

const PAGE = componentIdSchema.parse('page');

/** The session is over: it says so, and an input event it is offered goes nowhere. */
function expectEnded(
  session: { snapshot(): { closed: boolean }; send: MediaSession['send'] } | undefined,
) {
  expect(session?.snapshot().closed).toBe(true);
  expect(session?.send({ input: pointer({ phase: 'down' }) })).toEqual({
    ok: false,
    reason: 'closed',
  });
}

/** The `input` of every batch that reached the port, in order. */
function batchesSent(started: ReturnType<typeof startMediaRuntime>) {
  return started.actions.sent.flatMap((call) =>
    call.by === 'extension' ? [call.body.input ?? []] : [],
  );
}

/** A mounted component with the keyboard captured by a click of the user's. */
async function captured(params: Parameters<typeof startMediaRuntime>[0] = {}) {
  const started = startMediaRuntime(params);
  const session = await started.mount();

  session?.capture({ via: 'click', trusted: true });

  return { ...started, session };
}

describe('frames reach a mounted media component and stop when it unmounts', () => {
  it('gives the newest frame of its stream and tells its listener', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();
    const listener = vi.fn();

    session?.subscribe(listener);
    started.sources.frames[0]?.push(portFrame({ seq: 0 }));
    started.sources.frames[0]?.push(portFrame({ seq: 1 }));
    await settleFrames();

    expect(session?.snapshot().frame.frame?.seq).toBe(1);
    expect(session?.snapshot()).toBe(session?.snapshot());
    expect(listener).toHaveBeenCalled();
  });

  it('stops the stream, drops the frame and tells nobody once it is disposed', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();
    const listener = vi.fn();

    started.sources.frames[0]?.push(portFrame({ seq: 0 }));
    await settleFrames();
    session?.subscribe(listener);
    session?.dispose();
    listener.mockClear();
    started.sources.frames[0]?.push(portFrame({ seq: 1 }));
    await settleFrames();

    expect(started.sources.frames[0]?.signal.aborted).toBe(true);
    expect(started.sources.frames[0]?.released()).toBe(true);
    expect(session?.snapshot()).toMatchObject({ closed: true, frame: { frame: undefined } });
    expect(listener).not.toHaveBeenCalled();
  });

  it('ends with its view: a removed view takes its sessions, and nothing more goes', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    started.emit(entryEvent(removedEntry({ owner: 'browser', position: 50 })));

    expectEnded(session);
  });

  it('ends when the runtime closes', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    started.runtime.close();

    expect(session?.snapshot().closed).toBe(true);
    expect(started.sources.frames[0]?.signal.aborted).toBe(true);
  });

  it('is not mounted for a component the view does not hold, or for a view that is not held', async () => {
    const started = startMediaRuntime();

    expect(await started.mount('nowhere')).toBeUndefined();
    expect(
      started.runtime.media().mount({ view: { ...started.view, key: 'other' }, id: PAGE }),
    ).toBeUndefined();
  });

  it('keeps the view it held when a revision with a media component that is not valid is refused', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    started.put(mediaComponent({ aspect: { w: 0, h: 0 } }));

    expect(session?.snapshot().closed).toBe(false);
    expect(started.runtime.diagnostics().invalidEvents).toBe(1);
  });

  it('mounts again after it was disposed, from nothing', async () => {
    const started = startMediaRuntime();
    const first = await started.mount();

    first?.dispose();

    const second = await started.mount();

    expect(second?.snapshot()).toMatchObject({ closed: false, captured: false });
    expect(started.sources.frames).toHaveLength(2);
  });
});

describe('capture starts from the user, and only for a component that takes the keyboard', () => {
  it('refuses a gesture that is not trusted, and a way that is not a click or Enter', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    expect(session?.capture({ via: 'click', trusted: false })).toEqual({
      ok: false,
      reason: 'untrusted',
    });
    expect(session?.capture({ via: 'script' as never, trusted: true })).toEqual({
      ok: false,
      reason: 'untrusted',
    });
    expect(session?.snapshot().captured).toBe(false);
  });

  it('captures for a click and for Enter, and says so to its listeners', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();
    const listener = vi.fn();

    session?.subscribe(listener);

    expect(session?.capture({ via: 'Enter', trusted: true })).toEqual({ ok: true });
    expect(session?.snapshot().captured).toBe(true);
    expect(listener).toHaveBeenCalled();
  });

  it('is not started by the view: a new revision of it leaves the component released', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    started.put(mediaComponent({ alt: 'Another title' }));
    started.put(mediaComponent({ alt: 'Yet another' }));

    expect(session?.snapshot().captured).toBe(false);
  });

  it('refuses a component that forwards no key or text: there is nothing to capture', async () => {
    const started = startMediaRuntime({
      media: { input: { action: { name: 'page-input' }, events: ['pointer'] } },
    });
    const session = await started.mount();

    expect(session?.capture({ via: 'click', trusted: true })).toEqual({
      ok: false,
      reason: 'no_keyboard',
    });
  });

  it('is released when a revision stops offering the keyboard', async () => {
    const { session, put } = await captured();

    put(mediaComponent({ input: { action: { name: 'page-input' }, events: ['pointer'] } }));

    expect(session?.snapshot()).toMatchObject({ captured: false, accepts: ['pointer'] });
  });

  it('cannot capture once it is over', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    session?.dispose();

    expect(session?.capture({ via: 'click', trusted: true })).toEqual({
      ok: false,
      reason: 'closed',
    });
  });
});

describe('the keyboard goes only while the component is captured, and Escape never goes', () => {
  const notCaptured = { ok: false, reason: 'not_captured' };

  it('refuses a key and text until the user captured the component, and again once released', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();
    const typed = () => [
      session?.send({ input: key({ key: 'a' }) }),
      session?.send({ input: text('b') }),
    ];

    expect(typed()).toEqual([notCaptured, notCaptured]);

    session?.capture({ via: 'click', trusted: true });

    expect(typed()).toEqual([{ ok: true }, { ok: true }]);

    session?.release();

    expect(typed()).toEqual([notCaptured, notCaptured]);
  });

  it('lets the pointer and the wheel through whether or not it is captured', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    expect(session?.send({ input: pointer() })).toEqual({ ok: true });
    expect(session?.send({ input: wheel() })).toEqual({ ok: true });
  });

  it('releases on Escape and sends it nowhere, with the keys typed before it going out', async () => {
    const { session, timers, actions } = await captured();

    session?.send({ input: key({ key: 'a' }) });

    expect(session?.send({ input: key({ key: 'Escape', code: 'Escape' }) })).toEqual({
      ok: false,
      reason: 'escape',
    });
    expect(session?.snapshot().captured).toBe(false);
    expect(session?.send({ input: key({ key: 'b' }) })).toEqual(notCaptured);

    timers.advance(100);
    await settleFrames();

    const events = actions.sent.flatMap((call) =>
      call.by === 'extension' ? (call.body.input ?? []) : [],
    );

    expect(events).toEqual([key({ key: 'a' })]);
  });

  it('refuses Escape while it is not captured, as Escape and not as a missing capture', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    expect(session?.send({ input: key({ key: 'Escape' }) })).toEqual({
      ok: false,
      reason: 'escape',
    });
    expect(session?.send({ input: text('\u001b') })).toEqual({ ok: false, reason: 'escape' });
  });
});

describe('what reaches the extension, and as whom', () => {
  it('sends a batch to the action the component names, as the extension that owns the view', async () => {
    const started = startMediaRuntime({
      media: {
        input: {
          action: { name: 'page-input', payload: { extension: 'other', tab: 1 } },
          events: ['pointer', 'wheel', 'key', 'text'],
        },
      },
    });
    const session = await started.mount();

    expect(session?.send({ input: pointer({ phase: 'down', x: 0.25, y: 0.75 }) })).toEqual({
      ok: true,
    });
    started.timers.advance(50);
    await settleFrames();

    const [call] = started.actions.sent;

    expect(call).toMatchObject({
      by: 'extension',
      extension: 'browser',
      action: 'page-input',
      body: {
        view: 'main',
        component: 'page',
        payload: { extension: 'other', tab: 1 },
        input: [{ t: 'pointer', phase: 'down', x: 0.25, y: 0.75 }],
      },
    });
    expect(call?.by === 'extension' && mediaInvocationOf().safeParse(call.body).success).toBe(true);
  });

  it('sends nothing for a component with no id, no input or no port, or in a view of the harness', async () => {
    const noPort = startMediaRuntime({ withActions: false });
    const harness = startMediaRuntime({ owner: 'harness' });
    const noId = startMediaRuntime({ media: { id: undefined } });
    const session = await noPort.mount();

    expect(session?.snapshot().accepts).toEqual([]);
    expect(session?.send({ input: pointer() })).toEqual({ ok: false, reason: 'not_offered' });
    expect(session?.capture({ via: 'click', trusted: true })).toEqual({
      ok: false,
      reason: 'no_keyboard',
    });
    // A harness view follows no stream, so it has no session at all.
    expect(await harness.mount()).toBeUndefined();
    expect(await noId.mount()).toBeUndefined();
  });

  it('offers only the kinds the component declared', async () => {
    const started = startMediaRuntime({
      media: { input: { action: { name: 'page-input' }, events: ['pointer', 'key'] } },
    });
    const session = await started.mount();

    expect(session?.snapshot().accepts).toEqual(['pointer', 'key']);
    expect(session?.send({ input: text('hello') })).toEqual({ ok: false, reason: 'not_offered' });
    expect(session?.send({ input: pointer() })).toEqual({ ok: true });
  });

  it('refuses an event that is not one: a position outside the frame, NaN, an extra field', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();
    const refused = (input: unknown) => session?.send({ input });

    for (const bad of [
      pointer({ x: 1.5 }),
      pointer({ y: -0.1 }),
      pointer({ x: Number.NaN }),
      pointer({ x: Number.POSITIVE_INFINITY }),
      { ...pointer(), extra: 1 },
      { t: 'touch' },
      null,
      'pointer',
    ]) {
      expect(refused(bad)).toEqual({ ok: false, reason: 'invalid' });
    }

    started.timers.advance(1000);

    expect(started.actions.sent).toHaveLength(0);
  });

  it('keeps the pointer moves collapsed and the order of the rest', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    session?.send({ input: pointer({ phase: 'down' }) });

    for (let index = 0; index < 100; index += 1) session?.send({ input: pointer({ x: 0.2 }) });

    session?.send({ input: pointer({ phase: 'up' }) });
    started.timers.advance(50);
    await settleFrames();

    expect(
      batchesSent(started)[0]?.map((event) => (event.t === 'pointer' ? event.phase : '')),
    ).toEqual(['down', 'move', 'up']);
  });

  it('asks for the batches a second the component asked for, at the most', async () => {
    const started = startMediaRuntime({
      media: { input: { action: { name: 'page-input' }, events: ['pointer'], maxRate: 2 } },
    });
    const session = await started.mount();

    for (let tick = 0; tick < 200; tick += 1) {
      session?.send({ input: pointer({ phase: 'down' }) });
      started.timers.advance(10);
      await settleFrames();
    }

    // 2 seconds of events at 2 a second, with the first at once: five at the most.
    expect(batchesSent(started).length).toBeLessThanOrEqual(5);
    expect(batchesSent(started).length).toBeGreaterThanOrEqual(3);
  });

  it('counts a port that fails and goes on, and shows the failure to nobody', async () => {
    const started = startMediaRuntime({
      answer: () => Promise.reject(refusal({ status: 500, message: 'secret' })),
    });
    const session = await started.mount();

    session?.send({ input: pointer({ phase: 'down' }) });
    started.timers.advance(50);
    await settleFrames();

    expect(started.runtime.diagnostics().actionsFailed).toBe(1);
    expect(session?.send({ input: pointer({ phase: 'up' }) })).toEqual({ ok: true });
  });
});

describe('the component is read from the held view for every event', () => {
  it('ends the session when a revision takes the component away', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    started.put({ type: 'stack', id: 'root', children: [] });

    expectEnded(session);
    started.timers.advance(1000);

    expect(started.actions.sent).toHaveLength(0);
  });

  it('ends the session when a revision binds another stream', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    started.put(mediaComponent({ source: { kind: 'frames', stream: 'browser.other' } }));

    expect(session?.snapshot().closed).toBe(true);
  });

  it('follows what a revision changes in the input: a new action name is where the next batch goes', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    started.put(
      mediaComponent({ input: { action: { name: 'other-input' }, events: ['pointer'] } }),
    );
    session?.send({ input: pointer({ phase: 'down' }) });
    started.timers.advance(50);
    await settleFrames();

    expect(started.actions.sent[0]).toMatchObject({ action: 'other-input' });
  });

  it('drops what was queued when the session ends, and never sends it', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    session?.send({ input: pointer({ phase: 'down' }) });
    session?.dispose();
    started.timers.advance(1000);
    await settleFrames();

    expect(started.actions.sent).toHaveLength(0);
    expect(started.timers.pending()).toBe(0);
  });

  it('mounts at most 16 media components at once', async () => {
    const started = startMediaRuntime();
    const sessions = Array.from({ length: 17 }, () =>
      started.runtime.media().mount({ view: started.view, id: PAGE }),
    );

    expect(sessions.filter((session) => session !== undefined)).toHaveLength(16);

    sessions[0]?.dispose();

    expect(started.runtime.media().mount({ view: started.view, id: PAGE })).toBeDefined();
  });
});
