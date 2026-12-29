import { describe, expect, it } from 'vitest';
import { usageSnapshotSchema } from '@sheavly/protocol/usage/usage-channel.validator';
import { usageSnapshot } from '@sheavly/client/testing/frames.fake';
import { componentsOf, presentedText } from '@sheavly/ui-runtime/testing/presented-view.fake';
import { presentUsageBar } from '../usage-bar.utils.js';

function usageOf(calls: number, context?: { used: number; window: number }) {
  const snapshot = usageSnapshotSchema.parse(
    usageSnapshot({ n: 1, total: calls, nodes: [{ node: 'a1', calls }] }),
  );
  const nodes = context ? snapshot.nodes.map((node) => ({ ...node, context })) : snapshot.nodes;

  return { total: snapshot.total, nodes };
}

describe('the usage as the status bar draws it', () => {
  it('is one line: the context, the tokens and the cost, and no node id', () => {
    const { summary } = presentUsageBar(usageOf(3, { used: 5000, window: 100_000 }));

    expect(summary.surface).toBe('status');
    expect(summary.root.type).toBe('text');
    expect(presentedText(summary)).toBe('Context 5% · 330 tokens · $0.030');
    expect(presentedText(summary)).not.toContain('a1');
  });

  it('leaves the context out when no window is known', () => {
    const { summary } = presentUsageBar(usageOf(1));

    expect(presentedText(summary)).toBe('110 tokens · $0.010');
  });

  it('holds the detail as lines of text and no progress, which names a node', () => {
    const { details } = presentUsageBar(usageOf(3, { used: 5000, window: 100_000 }));

    expect(details.surface).toBe('status');
    expect(details.key).not.toBe('usage');
    expect(componentsOf({ root: details.root, type: 'progress' })).toEqual([]);
    expect(presentedText(details)).toContain('Model calls: 3');
    expect(presentedText(details)).not.toContain('a1');
  });
});
