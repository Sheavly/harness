import { describe, expect, it } from 'vitest';
import { feedItems } from '../../chat/testing/feed-items.fake.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { createChatLook } from '../chat-look.utils.js';
import { logLook } from '../log-look.utils.js';

const feed = feedItems();
const AGENT = { node: 'worker', title: 'Sleep 10 seconds' } as const;
const started = feed.card('started', { ...AGENT, spawnedBy: 'c3' });
const completed = feed.card('ended', { ...AGENT, state: 'completed', outcome: 'completed' });
const launch = itemFeed.toolDone({
  n: 3,
  callId: 'c3',
  name: 'start_agent',
  description: 'Sub-agent that sleeps',
  launched: true,
  taskId: 't1',
});
const finished = (extra: object = {}) =>
  feed.event({
    seq: 9,
    type: 'task_completed',
    task: {
      id: 't1',
      callId: 'c3',
      command: 'sub-agent: Sleep 10 seconds',
      description: 'Sleep 10 seconds',
      kind: 'agent',
      status: 'completed',
      exitCode: 0,
      startedAt: 1000,
      endedAt: 12_500,
      output: 'done',
      ...extra,
    },
  } as never);
const RUNNING = '◆ Sleep 10 seconds · running as t1\n';
const COMPLETED = '◆ Sleep 10 seconds · completed t1 · 11.5s\n  ⎿ done\n';

describe('a sub-agent started in the background in the chat look', () => {
  it('is two rows: its start with its task’s id, and its end with the task’s last line', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(started, launch, completed, finished());

    expect(out()).toBe(`${RUNNING}${COMPLETED}`);
  });

  it('is the same two rows when its task finishes before its card says it ended', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(started, launch, finished(), completed);

    expect(out()).toBe(`${RUNNING}${COMPLETED}`);
  });

  it('draws the row of a start the step launched in the event form as well', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(started, feed.taskRunning('c3', 'Start a helper'), completed, finished());

    expect(out()).toBe(`${RUNNING}${COMPLETED}`);
  });

  it('draws a start card at once when the step that launched it was drawn before it came', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(launch, started);

    expect(out()).toBe(
      '⏺ Sub-agent that sleeps\n  ⎿ ↻ running in background as t1\n◆ Sleep 10 seconds started\n',
    );
  });

  it('draws the start card as it is when the run ends before the step that launched it', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(started, feed.done());

    expect(out()).toContain('◆ Sleep 10 seconds started\n');
  });

  it('draws a completed card whose task never finished when the run ends', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(started, launch, completed);
    expect(out()).toBe(RUNNING);

    hear(feed.done());
    expect(out()).toContain('◆ Sleep 10 seconds completed\n');
  });

  it('draws the start card after a step that launched no task', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(started, itemFeed.toolDone({ n: 3, callId: 'c3', description: 'Start a helper' }));

    expect(out()).toMatch(/^⏺ Start a helper[^\n]*\n[\s\S]*◆ Sleep 10 seconds started\n$/);
  });

  it('keeps a step that launched something no card waits for, and its running row', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(launch);

    expect(out()).toBe('⏺ Sub-agent that sleeps\n  ⎿ ↻ running in background as t1\n');
  });

  it('keeps the rows of a sub-agent that failed: its card, then its task’s failure', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(
      started,
      launch,
      feed.card('ended', { ...AGENT, state: 'failed', outcome: 'failed' }),
      finished({ status: 'failed', exitCode: 1, output: '', error: 'overloaded' }),
    );

    expect(out()).toBe(
      `${RUNNING}◆ Sleep 10 seconds failed\n✗ t1 failed · exit 1 · 11.5s · $ sub-agent: Sleep 10 seconds\n  ⎿ overloaded\n`,
    );
  });

  it('keeps a completed card and shows a task that exited non-zero', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(started, launch, completed, finished({ exitCode: 2 }));

    expect(out()).toBe(
      `${RUNNING}◆ Sleep 10 seconds completed\n✓ t1 completed · exit 2 · 11.5s · $ sub-agent: Sleep 10 seconds\n  ⎿ done\n`,
    );
  });

  it('keeps an interrupted sub-agent’s card in its own words', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(
      started,
      launch,
      feed.card('ended', { ...AGENT, state: 'completed', outcome: 'interrupted' }),
      finished({ status: 'cancelled', exitCode: undefined, output: '' }),
    );

    expect(out()).toContain('◆ Sleep 10 seconds interrupted\n');
    expect(out()).toContain('✗ t1 cancelled · 11.5s');
  });
});

describe('the plain log', () => {
  it('keeps all four rows of the same sub-agent, as it always did', () => {
    const { hear, out } = itemRenderer(logLook);

    hear(started, launch, completed, finished());

    expect(out()).toContain('◆ sub-agent "Sleep 10 seconds" [worker] started');
    expect(out()).toContain('⏺ Sub-agent that sleeps');
    expect(out()).toContain('↻ running in background as t1');
    expect(out()).toContain('◆ sub-agent "Sleep 10 seconds" [worker] completed');
    expect(out()).toContain('✓ t1 completed · exit 0 · 11.5s · $ sub-agent: Sleep 10 seconds');
    expect(out()).not.toContain('running as');
  });
});
