import { describe, expect, it } from 'vitest';
import { liveFixtures } from '../../testing/conformance-live.fake.js';
import { fixturePort } from '../../testing/conformance-live-port.fake.js';
import { BROWSER } from '../../testing/frame-builders.constants.js';
import { portFrame, settleFrames } from '../../testing/frame-builders.fake.js';
import { runtimeWith } from '../../testing/runtime-with-sources.fake.js';
import { fakeSourcePort } from '../../testing/source-port.fake.js';

const page = { stream: 'browser.page', owner: BROWSER };
const quiet = () => undefined;

/** A runtime that follows `page` through a fake port, with the first stream the port opened. */
async function followed() {
  const fake = fakeSourcePort();
  const runtime = runtimeWith(fake.port);

  runtime.frames().subscribe({ params: page, listener: quiet });
  await settleFrames();

  return { runtime, stream: fake.frames[0] };
}

describe('runtime.frames()', () => {
  it('follows a stream through the port the app gave and holds its newest frame', async () => {
    const { runtime, stream } = await followed();

    stream?.push(portFrame({ seq: 0 }));
    stream?.push(portFrame({ seq: 1 }));
    await settleFrames();

    expect(runtime.frames().snapshot(page)).toMatchObject({ status: 'live' });
    expect(runtime.frames().snapshot(page).frame?.seq).toBe(1);
  });

  it('shows no live frame of browser to another extension or the harness through the runtime', async () => {
    const { runtime, stream } = await followed();

    stream?.push(portFrame({ seq: 7 }));
    await settleFrames();

    for (const owner of [{ by: 'extension', extension: 'other' }, { by: 'harness' }] as const) {
      expect(runtime.frames().snapshot({ stream: 'browser.page', owner })).toMatchObject({
        status: 'unavailable',
        frame: undefined,
      });
    }

    expect(runtime.frames().snapshot(page).frame?.seq).toBe(7);
  });

  it('delivers what the live fixture of the frames kind gives, and ends', async () => {
    const fixture = liveFixtures().find(({ name }) => name === 'source/frames');
    const sources = fixture?.input.kind === 'live' ? fixture.input.sources : [];
    const runtime = runtimeWith(fixturePort(sources));

    runtime.frames().subscribe({ params: page, listener: quiet });
    await settleFrames();

    expect(runtime.frames().snapshot(page)).toMatchObject({ status: 'ended' });
    expect(runtime.frames().snapshot(page).frame).toMatchObject({
      seq: 1,
      mediaType: 'image/png',
      width: 2,
    });
  });

  it('says a stream is unavailable when the app gave no port', () => {
    const runtime = runtimeWith();

    runtime.frames().subscribe({ params: page, listener: quiet });

    expect(runtime.frames().snapshot(page).status).toBe('unavailable');
  });

  it('stops every stream when the runtime closes', async () => {
    const { runtime, stream } = await followed();

    runtime.close();

    expect(stream?.signal.aborted).toBe(true);
    expect(runtime.frames().snapshot(page).frame).toBeUndefined();
  });

  it('counts a failing port and a throwing listener, and keeps going', async () => {
    const fake = fakeSourcePort();
    const runtime = runtimeWith(fake.port);

    runtime.frames().subscribe({
      params: page,
      listener: () => {
        throw new Error('listener');
      },
    });
    await settleFrames();
    fake.frames[0]?.push(portFrame({ seq: 0 }));
    fake.frames[0]?.fail(new Error('stream'));
    await settleFrames();

    expect(runtime.diagnostics()).toMatchObject({ listenerErrors: 1, sourceErrors: 1 });
    expect(runtime.frames().snapshot(page).status).toBe('failed');
  });
});
