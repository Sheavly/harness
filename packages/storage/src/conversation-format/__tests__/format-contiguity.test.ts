import { describe, expect, it } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { testSteps } from '../../testing/format-steps.fake.js';
import { FORMAT_STEPS, FORMAT_VERSION } from '../format-steps.helper.js';
import { chainProblems, formatVersionOf } from '../format-chain.utils.js';

const [one, two, three] = testSteps();

/** A step of the test chain changed, so a rule can be shown to refuse it. */
function changed(step: FormatStep | undefined, change: Partial<FormatStep>): FormatStep[] {
  return step ? [{ ...step, ...change }] : [];
}

describe('the shipped chain', () => {
  it('is contiguous, and its version is what its last step leads to', () => {
    expect(chainProblems(FORMAT_STEPS)).toEqual([]);
    expect(FORMAT_VERSION).toBe(formatVersionOf(FORMAT_STEPS));
  });

  it('has five steps, stream to channels, the tree for channels, the item model for agent channels, the index effort and the history notice shapes: the form conversations have is version 5', () => {
    expect(FORMAT_STEPS.map(({ name, from, to }) => ({ name, from, to }))).toEqual([
      { name: 'stream-to-channels', from: 0, to: 1 },
      { name: 'tree-for-channels', from: 1, to: 2 },
      { name: 'item-model-for-agent-channels', from: 2, to: 3 },
      { name: 'index-effort', from: 3, to: 4 },
      { name: 'history-notice-shapes', from: 4, to: 5 },
    ]);
    expect(FORMAT_VERSION).toBe(5);
  });
});

describe('a chain of steps', () => {
  it('is valid when empty, and when each step goes from n to n + 1 in order', () => {
    expect(chainProblems([])).toEqual([]);
    expect(chainProblems(testSteps())).toEqual([]);
    expect(formatVersionOf(testSteps())).toBe(3);
  });

  it('has version 0 when it has no step', () => {
    expect(formatVersionOf([])).toBe(0);
  });

  it('refuses a first step that does not start at 0', () => {
    expect(chainProblems(changed(one, { from: 1, to: 2 }))).toEqual([
      'step 0 starts at 1, not at 0',
    ]);
  });

  it('refuses a gap between steps', () => {
    const steps = [one, three].filter((step) => step !== undefined);

    expect(chainProblems(steps)).toEqual(['step 1 starts at 2, not at 1']);
  });

  it('refuses a repeated start', () => {
    const steps = [one, one].filter((step) => step !== undefined);

    expect(chainProblems(steps)).toEqual([
      'step 1 starts at 0, not at 1',
      'step 1 repeats the name of an earlier step',
    ]);
  });

  it('refuses a step that does not go up by exactly one', () => {
    expect(chainProblems(changed(one, { to: 2 }))).toEqual(['step 0 goes from 0 to 2, not by one']);
    expect(chainProblems(changed(one, { to: 0 }))).toEqual(['step 0 goes from 0 to 0, not by one']);
  });

  it('refuses a name that is not a plain identifier, and one that is used twice', () => {
    expect(chainProblems(changed(two, { name: 'Not Plain', from: 0, to: 1 }))).toEqual([
      'step 0 has a name that is not a plain identifier',
    ]);

    const steps = [...changed(one, {}), ...changed(two, { name: one?.name ?? '' })];

    expect(chainProblems(steps)).toEqual(['step 1 repeats the name of an earlier step']);
  });
});
