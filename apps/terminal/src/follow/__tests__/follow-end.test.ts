import { createClient } from '@sheavly/client/client/client.helper';
import {
  subscribeFrameSchema,
  subscribeRequestSchema,
} from '@sheavly/protocol/subscription/subscription.validator';
import { afterEach, describe, expect, it } from 'vitest';
import { routeChannels } from '../../testing/channels-feed.fake.js';
import { until } from '../../testing/tree-feed.fake.js';
import { createChatLook } from '../../render/chat-look.utils.js';
import { Renderer } from '../../render/render.service.js';
import { defaultPalette } from '../../theme/palette.utils.js';
import { followSubAgent } from '../follow-feed.helper.js';
import { FollowSession } from '../follow-session.service.js';
import { showing } from '../testing/follow-show.fake.js';
import { followWorld, targetOf } from '../testing/follow-world.fake.js';

const CTRL_C = '\u0003';

afterEach(() => {
  process.exitCode = undefined;
});

/** A follower that saw the agent end, and then the conversation close. */
async function endedThen(lose: (world: ReturnType<typeof followWorld>) => void) {
  const world = followWorld();
  const shown = showing({ world, node: 'helper' });

  await shown.started();
  world.helper.closed();
  await until(() => shown.text().includes('sub-agent ended'));
  lose(world);
  await new Promise((resolve) => setTimeout(resolve, 50));

  return { shown };
}

describe('a clean end wins over a feed lost after it', () => {
  it.each([
    ['the tree', (world: ReturnType<typeof followWorld>) => world.tree.failed()],
    ['the usage', (world: ReturnType<typeof followWorld>) => world.usage.failed()],
  ])('says nothing more and exits 0 when %s is lost after the agent ended', async (_what, lose) => {
    const { shown } = await endedThen(lose);

    expect(shown.text()).not.toContain('lost');

    await shown.type(CTRL_C);
    await shown.done;

    expect(process.exitCode).toBeUndefined();
  });

  it('exits 0 when the conversation closes after the end, whatever the order of the feeds', async () => {
    const { shown } = await endedThen((world) => {
      world.usage.failed();
      world.tree.failed();
    });

    await shown.type(CTRL_C);
    await shown.done;

    expect(process.exitCode).toBeUndefined();
    expect(shown.text()).not.toContain('lost');
  });
});

describe('a feed lost before the agent ended exits 1', () => {
  it('after the tree was lost before the end', async () => {
    const world = followWorld();
    const shown = showing({ world, node: 'helper' });

    await shown.started();
    world.tree.failed();
    await until(() => shown.text().includes('lost the tree'));
    await shown.type(CTRL_C);
    await shown.done;

    expect(process.exitCode).toBe(1);
  });

  it('after the channel closed without a state, which is not the agent’s end', async () => {
    const base = followWorld();
    const world = followWorld({
      handlers: {
        async *streamChannels(call) {
          const [subscription] = subscribeRequestSchema.parse(call.body).subscriptions;

          if (subscription?.channel !== 'helper') {
            const routed = routeChannels({
              call,
              tree: base.tree,
              nodes: base.channels,
              usage: base.usage,
            });

            if ('refuse' in routed) return;

            yield* routed;

            return;
          }

          yield subscribeFrameSchema.parse({
            channel: 'helper',
            cursor: 's0',
            at: 1,
            type: 'closed',
          });
        },
      },
    });
    const shown = showing({ world, node: 'helper' });

    await shown.started();
    await until(() => shown.text().includes('lost the live feed'));
    await shown.type(CTRL_C);
    await shown.done;

    expect(shown.text()).not.toContain('sub-agent ended');
    expect(process.exitCode).toBe(1);
  });
});

describe('nothing is drawn after the leave', () => {
  it('draws none of the frames still queued when the signal aborts', async () => {
    const world = followWorld();
    const writes: string[] = [];
    const write = (text: string) => void writes.push(text);
    const controller = new AbortController();
    const session = new FollowSession({
      renderer: new Renderer(write, createChatLook({ palette: defaultPalette })),
      write,
      hooks: {
        onEcho: write,
        onTurnEnd: () => undefined,
        onWakeEnd: () => undefined,
        onAgentEnd: () => undefined,
        onStatus: () => undefined,
        onNotice: write,
      },
    });
    const { ended } = await followSubAgent({
      client: createClient(world.backend),
      target: targetOf('helper'),
      signal: controller.signal,
      handlers: {
        session,
        onNode: () => undefined,
        onUsage: () => undefined,
        onReady: () => undefined,
        onTrouble: () => undefined,
      },
    });
    const before = writes.length;

    // Told and aborted in one turn: the frames are buffered, none read yet.
    for (let seq = 1; seq <= 5; seq += 1) {
      world.helper.event({ event: { seq, type: 'text_delta', text: `line ${String(seq)}\n` } });
    }

    world.helper.closed();
    controller.abort();
    await ended;

    expect(writes).toHaveLength(before);
    expect(writes.join('')).not.toContain('line');
    expect(session.lost).toBe(false);
    expect(session.hasEnded).toBe(false);
  });
});
