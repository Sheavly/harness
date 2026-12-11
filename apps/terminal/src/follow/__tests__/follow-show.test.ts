import { describe, expect, it } from 'vitest';
import { agentNode } from '@sheavly/client/testing/frames.fake';
import { until } from '../../testing/tree-feed.fake.js';
import { followWorld, HELPER } from '../testing/follow-world.fake.js';
import { showing } from '../testing/follow-show.fake.js';

const CTRL_C = '\u0003';
const CTRL_D = '\u0004';
const TASK = '00000000-0000-4000-8000-000000000001';
const SESSION = { id: 'helper', rootId: 'helper', depth: 1 };

type World = ReturnType<typeof followWorld>;

/** The helper's whole run in its channel: its task first, then what it did and its end. */
function publishRun(world: World) {
  const { helper } = world;

  helper.runStarted({ cause: 'prompt', messageId: TASK, text: 'Check the build' });
  helper.event({ event: { seq: 1, type: 'text_delta', text: 'The build is red.\n' } });
  helper.event({
    event: {
      seq: 2,
      type: 'tool_call_started',
      call: { id: 'c2', name: 'run_command', input: {} },
      description: 'Run the build',
    },
  });
  helper.event({ event: { seq: 3, type: 'done', reason: 'completed', session: SESSION } });
}

describe('following one sub-agent', () => {
  it('replays the whole run from the start with the task first, draws its end and stays until Ctrl+C', async () => {
    const world = followWorld();

    publishRun(world);
    world.helper.closed();

    const shown = showing({ world, node: 'helper' });

    await shown.started();
    await until(() => world.routes().length >= 3);
    await new Promise((resolve) => setTimeout(resolve, 50));

    // The agent ended, and the screen has not gone.
    expect(shown.settled()).toBe(false);

    await shown.type(CTRL_C);
    await shown.done;

    const text = shown.text();

    expect(text.indexOf('Check the build')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('Check the build')).toBeLessThan(text.indexOf('The build is red.'));
    expect(text).toContain('Run the build');
    expect(text).toContain('sub-agent ended: completed');
    expect(shown.failure()).toBeUndefined();
    // The channel is replayed from its start.
    expect(world.subscriptions().at(-1)?.subscriptions).toEqual([
      { channel: 'helper', from: 'start' },
    ]);
  });

  it('draws what the agent does as it does it, and leaves on Ctrl+D', async () => {
    const world = followWorld();
    const shown = showing({ world, node: 'helper' });

    await shown.started();
    world.helper.runStarted({ cause: 'prompt', messageId: TASK, text: 'Look around' });
    world.helper.event({ event: { seq: 1, type: 'text_delta', text: 'Looking now.\n' } });
    await until(() => shown.text().length > 0 || shown.settled());
    await shown.type(CTRL_D);
    await shown.done;

    expect(shown.text()).toContain('Look around');
    expect(shown.text()).toContain('Looking now.');
  });

  it('shows a nested sub-agent where the followed run calls its tool, and no sibling or unrelated one', async () => {
    const nested = agentNode({ id: 'nested', state: 'running' });
    const world = followWorld({
      nodes: [
        HELPER,
        { ...nested, title: 'Nested', parent: 'helper', spawnedBy: 'c2' },
        { ...nested, id: 'sibling', title: 'Sibling', parent: 'main', spawnedBy: 'c9' },
        { ...nested, id: 'cousin', title: 'Cousin', parent: 'sibling', spawnedBy: 'c8' },
      ],
    });

    publishRun(world);
    world.helper.closed();

    const shown = showing({ world, node: 'helper' });

    await shown.started();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await shown.type(CTRL_C);
    await shown.done;

    const text = shown.text();

    expect(text).toContain('Nested started');
    // After what the run said before it called the tool, and in the run, before its end.
    expect(text.indexOf('Nested started')).toBeGreaterThan(text.indexOf('The build is red.'));
    expect(text.indexOf('Nested started')).toBeLessThan(text.indexOf('sub-agent ended'));
    expect(text).not.toContain('Sibling');
    expect(text).not.toContain('Cousin');
  });

  it('shows the cards of nested sub-agents that start while it follows, and not the followed agent’s own', async () => {
    const world = followWorld();
    const shown = showing({ world, node: 'helper' });

    await shown.started();
    world.tree.opened({
      ...agentNode({ id: 'late', state: 'running' }),
      title: 'Late',
      parent: 'helper',
    });
    world.tree.opened({
      ...agentNode({ id: 'other', state: 'running' }),
      title: 'Other',
      parent: 'main',
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await shown.type(CTRL_C);
    await shown.done;

    expect(shown.text()).toContain('Late started');
    expect(shown.text()).not.toContain('Other');
    expect(shown.text()).not.toContain('Helper started');
  });

  it('makes only reads of the tree, the views, the usage and the agent’s channel, and never asks for approvals', async () => {
    const world = followWorld();
    const shown = showing({ world, node: 'helper' });

    await shown.started();
    await shown.type('hello\r');
    await shown.type(CTRL_C);
    await shown.done;

    // The conversation's model names, then the four reads of the tree, views, usage and channel.
    expect(world.routes()).toEqual([
      'getConversation',
      ...Array.from({ length: 4 }, () => 'streamChannels'),
    ]);
    expect(world.subscriptions().map(({ subscriptions }) => subscriptions)).toEqual([
      [{ channel: 'tree', from: 'snapshot' }],
      [{ channel: 'views', from: 'snapshot' }],
      [{ channel: 'usage', from: 'snapshot' }],
      [{ channel: 'helper', from: 'start' }],
    ]);

    for (const request of world.subscriptions()) expect(request.approvals).toBeUndefined();
  });
});
