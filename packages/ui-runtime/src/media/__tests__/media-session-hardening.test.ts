import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { describe, expect, it } from 'vitest';
import { mediaComponent } from '../../testing/conformance-media.fake.js';
import { settleFrames } from '../../testing/frame-builders.fake.js';
import { key, pointer, shiftingKey } from '../../testing/media-events.fake.js';
import { startMediaRuntime } from '../../testing/media-runtime.fake.js';
import { entryEvent, putEntry, viewRefOf } from '../../testing/view-entries.fake.js';
import { MEDIA_SEND_DEADLINE_MS } from '../media.constants.js';

const PAGE = componentIdSchema.parse('page');
const ALL = ['pointer', 'wheel', 'key', 'text'];
const input = (name: string, events: string[] = ALL) => ({
  input: { action: { name }, events },
});

/** The first events of each call the action port received, in order. */
const sentTo = (started: ReturnType<typeof startMediaRuntime>) =>
  started.actions.sent.map((call) => (call.by === 'extension' ? call.action : 'harness'));

/** A runtime with a component the user has captured, and its session. */
async function captured() {
  const started = startMediaRuntime();

  return { started, session: await started.mountCaptured() };
}

/** A runtime whose action never answers, with one pointer batch sent and still in flight. */
async function inFlight() {
  const started = startMediaRuntime({ answer: () => new Promise<never>(() => undefined) });
  const session = await started.mount();

  session?.send({ input: pointer({ phase: 'down' }) });
  started.timers.advance(50);

  return { started, session };
}

describe('a media component is only mounted where it could be drawn and followed', () => {
  it('is refused when the runtime did not announce media: the view is degraded, so no input path exists', async () => {
    const started = startMediaRuntime({ announced: false });

    expect(await started.mount()).toBeUndefined();
    expect(started.sources.frames).toHaveLength(0);
  });

  it('is refused for a view whose owner may not follow the stream, with the stream live for its owner', async () => {
    const started = startMediaRuntime();
    const browser = await started.mount();

    for (const owner of ['other', 'harness']) {
      started.emit(entryEvent(putEntry({ root: mediaComponent(), owner, position: 20 })));

      expect(started.runtime.media().mount({ view: viewRefOf(owner), id: PAGE })).toBeUndefined();
    }

    expect(browser?.snapshot().closed).toBe(false);
    expect(started.sources.frames).toHaveLength(1);
  });

  it('offers no input to a session whose stream its owner cannot follow', async () => {
    const started = startMediaRuntime({ owner: 'other' });

    expect(await started.mount()).toBeUndefined();
  });
});

describe('capture takes only the user, exactly', () => {
  it.each([
    ['trusted as the string "false"', { via: 'click', trusted: 'false' }],
    ['trusted as 1', { via: 'click', trusted: 1 }],
    ['trusted as an object', { via: 'click', trusted: {} }],
    ['trusted missing', { via: 'click' }],
    ['via in lower case enter', { via: 'enter', trusted: true }],
    ['via keyboard', { via: 'keyboard', trusted: true }],
    ['via missing', { trusted: true }],
  ])('refuses %s', async (_name, gesture) => {
    const started = startMediaRuntime();
    const session = await started.mount();

    expect(session?.capture(gesture as never)).toEqual({ ok: false, reason: 'untrusted' });
    expect(session?.snapshot().captured).toBe(false);
  });

  it('accepts a click and Enter', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    expect(session?.capture({ via: 'Enter', trusted: true })).toEqual({ ok: true });
    expect(session?.capture({ via: 'click', trusted: true })).toEqual({ ok: true });
  });
});

describe('send and capture never throw', () => {
  it('answers a missing, a hostile or a throwing argument with a refusal, and counts what threw', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();
    const boom = {
      get input(): never {
        throw new TypeError('hostile getter');
      },
    };

    for (const hostile of [undefined, null, 7, 'x', boom, { input: boom }]) {
      expect(session?.send(hostile as never)).toEqual({ ok: false, reason: 'invalid' });
    }

    expect(
      session?.capture({
        get trusted(): never {
          throw new TypeError('hostile getter');
        },
        via: 'click',
      } as never),
    ).toEqual({ ok: false, reason: 'untrusted' });
    expect(session?.capture(undefined as never)).toEqual({ ok: false, reason: 'untrusted' });
    expect(started.runtime.diagnostics().errors).toBeGreaterThanOrEqual(2);
  });

  it('uses the copy it checked: a getter that says Escape only the second time sends what it said first', async () => {
    const { started, session } = await captured();

    session?.send({ input: shiftingKey({ first: 'a', later: 'Escape' }) });
    started.timers.advance(100);
    await settleFrames();

    expect(started.sentInput()).toEqual([key({ key: 'a' })]);
  });

  it('copies what is handed over, so changing it afterwards changes nothing that was queued', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();
    const event = pointer({ phase: 'down', x: 0.25 });
    const offered = { input: { ...event, mods: { ...event.mods } } };

    session?.send(offered);
    offered.input.x = 0.9;
    started.timers.advance(100);
    await settleFrames();

    expect(started.actions.sent[0]).toMatchObject({ body: { input: [{ x: 0.25 }] } });
  });
});

describe('a revision that changes where input goes releases the capture and drops what was queued', () => {
  it('drops a key typed before the action was swapped, and sends the next pointer to the new action', async () => {
    const { started, session } = await captured();

    session?.send({ input: key({ key: 'a' }) });
    started.put(mediaComponent(input('other-input')));

    expect(session?.snapshot().captured).toBe(false);
    expect(session?.send({ input: key({ key: 'b' }) })).toEqual({
      ok: false,
      reason: 'not_captured',
    });

    session?.send({ input: pointer({ phase: 'down' }) });
    started.timers.advance(200);
    await settleFrames();

    expect(sentTo(started)).toEqual(['other-input']);
    expect(started.actions.sent[0]).toMatchObject({ body: { input: [{ t: 'pointer' }] } });
  });

  it('does the same when the payload of the action changes', async () => {
    const { started, session } = await captured();

    session?.send({ input: key({ key: 'a' }) });
    started.put(
      mediaComponent({
        input: { action: { name: 'page-input', payload: { tab: 2 } }, events: ALL },
      }),
    );
    started.timers.advance(200);
    await settleFrames();

    expect(session?.snapshot().captured).toBe(false);
    expect(started.actions.sent).toEqual([]);
  });

  it('does the same when the events offered change, so a key typed before a revision that drops key never goes', async () => {
    const { started, session } = await captured();

    session?.send({ input: key({ key: 'a' }) });
    started.put(mediaComponent(input('page-input', ['pointer'])));
    started.timers.advance(200);
    await settleFrames();

    expect(session?.snapshot()).toMatchObject({ captured: false, accepts: ['pointer'] });
    expect(started.actions.sent).toEqual([]);
  });

  it('keeps the capture and what was queued for a revision that changes nothing about input', async () => {
    const { started, session } = await captured();

    session?.send({ input: key({ key: 'a' }) });
    started.put(mediaComponent({ alt: 'A new title' }));
    started.timers.advance(200);
    await settleFrames();

    expect(session?.snapshot().captured).toBe(true);
    expect(sentTo(started)).toEqual(['page-input']);
  });
});

describe('an action that never answers does not wedge the input', () => {
  it('aborts the call at the deadline, reports it and sends the next batch', async () => {
    const { started, session } = await inFlight();

    expect(started.actions.sent).toHaveLength(1);
    expect(started.actions.signals[0]?.aborted).toBe(false);

    session?.send({ input: pointer({ phase: 'up' }) });
    started.timers.advance(MEDIA_SEND_DEADLINE_MS - 1000);

    // Still in flight: the second batch waits, as one is sent at a time.
    expect(started.actions.sent).toHaveLength(1);

    started.timers.advance(1000);
    await settleFrames();

    expect(started.actions.signals[0]?.aborted).toBe(true);
    expect(started.runtime.diagnostics()).toMatchObject({ errors: 1, actionsFailed: 1 });

    started.timers.advance(200);
    await settleFrames();

    expect(started.actions.sent).toHaveLength(2);
    expect(started.actions.sent[1]).toMatchObject({ body: { input: [{ phase: 'up' }] } });
  });

  it('leaves no timer and no call in flight once the session is disposed', async () => {
    const { started, session } = await inFlight();

    session?.dispose();
    await settleFrames();

    expect(started.timers.pending()).toBe(0);
    expect(started.actions.signals[0]?.aborted).toBe(true);
  });
});

describe('a disposed session leaves nothing behind', () => {
  it('has no pending timer and no queued input the moment it is disposed', async () => {
    const started = startMediaRuntime();
    const session = await started.mount();

    session?.send({ input: pointer({ phase: 'down' }) });

    expect(started.timers.pending()).toBe(1);

    session?.dispose();

    expect(started.timers.pending()).toBe(0);

    started.timers.advance(10_000);
    await settleFrames();

    expect(started.actions.sent).toEqual([]);
  });
});
