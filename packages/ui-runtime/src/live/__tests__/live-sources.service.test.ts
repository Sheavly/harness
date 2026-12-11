import { describe, expect, it, vi } from 'vitest';
import { entriesParams, fakeSourcePort, outputParams } from '../../testing/source-port.fake.js';
import { CHUNKS_PER_TURN, MAX_LIVE_SOURCES } from '../live.constants.js';
import type { LiveParams, SourcePort } from '../live.types.js';
import { LiveSourcesService } from '../live-sources.service.js';

const encode = (text: string) => new TextEncoder().encode(text);
const turn = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
/** The chunk is read in the first turn and its listeners are told in the next. */
const tick = async () => {
  await turn();
  await turn();
};
const quiet = () => undefined;
const harness = { by: 'harness' } as const;
const notes = { by: 'extension', extension: 'notes' } as const;

function outputOf(node: string, tail?: number): LiveParams {
  return outputParams({ node, ...(tail && { tail }) });
}

function setup(port?: SourcePort) {
  const onThrow = vi.fn();
  const live = new LiveSourcesService({ ...(port && { port }), onThrow });

  return { live, onThrow };
}

/** Live sources on a fake port a test drives. */
function driven() {
  const fake = fakeSourcePort();

  return { fake, ...setup(fake.port) };
}

/** Live sources on a fake port, with the output of `c1` already followed. */
function followingC1(tail?: number) {
  const context = driven();
  const params = outputOf('c1', tail);

  context.live.subscribe({ params, listener: quiet });

  return { ...context, params };
}

/** Delivers text on the first output of the fake port and lets the runtime read it. */
async function deliver(params: { fake: ReturnType<typeof fakeSourcePort>; text: string }) {
  params.fake.outputs[0]?.push(encode(params.text));
  await tick();
}

describe('LiveSourcesService following', () => {
  it('reads a node output into lines and tells its listener on each chunk', async () => {
    const { fake, live } = driven();
    const listener = vi.fn();

    live.subscribe({ params: outputOf('c1'), listener });
    await deliver({ fake, text: 'one\ntw' });
    await deliver({ fake, text: 'o\n' });

    expect(live.snapshot(outputOf('c1'))).toMatchObject({ status: 'live', lines: ['one', 'two'] });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(live.isLive(outputOf('c1'))).toBe(true);
    expect(live.hasLive()).toBe(true);
  });

  it('hands out the same snapshot until the source changes', async () => {
    const { fake, live, params } = followingC1();

    await deliver({ fake, text: 'a\n' });

    const before = live.snapshot(params);

    expect(live.snapshot(params)).toBe(before);

    await deliver({ fake, text: 'b\n' });

    expect(live.snapshot(params)).not.toBe(before);
    expect(live.snapshot(params).version).toBeGreaterThan(before.version);
  });

  it('keeps only the tail the view asked for', async () => {
    const { fake, live, params } = followingC1(2);

    await deliver({ fake, text: 'a\nb\nc\n' });

    expect(live.snapshot(params).lines).toEqual(['b', 'c']);
  });

  it('opens one source for the views that ask for the same one and one for another tail', () => {
    const { fake, live } = driven();

    live.subscribe({ params: outputOf('c1'), listener: quiet });
    live.subscribe({ params: outputOf('c1'), listener: quiet });

    expect(fake.outputs).toHaveLength(1);

    live.subscribe({ params: outputOf('c1', 5), listener: quiet });

    expect(fake.outputs).toHaveLength(2);
  });

  it('stops the source and forgets its lines when the last subscriber leaves', async () => {
    const { fake, live } = driven();
    const params = outputOf('c1');
    const first = live.subscribe({ params, listener: quiet });
    const second = live.subscribe({ params, listener: quiet });

    await deliver({ fake, text: 'a\n' });
    first();
    await tick();

    expect(fake.outputs[0]?.signal.aborted).toBe(false);

    second();
    second();
    await tick();

    expect(fake.outputs[0]?.signal.aborted).toBe(true);
    expect(fake.outputs[0]?.released()).toBe(true);
    expect(live.snapshot(params)).toMatchObject({ status: 'idle', lines: [] });
  });

  it('keeps the lines and says ended when the source ends', async () => {
    const { fake, live, params } = followingC1();

    fake.outputs[0]?.push(encode('done'));
    fake.outputs[0]?.end();
    await tick();

    expect(live.snapshot(params)).toMatchObject({ status: 'ended', lines: ['done'] });
    expect(live.isLive(params)).toBe(false);
    expect(live.hasLive()).toBe(false);
  });

  it('keeps the lines and says failed, without throwing, when the source throws', async () => {
    const { fake, live, onThrow, params } = followingC1();

    fake.outputs[0]?.push(encode('partial\n'));
    fake.outputs[0]?.fail(new Error('connection lost'));
    await tick();

    expect(live.snapshot(params)).toMatchObject({ status: 'failed', lines: ['partial'] });
    expect(onThrow).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sourceErrors' }));
    expect(live.hasLive()).toBe(false);
  });

  it('ignores a chunk that is not bytes', async () => {
    const { fake, live, params } = followingC1();

    fake.outputs[0]?.push('text' as unknown as Uint8Array);
    await deliver({ fake, text: 'ok\n' });

    expect(live.snapshot(params).lines).toEqual(['ok']);
  });
});

describe('LiveSourcesService limits', () => {
  it('has nothing to follow without a port', () => {
    const { live } = setup();
    const stop = live.subscribe({ params: outputOf('c1'), listener: quiet });

    expect(live.snapshot(outputOf('c1')).status).toBe('unavailable');

    stop();
  });

  it('refuses a source past the cap and follows again once one is released and has settled', async () => {
    const { fake, live } = driven();
    const stops = Array.from({ length: MAX_LIVE_SOURCES }, (_, index) =>
      live.subscribe({ params: outputOf(`n${index}`), listener: quiet }),
    );

    const stopOver = live.subscribe({ params: outputOf('over'), listener: quiet });

    expect(fake.outputs).toHaveLength(MAX_LIVE_SOURCES);
    expect(live.snapshot(outputOf('over')).status).toBe('unavailable');

    // Nobody waits for the slot any more: the next source to ask gets it.
    stopOver();

    stops[0]?.();
    await tick();
    live.subscribe({ params: outputOf('after'), listener: quiet });

    expect(live.snapshot(outputOf('after')).status).toBe('live');
  });

  it('gives the event loop a turn while a source always has the next chunk ready', async () => {
    const chunk = encode('x\n');
    const port: SourcePort = {
      nodeEntries: () =>
        fakeSourcePort().port.nodeEntries({ node: 'x', signal: new AbortController().signal }),
      nodeOutput: () =>
        (async function* flood() {
          for (let count = 0; count < CHUNKS_PER_TURN * 3; count += 1) yield chunk;
        })(),
    };
    const { live } = setup(port);
    let timerRan = false;
    let timerRanBeforeEnd = false;

    setTimeout(() => {
      timerRan = true;
    }, 0);
    live.subscribe({
      params: outputOf('c1'),
      listener: () => {
        if (live.snapshot(outputOf('c1')).status === 'ended') timerRanBeforeEnd = timerRan;
      },
    });
    await vi.waitFor(() => expect(live.snapshot(outputOf('c1')).status).toBe('ended'));

    expect(timerRanBeforeEnd).toBe(true);
  });

  it('treats a port that throws instead of returning an iterable as unavailable', () => {
    const port: SourcePort = {
      nodeEntries: () => {
        throw new Error('no entries');
      },
      nodeOutput: () => {
        throw new Error('no output');
      },
    };
    const { live, onThrow } = setup(port);

    live.subscribe({ params: outputOf('c1'), listener: quiet });

    expect(live.snapshot(outputOf('c1')).status).toBe('unavailable');
    expect(onThrow).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sourceErrors' }));
  });

  it('stops every source on close and ignores what they deliver after', async () => {
    const { fake, live } = driven();
    const listener = vi.fn();

    live.subscribe({ params: outputOf('c1'), listener });
    live.close();
    await deliver({ fake, text: 'late\n' });

    expect(fake.outputs[0]?.signal.aborted).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(live.hasLive()).toBe(false);

    const stop = live.subscribe({ params: outputOf('c2'), listener });

    stop();

    expect(fake.outputs).toHaveLength(1);
  });

  it('calls every listener when one throws and reports the throw', async () => {
    const { fake, live, onThrow } = driven();
    const after = vi.fn();

    live.subscribe({
      params: outputOf('c1'),
      listener: () => {
        throw new Error('listener');
      },
    });
    live.subscribe({ params: outputOf('c1'), listener: after });
    await deliver({ fake, text: 'a\n' });

    expect(after).toHaveBeenCalledTimes(1);
    expect(onThrow).toHaveBeenCalledTimes(1);
    expect(onThrow).toHaveBeenCalledWith(expect.objectContaining({ kind: 'listenerErrors' }));
  });
});

describe('LiveSourcesService entries', () => {
  const entriesOf = (types?: string[]): LiveParams =>
    entriesParams({ node: 'x1', owner: notes, ...(types && { types }) });

  it('reads the entries of the view owner as lines and skips what the owner does not own', async () => {
    const { fake, live } = driven();

    live.subscribe({ params: entriesOf(), listener: quiet });
    fake.entries[0]?.push({ type: 'notes.added', text: 'first' });
    fake.entries[0]?.push({ type: 'other.added', text: 'not yours' });
    fake.entries[0]?.push({ type: 'notesy.added', text: 'prefix only' });
    fake.entries[0]?.push({ text: 'no type' } as never);
    fake.entries[0]?.push({ type: 'notes.done', text: 'second' });
    await tick();

    expect(live.snapshot(entriesOf()).lines).toEqual(['first', 'second']);
  });

  it('passes the entry types it was asked for and keeps only those', async () => {
    const { fake, live } = driven();

    live.subscribe({ params: entriesOf(['notes.added']), listener: quiet });
    fake.entries[0]?.push({ type: 'notes.added', text: 'kept' });
    fake.entries[0]?.push({ type: 'notes.done', text: 'other type' });
    await tick();

    expect(fake.entries[0]?.types).toEqual(['notes.added']);
    expect(live.snapshot(entriesOf(['notes.added'])).lines).toEqual(['kept']);
  });

  it('refuses entry types of another extension and every entry source of the harness', () => {
    const { fake, live } = driven();

    live.subscribe({ params: entriesOf(['other.secret']), listener: quiet });
    live.subscribe({ params: entriesParams({ node: 'x1', owner: harness }), listener: quiet });

    expect(fake.entries).toHaveLength(0);
    expect(live.snapshot(entriesOf(['other.secret'])).status).toBe('unavailable');
  });
});
