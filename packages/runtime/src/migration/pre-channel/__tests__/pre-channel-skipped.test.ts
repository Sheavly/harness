import { describe, expect, it } from 'vitest';
import { SkippedEntryTally } from '../pre-channel-skipped.service.js';

const noted = (labels: readonly string[]) => {
  const tally = new SkippedEntryTally();

  for (const label of labels) tally.note(label);

  return tally;
};

describe('the tally of skipped entries by label', () => {
  it('counts each label and the total, for a stream with several retired types', () => {
    const tally = noted([
      'output_continuation',
      'usage_v1',
      'harness_notice',
      'output_continuation',
      'usage_v1',
      'output_continuation',
    ]);

    expect(tally.total).toBe(6);
    expect(tally.counts()).toEqual({ output_continuation: 3, usage_v1: 2, harness_notice: 1 });
  });

  it('keeps at most 20 labels, (other) included, and counts the rest as (other)', () => {
    const labels = Array.from({ length: 30 }, (_, index) => `retired_${String(index)}`);
    const tally = noted([...labels, 'retired_0', 'retired_29']);
    const counts = tally.counts();

    expect(Object.keys(counts)).toHaveLength(20);
    expect(counts).toHaveProperty('retired_0', 2);
    expect(counts).toHaveProperty('retired_18', 1);
    expect(counts).not.toHaveProperty('retired_19');
    // 11 labels past the 19 kept, plus the second `retired_29`.
    expect(counts).toHaveProperty('(other)', 12);
    expect(tally.total).toBe(32);
  });

  it('counts the (other) the reader sends with the rest, never as a label of its own that takes a place', () => {
    const tally = noted(['(other)', 'a', '(other)']);

    expect(tally.counts()).toEqual({ a: 1, '(other)': 2 });
  });

  it('keeps a label that is an object property name as a plain count', () => {
    const tally = noted(['__proto__', 'constructor']);

    expect(Object.keys(tally.counts())).toEqual(['__proto__', 'constructor']);
  });
});
