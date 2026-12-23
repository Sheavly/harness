import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import { describe, expect, it, vi } from 'vitest';
import type { LiveThrow, SourcePort } from '../../live/live.types.js';
import { BROWSER } from '../../testing/frame-builders.constants.js';
import { portFrame, settleFrames } from '../../testing/frame-builders.fake.js';
import { fakeSourcePort } from '../../testing/source-port.fake.js';
import type { FakeFrameStream } from '../../testing/source-port.types.js';
import { FrameSourcesService } from '../frame-sources.service.js';
import type { FrameParams } from '../frames.types.js';

const page: FrameParams = { stream: 'browser.page', owner: BROWSER };
const noop = (): void => undefined;

/** A service whose port has the given `frames` (or none), and nodes that give nothing. */
function serviceWith(frames: SourcePort['frames'], onThrow: (report: LiveThrow) => void = noop) {
  const quiet = fakeSourcePort().port;

  return new FrameSourcesService({
    port: {
      nodeOutput: (params) => quiet.nodeOutput(params),
      nodeEntries: (params) => quiet.nodeEntries(params),
      ...(frames && { frames }),
    },
    onThrow,
  });
}

function start() {
  const fake = fakeSourcePort();
  const reports: LiveThrow[] = [];
  const service = new FrameSourcesService({ port: fake.port, onThrow: (r) => reports.push(r) });

  return { ...fake, service, reports };
}

/** A service with `page` followed by one listener, and the port's first stream to drive. */
async function following() {
  const started = start();
  const listener = vi.fn();

  started.service.subscribe({ params: page, listener });
  await settleFrames();

  return { ...started, listener, stream: started.frames[0] };
}

/** Pushes frames of these `seq` to the stream and lets them be read. */
async function deliver(params: { stream: FakeFrameStream | undefined; seqs: number[] }) {
  for (const seq of params.seqs) params.stream?.push(portFrame({ seq }));

  await settleFrames();
}

describe('one held frame, the newest', () => {
  it('tells its listener once for a burst of frames, and holds the last of them', async () => {
    const { service, stream, listener } = await following();

    await deliver({ stream, seqs: [0, 1, 2, 3, 4] });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(service.snapshot(page)).toMatchObject({ status: 'live' });
    expect(service.snapshot(page).frame?.seq).toBe(4);
  });

  it('drops a frame that is not newer than the one it holds', async () => {
    const { service, stream } = await following();

    await deliver({ stream, seqs: [5] });

    const held = service.snapshot(page);

    await deliver({ stream, seqs: [4, 5] });

    expect(service.snapshot(page)).toBe(held);
  });

  it('gives the same snapshot object until something changes', async () => {
    const { service, stream } = await following();

    await deliver({ stream, seqs: [0] });

    expect(service.snapshot(page)).toBe(service.snapshot(page));
  });

  it('shares one reading and one decoded frame between every component of the stream', async () => {
    const { service, stream, frames } = await following();

    service.subscribe({ params: page, listener: vi.fn() });
    await deliver({ stream, seqs: [0] });

    expect(frames).toHaveLength(1);
    expect(stream?.streams).toEqual(['browser.page']);
    expect(service.snapshot(page).frame).toBe(service.snapshot(page).frame);
  });

  it('reads only what is valid: a frame that is not is dropped and the held one stays', async () => {
    const { service, stream } = await following();

    stream?.push(portFrame({ seq: 2, stream: 'other.page' }));
    stream?.push({ header: 'x', bytes: new Uint8Array(1) } as never);
    await deliver({ stream, seqs: [1] });

    expect(service.snapshot(page).frame?.seq).toBe(1);
  });
});

describe('a stream follows its listeners and goes nowhere after they leave', () => {
  it('stops the port, lets the iterator go and drops the frame when the last listener leaves', async () => {
    const { service, frames } = start();
    const first = service.subscribe({ params: page, listener: vi.fn() });
    const second = service.subscribe({ params: page, listener: vi.fn() });

    await settleFrames();
    frames[0]?.push(portFrame({ seq: 0 }));
    await settleFrames();
    first();

    expect(frames[0]?.signal.aborted).toBe(false);

    second();
    await settleFrames();

    expect(frames[0]?.signal.aborted).toBe(true);
    expect(frames[0]?.released()).toBe(true);
    expect(service.snapshot(page)).toMatchObject({ status: 'idle', frame: undefined });
  });

  it('does not call a listener that left, and a frame pushed after goes nowhere', async () => {
    const { service, frames } = start();
    const listener = vi.fn();
    const leave = service.subscribe({ params: page, listener });

    await settleFrames();
    leave();
    frames[0]?.push(portFrame({ seq: 0 }));
    await settleFrames();

    expect(listener).not.toHaveBeenCalled();
    expect(service.snapshot(page).frame).toBeUndefined();
  });

  it('starts afresh when the stream is followed again: nothing old is held, and seq starts again', async () => {
    const { service, frames } = start();
    const leave = service.subscribe({ params: page, listener: vi.fn() });

    await settleFrames();
    frames[0]?.push(portFrame({ seq: 40 }));
    await settleFrames();
    leave();
    service.subscribe({ params: page, listener: vi.fn() });
    await settleFrames();

    expect(frames).toHaveLength(2);
    expect(service.snapshot(page).frame).toBeUndefined();

    frames[1]?.push(portFrame({ seq: 0 }));
    await settleFrames();

    expect(service.snapshot(page).frame?.seq).toBe(0);
  });

  it('stops every stream and ignores what a port delivers after close', async () => {
    const { service, frames } = start();
    const listener = vi.fn();

    service.subscribe({ params: page, listener });
    await settleFrames();
    service.close();
    frames[0]?.push(portFrame({ seq: 0 }));
    await settleFrames();

    expect(frames[0]?.signal.aborted).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(service.subscribe({ params: page, listener })).toBeTypeOf('function');
    expect(frames).toHaveLength(1);
  });

  it('lets an iterable that arrives after the listener left go at once', async () => {
    let resolveOpen: (iterable: AsyncIterable<never>) => void = () => undefined;
    let released = false;
    const iterable: AsyncIterable<never> = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise(() => undefined),
        return: () => {
          released = true;

          return Promise.resolve({ done: true, value: undefined });
        },
      }),
    };
    const service = serviceWith(
      () =>
        new Promise((resolve) => {
          resolveOpen = resolve;
        }),
    );

    service.subscribe({ params: page, listener: vi.fn() })();
    resolveOpen(iterable);
    await settleFrames();

    expect(released).toBe(true);
  });
});

describe('what may be followed', () => {
  it('follows no stream of another extension, none for the harness and none that is no name', async () => {
    const { service, frames } = start();
    const listener = vi.fn();
    const unavailable = (params: FrameParams) => {
      service.subscribe({ params, listener });

      return service.snapshot(params).status;
    };

    expect(unavailable({ stream: 'browser.page', owner: { by: 'harness' } })).toBe('unavailable');
    expect(unavailable({ stream: 'other.page', owner: BROWSER })).toBe('unavailable');
    expect(unavailable({ stream: 'browser.', owner: BROWSER })).toBe('unavailable');
    expect(unavailable({ stream: '__proto__', owner: BROWSER })).toBe('unavailable');
    expect(frames).toHaveLength(0);
  });

  it('is unavailable with no port, or a port that follows no frames', () => {
    const none = new FrameSourcesService({ onThrow: () => undefined });
    const noFrames = serviceWith(undefined);

    expect(none.snapshot(page).status).toBe('unavailable');
    expect(noFrames.snapshot(page).status).toBe('unavailable');
  });

  it('follows at most 4 streams at once, and a stream that ignores the abort keeps its slot', async () => {
    let opened = 0;
    // A port that ignores the abort: its iteration never answers and never stops.
    const stubborn: AsyncIterable<never> = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise(() => undefined),
        return: () => new Promise(() => undefined),
      }),
    };
    const service = serviceWith(() => {
      opened += 1;

      return Promise.resolve(stubborn);
    });
    const names = ['a', 'b', 'c', 'd'].map((name) => `browser.${name}`);
    const leaves = names.map((stream) =>
      service.subscribe({ params: { stream, owner: BROWSER }, listener: vi.fn() }),
    );
    const fifth: FrameParams = { stream: 'browser.e', owner: BROWSER };

    await settleFrames();
    service.subscribe({ params: fifth, listener: vi.fn() });

    expect(opened).toBe(4);
    expect(service.snapshot(fifth).status).toBe('unavailable');

    // Leaving frees no slot while the port's iteration has not settled: leaving and following
    // again over and over opens at most 4.
    for (const leave of leaves) leave();

    for (const stream of names) {
      service.subscribe({ params: { stream, owner: BROWSER }, listener: vi.fn() });
    }

    service.subscribe({ params: fifth, listener: vi.fn() });

    expect(opened).toBe(4);
    expect(service.snapshot(fifth).status).toBe('unavailable');
  });

  it('frees a slot when the port settles', async () => {
    const { service, frames } = start();
    const names = ['a', 'b', 'c', 'd'].map((name) => `browser.${name}`);

    for (const stream of names) {
      service.subscribe({ params: { stream, owner: BROWSER }, listener: vi.fn() });
    }

    const fifth: FrameParams = { stream: 'browser.e', owner: BROWSER };

    await settleFrames();
    frames[0]?.end();
    await settleFrames();
    service.subscribe({ params: fifth, listener: vi.fn() });
    await settleFrames();

    expect(frames).toHaveLength(5);
  });
});

describe('a live following is only ever the owner that made it', () => {
  const intruders: { name: string; owner: ViewOwner }[] = [
    { name: 'another extension', owner: { by: 'extension', extension: 'other' } },
    { name: 'the harness', owner: { by: 'harness' } },
  ];

  it.each(intruders)(
    'shows $name no frame of a stream browser follows, and tells it nothing',
    async ({ owner }) => {
      const { service, frames } = start();

      service.subscribe({ params: page, listener: vi.fn() });
      await settleFrames();
      frames[0]?.push(portFrame({ seq: 3 }));
      await settleFrames();

      expect(service.snapshot(page).frame?.seq).toBe(3);

      const intruder: FrameParams = { stream: 'browser.page', owner };
      const listener = vi.fn();
      const stop = service.subscribe({ params: intruder, listener });

      expect(service.snapshot(intruder)).toMatchObject({ status: 'unavailable', frame: undefined });

      frames[0]?.push(portFrame({ seq: 4 }));
      await settleFrames();

      expect(listener).not.toHaveBeenCalled();
      expect(service.snapshot(intruder).frame).toBeUndefined();

      // Leaving is not leaving browser's stream: the owner's following goes on.
      stop();

      expect(frames[0]?.signal.aborted).toBe(false);
      expect(service.snapshot(page).frame?.seq).toBe(4);
      expect(frames).toHaveLength(1);
    },
  );
});

describe('failures are statuses, never throws', () => {
  it('is failed, and reported once, when the port rejects or throws', async () => {
    const reports: LiveThrow[] = [];
    const onThrow = (report: LiveThrow) => reports.push(report);
    const rejecting = serviceWith(() => Promise.reject(new Error('refused')), onThrow);
    const throwing = serviceWith(() => {
      throw new Error('sync');
    }, onThrow);

    rejecting.subscribe({ params: page, listener: vi.fn() });
    throwing.subscribe({ params: page, listener: vi.fn() });
    await settleFrames();

    expect(rejecting.snapshot(page).status).toBe('failed');
    expect(throwing.snapshot(page).status).toBe('failed');
    expect(reports.map(({ kind }) => kind)).toEqual(['sourceErrors', 'sourceErrors']);
  });

  it('keeps the last frame when the stream ends or fails, and says which', async () => {
    const { service, frames } = start();
    const ended = vi.fn();

    service.subscribe({ params: page, listener: ended });
    await settleFrames();
    frames[0]?.push(portFrame({ seq: 1 }));
    await settleFrames();
    frames[0]?.end();
    await settleFrames();

    expect(service.snapshot(page)).toMatchObject({ status: 'ended' });
    expect(service.snapshot(page).frame?.seq).toBe(1);

    const failing = start();

    failing.service.subscribe({ params: page, listener: vi.fn() });
    await settleFrames();
    failing.frames[0]?.push(portFrame({ seq: 1 }));
    failing.frames[0]?.fail(new Error('dropped'));
    await settleFrames();

    expect(failing.service.snapshot(page).status).toBe('failed');
    expect(failing.service.snapshot(page).frame?.seq).toBe(1);
    expect(failing.reports.map(({ kind }) => kind)).toEqual(['sourceErrors']);
  });

  it('reports a listener that throws and still calls the others', async () => {
    const { service, frames, reports } = start();
    const other = vi.fn();

    service.subscribe({
      params: page,
      listener: () => {
        throw new Error('listener');
      },
    });
    service.subscribe({ params: page, listener: other });
    await settleFrames();
    frames[0]?.push(portFrame({ seq: 0 }));
    await settleFrames();

    expect(other).toHaveBeenCalledTimes(1);
    expect(reports.map(({ kind }) => kind)).toEqual(['listenerErrors']);
  });

  it('reports a frame that throws while it is read and carries on with the next', async () => {
    const { service, frames, reports } = start();

    service.subscribe({ params: page, listener: vi.fn() });
    await settleFrames();
    frames[0]?.push({
      get header(): never {
        throw new Error('hostile');
      },
      bytes: new Uint8Array(1),
    });
    frames[0]?.push(portFrame({ seq: 1 }));
    await settleFrames();

    expect(reports.map(({ kind }) => kind)).toEqual(['sourceErrors']);
    expect(service.snapshot(page).frame?.seq).toBe(1);
  });
});
