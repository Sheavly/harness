import { describe, expect, it } from 'vitest';
import { fakeSourcePort, outputParams } from '../../testing/source-port.fake.js';
import { fakeViewFeed } from '../../testing/view-feed.fake.js';
import { createUiRuntime } from '../runtime.helper.js';
import type { SourcePort } from '../../live/live.types.js';

const params = outputParams({ node: 'c1' });
const turn = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
/** A chunk is read in the first turn and its listeners are told in the next. */
const tick = async () => {
  await turn();
  await turn();
};

function runtimeWith(sources?: SourcePort) {
  return createUiRuntime({
    feed: fakeViewFeed().feed,
    capabilities: { components: [], surfaces: [] },
    ...(sources && { sources }),
  });
}

describe('runtime.live()', () => {
  it('follows a source through the port the app gave', async () => {
    const fake = fakeSourcePort();
    const runtime = runtimeWith(fake.port);

    runtime.live().subscribe({ params, listener: () => undefined });
    fake.outputs[0]?.push(new TextEncoder().encode('hello\n'));
    await tick();

    expect(runtime.live().snapshot(params)).toMatchObject({ status: 'live', lines: ['hello'] });
  });

  it('says a source is unavailable when the app gave no port', () => {
    const runtime = runtimeWith();

    runtime.live().subscribe({ params, listener: () => undefined });

    expect(runtime.live().snapshot(params).status).toBe('unavailable');
  });

  it('stops every source when the runtime closes', () => {
    const fake = fakeSourcePort();
    const runtime = runtimeWith(fake.port);

    runtime.live().subscribe({ params, listener: () => undefined });
    runtime.close();

    expect(fake.outputs[0]?.signal.aborted).toBe(true);
    expect(runtime.live().hasLive()).toBe(false);
  });

  it('counts a throwing live listener as a listener error and keeps going', async () => {
    const fake = fakeSourcePort();
    const runtime = runtimeWith(fake.port);

    runtime.live().subscribe({
      params,
      listener: () => {
        throw new Error('listener');
      },
    });
    fake.outputs[0]?.push(new TextEncoder().encode('a\n'));
    await tick();

    expect(runtime.diagnostics().listenerErrors).toBe(1);
    expect(runtime.live().snapshot(params).lines).toEqual(['a']);
  });
});
