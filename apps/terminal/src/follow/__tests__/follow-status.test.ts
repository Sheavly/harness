import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { treeSnapshotSchema } from '@sheavly/protocol/tree/tree.validator';
import { treeSnapshot } from '@sheavly/client/testing/frames.fake';
import { usageFeed } from '../../testing/usage-feed.fake.js';
import { followedAgentOf } from '../follow-target.utils.js';
import { nodeStatusOf, usageStatusOf } from '../follow-status.utils.js';
import { showing } from '../testing/follow-show.fake.js';
import { followWorld, HELPER } from '../testing/follow-world.fake.js';
import { MODEL_NAME, NO_MODEL } from '../follow.constants.js';
import { ModelNames } from '../../render/model-names.service.js';
import { MAX_CARD_MODEL_CHARS } from '../../render/render.constants.js';

const CTRL_C = '\u0003';

/** The names a conversation gives its models: the helper's model is the one in `MODEL_NAME`. */
function namesOf(): ModelNames {
  const names = new ModelNames();

  names.fill([{ id: HELPER.modelId as never, name: MODEL_NAME }]);

  return names;
}

const MAIN = { kind: 'agent', id: 'main', title: 'main', state: 'running', startedAt: 1 };

/** The sub-agent `helper` as the tree holds it, in `state`. */
function helperIn(state: 'running' | 'idle' | 'completed' | 'failed') {
  const ended = state === 'completed' || state === 'failed';
  const node = {
    ...HELPER,
    state,
    ...(ended && { endedAt: 3, lastOutcome: state === 'completed' ? 'completed' : 'failed' }),
  };
  const tree = treeSnapshotSchema.parse(treeSnapshot({ n: 1, nodes: [MAIN, node] }));

  return followedAgentOf({ tree, node: nodeIdSchema.parse('helper') });
}

describe('the status line of a followed sub-agent', () => {
  it.each([
    ['running', 'working'],
    ['idle', 'ready'],
    ['completed', 'ended'],
    ['failed', 'ended'],
  ] as const)('says a %s agent is %s, read-only, on its model and effort', (state, shown) => {
    expect(nodeStatusOf({ node: helperIn(state), names: namesOf() })).toEqual({
      state: shown,
      model: MODEL_NAME,
      modelEffort: 'medium',
      mode: 'read-only',
      tasks: 0,
    });
  });

  it('shows a hostile model name as one bounded line: no line break, no escape, cut short', () => {
    const names = new ModelNames();

    names.fill([
      { id: HELPER.modelId as never, name: `bad\nname\u001b[31m\u202e${'x'.repeat(200)}` },
    ]);

    const { model } = nodeStatusOf({ node: helperIn('running'), names });

    for (const hostile of ['\n', '\u001b', '\u202e']) expect(model).not.toContain(hostile);

    // The cap, and the short marker `modelLine` adds where it cut.
    expect(model.length).toBeLessThanOrEqual(MAX_CARD_MODEL_CHARS + 20);
  });

  it('never shows an id for a model the conversation does not list', () => {
    const status = nodeStatusOf({ node: helperIn('running'), names: new ModelNames() });

    expect(status.model).toBe(NO_MODEL);
  });

  it('shows the node’s usage and context, and none before it has a record', () => {
    expect(usageStatusOf(undefined)).toEqual({ context: undefined });
    expect(
      usageStatusOf({ ...usageRecord(2), context: { used: 100, window: 1000 } }),
    ).toMatchObject({ usage: { calls: 2 }, context: { used: 100, window: 1000 } });
  });

  it('draws the model, state and usage of the agent it follows, and the usage as it changes', async () => {
    const world = followWorld({
      usage: usageFeed({
        total: 3,
        nodes: [{ node: 'helper', calls: 2, context: { used: 120, cached: 60, window: 300_000 } }],
      }),
    });
    const shown = showing({ world, node: 'helper', columns: 240 });

    await shown.started();
    world.usage.entry({ record: { node: 'helper', calls: 4 }, total: 5 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await shown.type(CTRL_C);
    await shown.done;

    const status =
      shown
        .text()
        .split('\n')
        .findLast((row) => row.includes('read-only')) ?? '';

    expect(status).toContain('working');
    expect(status).toContain(MODEL_NAME);
    expect(status).not.toContain('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a31');
    expect(status).toContain('medium');
    expect(status).toContain('mode: read-only');
    // The node's four calls (~$0.04), not the conversation's total of five.
    expect(status).toContain('~$0.0400');
    expect(status).not.toContain('~$0.0500');
  });

  it('says the agent ended once the tree says so, and stays', async () => {
    const world = followWorld();
    const shown = showing({ world, node: 'helper', columns: 240 });

    await shown.started();
    world.tree.closed({ ...HELPER, state: 'completed', endedAt: 3, lastOutcome: 'completed' });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(shown.settled()).toBe(false);

    await shown.type(CTRL_C);
    await shown.done;

    expect(shown.text()).toContain('ended');
  });
});

/** A node's usage record as the backend counts it, for `calls` calls. */
function usageRecord(calls: number) {
  return {
    node: nodeIdSchema.parse('helper'),
    calls,
    inputTokens: calls * 100,
    outputTokens: calls * 10,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: 0,
    missingUsageCalls: 0,
    unpricedCalls: 0,
    incomplete: false,
  };
}
