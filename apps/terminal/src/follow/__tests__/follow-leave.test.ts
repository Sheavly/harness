import { afterEach, describe, expect, it } from 'vitest';
import { liveFeed } from '../../testing/live-feed.fake.js';
import { until } from '../../testing/tree-feed.fake.js';
import { showing } from '../testing/follow-show.fake.js';
import { followWorld } from '../testing/follow-world.fake.js';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';

const CTRL_C = '\u0003';
const SIGNALS = [
  ['SIGHUP', 129],
  ['SIGTERM', 143],
  ['SIGINT', 130],
] as const;

afterEach(() => {
  process.exitCode = undefined;
});

/** A world over a backend that records the signal of every request, to see what was left open. */
function recordedWorld(params: { silentTree: boolean }) {
  const world = followWorld(
    params.silentTree
      ? { handlers: { streamChannels: () => liveFeed<SubscribeFrame>().follow() } }
      : {},
  );
  const requests: (AbortSignal | null | undefined)[] = [];
  const backend = {
    ...world.backend,
    fetch: (input: string | URL | Request, init?: RequestInit) => {
      requests.push(init?.signal);

      return (world.backend.fetch ?? fetch)(input, init);
    },
  };

  return { world: { ...world, backend }, requests };
}

const listeners = () => SIGNALS.map(([signal]) => process.listenerCount(signal));

describe('a signal while the backend has not answered', () => {
  it.each(SIGNALS)(
    '%s ends the follower promptly with its exit code, leaving nothing subscribed and the terminal untouched',
    async (signal, code) => {
      const before = listeners();
      const { world, requests } = recordedWorld({ silentTree: true });
      const shown = showing({ world, node: 'helper' });

      // The model names answer at once; the tree is the request that never does.
      await until(() => requests.length >= 2);
      process.emit(signal);
      await shown.done;

      expect(process.exitCode).toBe(code);
      expect(requests.every((request) => request?.aborted === true)).toBe(true);
      expect(shown.drawn()).toBe('');
      expect(shown.terminal.stopped).toBe(false);
      expect(listeners()).toEqual(before);
      // The model names, then only the tree: the follower never got as far as the agent.
      expect(world.routes()).toEqual(['getConversation', 'streamChannels']);
    },
  );
});

describe('a signal after the screen started', () => {
  it.each(SIGNALS)(
    '%s leaves cleanly with its exit code and restores the terminal',
    async (signal, code) => {
      const before = listeners();
      const { world, requests } = recordedWorld({ silentTree: false });
      const shown = showing({ world, node: 'helper' });

      await shown.started();
      process.emit(signal);
      await shown.done;

      expect(process.exitCode).toBe(code);
      expect(shown.terminal.stopped).toBe(true);
      expect(requests.every((request) => request?.aborted === true)).toBe(true);
      expect(listeners()).toEqual(before);
      expect(shown.failure()).toBeUndefined();
    },
  );
});

describe('the same signal twice after the screen started', () => {
  it.each([
    [['SIGTERM', 'SIGTERM'], 143],
    [['SIGINT', 'SIGTERM'], 130],
    [['SIGHUP', 'SIGHUP'], 129],
  ] as const)(
    '%j stops the terminal once, keeps the first code (%i) and keeps listening until the run ends',
    async (emitted, code) => {
      const before = listeners();
      const { world } = recordedWorld({ silentTree: false });
      const shown = showing({ world, node: 'helper' });

      await shown.started();

      const [first, second] = emitted;
      const running = listeners();

      expect(running.every((count, at) => count > (before[at] ?? 0))).toBe(true);

      process.emit(first);
      // Leaving has begun, the run has not ended: a `once` handler would be gone by now.
      expect(listeners()).toEqual(running);
      expect(() => process.emit(second)).not.toThrow();
      expect(listeners()).toEqual(running);

      await shown.done;

      expect(process.exitCode).toBe(code);
      expect(shown.terminal.stops).toBe(1);
      expect(shown.failure()).toBeUndefined();
      expect(listeners()).toEqual(before);
    },
  );
});

describe('the exit code', () => {
  it('is untouched (0) when the user leaves while the agent runs', async () => {
    const { world } = recordedWorld({ silentTree: false });
    const shown = showing({ world, node: 'helper' });

    await shown.started();
    await shown.type(CTRL_C);
    await shown.done;

    expect(process.exitCode).toBeUndefined();
  });

  it('is untouched (0) when the user leaves after the agent ended', async () => {
    const { world } = recordedWorld({ silentTree: false });

    world.helper.closed();

    const shown = showing({ world, node: 'helper' });

    await shown.started();
    await until(() => shown.text().includes('sub-agent ended'));
    await shown.type(CTRL_C);
    await shown.done;

    expect(process.exitCode).toBeUndefined();
  });

  it.each([
    ['is 1 when the user leaves with Ctrl+C', undefined, 1],
    ['keeps the signal’s code when a signal ends it', 'SIGTERM', 143],
  ] as const)('after the agent’s channel was lost it %s', async (_what, signal, code) => {
    const { world } = recordedWorld({ silentTree: false });
    const shown = showing({ world, node: 'helper' });

    await shown.started();
    world.helper.failed();
    await until(() => shown.text().includes('lost the live feed'));

    if (signal) process.emit(signal);
    else await shown.type(CTRL_C);

    await shown.done;

    expect(process.exitCode).toBe(code);
  });
});
