import { describe, expect, it } from 'vitest';
import {
  componentsOf,
  presentedText,
  presentedViewProblems,
} from '../../testing/presented-view.fake.js';
import { gappedUsage, nodeUsage, storedUsage } from '../../testing/presenter-usage.fake.js';
import { presentUsage } from '../present-usage.utils.js';

describe('presentUsage', () => {
  it('is a status view owned by the harness, valid on the wire', () => {
    const view = presentUsage(storedUsage());

    expect(view).toMatchObject({ owner: { by: 'harness' }, key: 'usage', surface: 'status' });
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('is kv for the total and progress for a node’s context window, core components only', () => {
    const { root } = presentUsage(storedUsage());
    const [kv] = componentsOf({ root, type: 'kv' });
    const [progress] = componentsOf({ root, type: 'progress' });

    expect(kv?.items.map(({ label }) => label)).toEqual([
      'Model calls',
      'Input tokens',
      'Output tokens',
      'Cache read',
      'Cache written',
      'Estimated cost',
    ]);
    expect(progress).toMatchObject({ value: { done: 64_000, total: 200_000 }, state: 'running' });
    expect(presentedText(presentUsage(storedUsage()))).toContain('$0.421');
  });

  it('draws the percent of the context window once: the label names what is measured and holds none', () => {
    const view = presentUsage(storedUsage());
    const [progress] = componentsOf({ root: view.root, type: 'progress' });
    const text = presentedText(view);

    expect(progress?.label).toBe('Context window (main)');
    expect(text.match(/32%/g)).toHaveLength(1);
    expect(text).toContain('32% Context window (main)');
  });

  it('says what the figures leave out', () => {
    const text = presentedText(presentUsage(gappedUsage()));

    expect(text).toContain('2 calls reported no usage');
    expect(text).toContain('1 calls have no price');
    expect(text).toContain('Some calls are missing');
  });

  it('draws no progress for a node whose window or use is not known', () => {
    const view = presentUsage({
      total: storedUsage().total,
      nodes: [nodeUsage({ context: { used: 10 } }), nodeUsage({ node: 'b' })],
    });

    expect(componentsOf({ root: view.root, type: 'progress' })).toEqual([]);
  });

  it('keeps a context that outgrew its window within it', () => {
    const view = presentUsage({
      total: storedUsage().total,
      nodes: [nodeUsage({ context: { used: 300_000, window: 200_000 } })],
    });

    expect(componentsOf({ root: view.root, type: 'progress' })[0]).toMatchObject({
      value: { done: 200_000, total: 200_000 },
    });
  });

  it('draws the first windows and counts the rest', () => {
    const nodes = Array.from({ length: 12 }, (_, index) =>
      nodeUsage({ node: `n${String(index)}`, context: { used: 10, window: 100 } }),
    );
    const view = presentUsage({ total: storedUsage().total, nodes });

    expect(componentsOf({ root: view.root, type: 'progress' })).toHaveLength(8);
    expect(presentedText(view)).toContain('4 more context windows are not shown');
    expect(presentedViewProblems(view)).toEqual([]);
  });
});
