import { describe, expect, it, vi } from 'vitest';
import { entriesParams, fakeSourcePort, outputParams } from '../../testing/source-port.fake.js';
import { MAX_LIVE_SOURCES } from '../live.constants.js';
import type { SourcePort } from '../live.types.js';
import { LiveSourcesService } from '../live-sources.service.js';

const quiet = () => undefined;
const turns = async (count = 3) => {
  for (let turn = 0; turn < count; turn += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};

function servicesOn(port: SourcePort) {
  const onThrow = vi.fn();

  return { live: new LiveSourcesService({ port, onThrow }), onThrow };
}

/** A port whose sources never yield and ignore the abort, as a stuck transport does; it counts what it was asked. */
function hungPort() {
  const opened: string[] = [];
  const returned: string[] = [];
  const port: SourcePort = {
    nodeOutput: ({ node }) => {
      opened.push(node);

      return {
        [Symbol.asyncIterator]: () => ({
          next: () => new Promise<IteratorResult<Uint8Array>>(() => undefined),
          return: () => {
            returned.push(node);

            return Promise.resolve({ done: true, value: undefined });
          },
        }),
      };
    },
    nodeEntries: () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<never>>(() => undefined),
      }),
    }),
  };

  return { port, opened, returned };
}

/** Live sources on a driven fake port with every slot taken by a source that is listened to; `over` is one more. */
function withEverySlotTaken() {
  const fake = fakeSourcePort();
  const { live } = servicesOn(fake.port);

  for (let index = 0; index < MAX_LIVE_SOURCES; index += 1) {
    live.subscribe({ params: outputParams({ node: `n${index}` }), listener: quiet });
  }

  return { fake, live, over: outputParams({ node: 'over' }) };
}

describe('the cap bounds iterations opened and not yet settled', () => {
  it('never opens more than the cap for a port that ignores the abort, however often it is followed and left', async () => {
    const { port, opened, returned } = hungPort();
    const { live } = servicesOn(port);

    for (let cycle = 0; cycle < 100; cycle += 1) {
      live.subscribe({ params: outputParams({ node: 'c1' }), listener: quiet })();
    }

    await turns();

    expect(opened).toHaveLength(MAX_LIVE_SOURCES);
    expect(returned).toHaveLength(MAX_LIVE_SOURCES);
    expect(live.hasLive()).toBe(false);

    const stop = live.subscribe({ params: outputParams({ node: 'c1' }), listener: quiet });

    expect(live.snapshot(outputParams({ node: 'c1' })).status).toBe('unavailable');
    expect(opened).toHaveLength(MAX_LIVE_SOURCES);
    stop();
  });

  it('frees the slot of an iteration that settles', async () => {
    const { fake, live, over } = withEverySlotTaken();

    live.subscribe({ params: over, listener: quiet });

    expect(live.snapshot(over).status).toBe('unavailable');

    fake.outputs[0]?.end();
    await turns();

    expect(fake.outputs).toHaveLength(MAX_LIVE_SOURCES + 1);
    expect(live.snapshot(over).status).toBe('live');
  });

  it('opens a source that waited for a slot without it subscribing again, and tells its listener', async () => {
    const { fake, live, over } = withEverySlotTaken();
    const waiting = vi.fn();

    live.subscribe({ params: over, listener: waiting });
    fake.outputs[1]?.fail(new Error('gone'));
    await turns();

    expect(waiting).toHaveBeenCalled();
    expect(live.isLive(over)).toBe(true);
  });

  it('does not open a waiting source nobody listens to any more', async () => {
    const { fake, live, over } = withEverySlotTaken();

    live.subscribe({ params: over, listener: quiet })();
    fake.outputs[0]?.end();
    await turns();

    expect(fake.outputs).toHaveLength(MAX_LIVE_SOURCES);
  });
});

describe('listeners are told once for each turn, however many chunks came', () => {
  it('tells a listener a small bounded number of times for 10,000 tiny chunks, and the last snapshot is right', async () => {
    const encoder = new TextEncoder();
    const port: SourcePort = {
      nodeEntries: (params) => hungPort().port.nodeEntries(params),
      nodeOutput: () =>
        (async function* flood() {
          for (let count = 0; count < 10_000; count += 1) yield encoder.encode(`${count}\n`);
        })(),
    };
    const { live } = servicesOn(port);
    const listener = vi.fn();
    const params = outputParams({ node: 'c1' });

    live.subscribe({ params, listener });
    await vi.waitFor(() => expect(live.snapshot(params).status).toBe('ended'));

    const { lines, version } = live.snapshot(params);

    expect(lines.at(-1)).toBe('9999');
    expect(lines).toHaveLength(200);
    expect(listener.mock.calls.length).toBeGreaterThan(0);
    expect(listener.mock.calls.length).toBeLessThan(100);
    expect(live.snapshot(params).version).toBe(version);
  });

  it('keeps the snapshot of a source the same object until it changes, whatever was told', async () => {
    const fake = fakeSourcePort();
    const { live } = servicesOn(fake.port);
    const params = outputParams({ node: 'c1' });

    live.subscribe({ params, listener: quiet });
    fake.outputs[0]?.push(new TextEncoder().encode('a\n'));
    await turns();

    const before = live.snapshot(params);

    expect(live.snapshot(params)).toBe(before);

    fake.outputs[0]?.push(new TextEncoder().encode('b\n'));
    await turns();

    expect(live.snapshot(params)).not.toBe(before);
    expect(live.snapshot(params).lines).toEqual(['a', 'b']);
  });
});

describe('a source obeying the abort, and a listener that removes another', () => {
  it('does not count the throw of a source that stops by throwing when it is left', async () => {
    const port: SourcePort = {
      nodeEntries: (params) => hungPort().port.nodeEntries(params),
      // A transport that rejects the read it is waiting on when it is aborted.
      nodeOutput: ({ signal }) => ({
        [Symbol.asyncIterator]: () => ({
          next: () =>
            new Promise<IteratorResult<Uint8Array>>((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
            }),
        }),
      }),
    };
    const { live, onThrow } = servicesOn(port);

    live.subscribe({ params: outputParams({ node: 'c1' }), listener: quiet })();
    await turns();

    expect(onThrow).not.toHaveBeenCalled();
  });

  it('does not call a listener a listener removed before its turn', async () => {
    const fake = fakeSourcePort();
    const { live } = servicesOn(fake.port);
    const params = outputParams({ node: 'c1' });
    const second = vi.fn();
    let removeSecond: () => void = quiet;

    live.subscribe({
      params,
      listener: () => {
        removeSecond();
      },
    });
    removeSecond = live.subscribe({ params, listener: second });
    fake.outputs[0]?.push(new TextEncoder().encode('a\n'));
    await turns();

    expect(second).not.toHaveBeenCalled();
  });
});

describe('the entry types of an extension', () => {
  const notes = { by: 'extension', extension: 'notes' } as const;

  it('are not matched by the namespace alone: notes. has no name, and nothing else changes', async () => {
    const fake = fakeSourcePort();
    const { live } = servicesOn(fake.port);
    const params = entriesParams({ node: 'x1', owner: notes });

    live.subscribe({ params, listener: quiet });
    fake.entries[0]?.push({ type: 'notes.', text: 'no name' });
    fake.entries[0]?.push({ type: 'notes..x', text: 'host rule alone' });
    fake.entries[0]?.push({ type: 'notes.a', text: 'named' });
    await turns();

    expect(live.snapshot(params).lines).toEqual(['host rule alone', 'named']);
  });

  it('refuses a request for the types notes. at once', () => {
    const fake = fakeSourcePort();
    const { live } = servicesOn(fake.port);
    const params = entriesParams({ node: 'x1', owner: notes, types: ['notes.'] });

    live.subscribe({ params, listener: quiet });

    expect(fake.entries).toHaveLength(0);
    expect(live.snapshot(params).status).toBe('unavailable');
  });
});
