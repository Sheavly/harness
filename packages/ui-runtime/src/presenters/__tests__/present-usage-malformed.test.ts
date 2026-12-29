/**
 * What this enforces: usage that is not what it claims to be is a view that says it could not be
 * shown, never an exception. What it does NOT enforce: that it is shown in part.
 */
import { describe, expect, it } from 'vitest';
import { malformed } from '../../testing/malformed-values.fake.js';
import { presentedText, presentedViewProblems } from '../../testing/presented-view.fake.js';
import { storedUsage } from '../../testing/presenter-usage.fake.js';
import { presentUsage } from '../present-usage.utils.js';

describe('presentUsage never throws', () => {
  it.each([
    ['a total that is undefined', { total: undefined }],
    ['a total that is a number', { total: 7 }],
    ['a total whose count is a string', { total: { calls: 'many' } }],
    ['nodes that are undefined', { nodes: undefined }],
    ['a node that is null', { nodes: [null] }],
    ['a node with no id', { nodes: [{ context: { used: 1, window: 2 } }] }],
  ])('answers the unshown view for %s', (_name, fields) => {
    const view = presentUsage(malformed(storedUsage(), fields));

    expect(view).toMatchObject({ key: 'usage', surface: 'status' });
    expect(presentedText(view)).toContain('could not be shown');
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('answers for usage that is not an object', () => {
    for (const usage of [undefined, null, 7]) {
      expect(presentedText(presentUsage(usage as never))).toContain('could not be shown');
    }
  });
});
