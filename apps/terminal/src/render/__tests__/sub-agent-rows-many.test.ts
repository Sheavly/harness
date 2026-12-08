import { describe, expect, it } from 'vitest';
import { feedItems } from '../../chat/testing/feed-items.fake.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { createChatLook } from '../chat-look.utils.js';
import { MAX_TRACKED_ITEMS } from '../render.constants.js';

const feed = feedItems();
const start = (params: { node: string; title: string; call?: string; depth?: number }) =>
  feed.card('started', {
    node: params.node,
    title: params.title,
    ...(params.call !== undefined && { spawnedBy: params.call }),
    ...(params.depth !== undefined && { depth: params.depth }),
  });
const end = (node: string, title: string) =>
  feed.card('ended', { node, title, state: 'completed', outcome: 'completed' });
const launch = (params: { n: number; call: string; task: string }) =>
  itemFeed.toolDone({
    n: params.n,
    callId: params.call,
    name: 'start_agent',
    description: 'Start a helper',
    launched: true,
    taskId: params.task,
  });
const finish = (params: { task: string; call: string; title: string; output: string }) =>
  feed.event({
    seq: 9,
    type: 'task_completed',
    task: {
      id: params.task,
      callId: params.call,
      command: `sub-agent: ${params.title}`,
      description: params.title,
      kind: 'agent',
      status: 'completed',
      exitCode: 0,
      startedAt: 1000,
      endedAt: 12_500,
      output: params.output,
    },
  } as never);

/** Two sub-agents of one turn, each launched by its own call: their cards, then their launches. */
const startedAndLaunched = (a: string, b: string) => [
  start({ node: 'w1', title: a, call: 'c3' }),
  start({ node: 'w2', title: b, call: 'c4' }),
  launch({ n: 3, call: 'c3', task: 't1' }),
  launch({ n: 4, call: 'c4', task: 't2' }),
];
/** One sub-agent's card and the launch of its task, as the tests of a task that never ends open. */
const alphaLaunched = () => [
  start({ node: 'w1', title: 'Alpha', call: 'c3' }),
  launch({ n: 3, call: 'c3', task: 't1' }),
];
/** Two start cards that name the same call. */
const sameCall = (a: string, b: string) => [
  start({ node: 'w1', title: a, call: 'c3' }),
  start({ node: 'w2', title: b, call: 'c3' }),
];

describe('two sub-agents launched in one turn', () => {
  it.each([
    ['different titles', 'Alpha', 'Beta'],
    ['the same title', 'Helper', 'Helper'],
  ])(
    'pair each task’s end with its own card when the tasks end in the other order (%s)',
    (_, a, b) => {
      const { hear, out } = itemRenderer(createChatLook());

      hear(
        ...startedAndLaunched(a, b),
        end('w1', a),
        end('w2', b),
        finish({ task: 't2', call: 'c4', title: b, output: 'second' }),
        finish({ task: 't1', call: 'c3', title: a, output: 'first' }),
      );

      expect(out()).toBe(
        [
          `◆ ${a} · running as t1`,
          `◆ ${b} · running as t2`,
          `◆ ${b} · completed t2 · 11.5s`,
          '  ⎿ second',
          `◆ ${a} · completed t1 · 11.5s`,
          '  ⎿ first',
          '',
        ].join('\n'),
      );
    },
  );

  it('pairs a task that ends before its card says so with the right card too', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(
      ...startedAndLaunched('Alpha', 'Beta'),
      finish({ task: 't2', call: 'c4', title: 'Beta', output: 'second' }),
      end('w2', 'Beta'),
    );

    expect(out()).toBe(
      '◆ Alpha · running as t1\n◆ Beta · running as t2\n◆ Beta · completed t2 · 11.5s\n  ⎿ second\n',
    );
  });
});

describe('two start cards that name the same call', () => {
  it.each([
    ['different titles', 'Alpha', 'Beta'],
    ['the same title', 'Helper', 'Helper'],
  ])('are both drawn, once, in the order they came (%s)', (_, a, b) => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(...sameCall(a, b), launch({ n: 3, call: 'c3', task: 't1' }));
    expect(out()).toContain(`◆ ${a} · running as t1\n`);

    hear(feed.done());
    expect(out()).toBe(`◆ ${a} · running as t1\n◆ ${b} started\n`);
  });

  it('draws both, in order, when the run ends before the step that launched them', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(...sameCall('Alpha', 'Beta'));
    expect(out()).toBe('');
    hear(feed.done());
    expect(out()).toBe('◆ Alpha started\n◆ Beta started\n');
  });

  it('keeps the event order of cards held for different calls', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(
      start({ node: 'w1', title: 'Alpha', call: 'c3' }),
      start({ node: 'w2', title: 'Beta', call: 'c4' }),
      start({ node: 'w3', title: 'Gamma', call: 'c3' }),
      feed.done(),
    );

    expect(out()).toBe('◆ Alpha started\n◆ Beta started\n◆ Gamma started\n');
  });
});

describe('a start card of a deeper sub-agent, or one with no launching call', () => {
  it('is drawn at once, in event order: its launching call is not the main agent’s', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(
      start({ node: 'deep', title: 'Deep', call: 'zz', depth: 3 }),
      itemFeed.messageDone({ n: 1, text: 'hi' }),
    );

    expect(out().indexOf('Deep started')).toBeGreaterThanOrEqual(0);
    expect(out().indexOf('Deep started')).toBeLessThan(out().indexOf('hi'));
  });

  it('is drawn at once when it names no call', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(start({ node: 'w1', title: 'Alone' }));

    expect(out()).toBe('◆ Alone started\n');
  });

  it('does not take a launch that the main agent’s call made: that call has its own card', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(
      start({ node: 'deep', title: 'Deep', call: 'c3', depth: 3 }),
      start({ node: 'w1', title: 'Alpha', call: 'c3' }),
      launch({ n: 3, call: 'c3', task: 't1' }),
    );

    expect(out()).toBe('  ◆ Deep started\n◆ Alpha · running as t1\n');
  });
});

describe('what is held, and for how long', () => {
  it('draws a start card at once past the cap of held cards: none is dropped', () => {
    const { hear, out } = itemRenderer(createChatLook());

    for (let n = 0; n < MAX_TRACKED_ITEMS; n++) {
      hear(start({ node: `n${String(n)}`, title: `T${String(n)}`, call: `c${String(n)}` }));
    }

    expect(out()).toBe('');
    hear(start({ node: 'over', title: 'Over', call: 'cover' }));
    expect(out()).toBe('◆ Over started\n');

    hear(feed.done());
    expect(out().match(/started\n/g)).toHaveLength(MAX_TRACKED_ITEMS + 1);
    expect(out().startsWith('◆ Over started\n◆ T0 started\n◆ T1 started\n')).toBe(true);
  });

  it('keeps only the running row of a launch whose task never finishes, and nothing is hidden', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(...alphaLaunched(), feed.done());

    expect(out()).toBe('◆ Alpha · running as t1\n');
  });

  it('draws a start card held when the run ends, and a card whose task never finished', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(...alphaLaunched(), end('w1', 'Alpha'), start({ node: 'w2', title: 'Beta', call: 'c4' }));
    expect(out()).toBe('◆ Alpha · running as t1\n');

    hear(feed.done());
    expect(out()).toBe('◆ Alpha · running as t1\n◆ Beta started\n◆ Alpha completed\n');
  });
});
