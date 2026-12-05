import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_PATCH_OPS } from '@sheavly/protocol/views/views.constants';
import type { ViewPatchOp } from '@sheavly/protocol/views/views.types';
import { viewPatchOpSchema } from '@sheavly/protocol/views/views.validator';
import { manualSchedule } from '../../testing/manual-schedule.fake.js';
import { isBetterAsPut, mergedChange } from '../views-pending.utils.js';
import { systemSchedule } from '../views-schedule.helper.js';

const remove = (id: string): ViewPatchOp => viewPatchOpSchema.parse({ op: 'remove', id });
const patch = (...ids: string[]) => ({ kind: 'patch', ops: ids.map(remove) }) as const;

describe('merging what a view is owed', () => {
  it('is the change itself when nothing was owed', () => {
    expect(mergedChange({ pending: undefined, change: patch('a') })).toEqual(patch('a'));
    expect(mergedChange({ pending: undefined, change: { kind: 'put' } })).toEqual({ kind: 'put' });
  });

  it('keeps the operations of patches in the order they were made', () => {
    expect(mergedChange({ pending: patch('a', 'b'), change: patch('c') })).toEqual(
      patch('a', 'b', 'c'),
    );
  });

  it('is a put when a put is on either side: the whole state stands in for the rest', () => {
    expect(mergedChange({ pending: patch('a'), change: { kind: 'put' } })).toEqual({ kind: 'put' });
    expect(mergedChange({ pending: { kind: 'put' }, change: patch('a') })).toEqual({ kind: 'put' });
  });
});

describe('when merged operations are better written as the view whole', () => {
  const root = { type: 'text', content: 'x'.repeat(500) } as const;
  const ids = (count: number) => Array.from({ length: count }, () => remove('a'));

  it('is when they are no smaller than the view', () => {
    expect(isBetterAsPut({ ops: ids(2), root })).toBe(false);
    expect(isBetterAsPut({ ops: ids(40), root })).toBe(true);
  });

  it('is when they are more than a patch holds, however small', () => {
    const tiny = { type: 'text', content: 'x'.repeat(48_000) } as const;

    expect(isBetterAsPut({ ops: ids(MAX_PATCH_OPS), root: tiny })).toBe(false);
    expect(isBetterAsPut({ ops: ids(MAX_PATCH_OPS + 1), root: tiny })).toBe(true);
  });
});

describe('the clock a test drives', () => {
  it('runs what falls due in the order of time, then of scheduling, and what a callback schedules', () => {
    const clock = manualSchedule();
    const ran: string[] = [];

    clock.schedule({ callback: () => ran.push('b'), delayMs: 20 });
    clock.schedule({
      callback: () => {
        ran.push('a');
        clock.schedule({ callback: () => ran.push('nested'), delayMs: 5 });
      },
      delayMs: 10,
    });
    clock.schedule({ callback: () => ran.push('c'), delayMs: 20 });
    clock.advance(9);

    expect(ran).toEqual([]);

    clock.advance(16);

    expect(ran).toEqual(['a', 'nested', 'b', 'c']);
    expect(clock.now).toBe(25);
    expect(clock.waiting).toBe(0);
  });

  it('does not run what was cancelled', () => {
    const clock = manualSchedule();
    const ran: string[] = [];
    const cancel = clock.schedule({ callback: () => ran.push('x'), delayMs: 10 });

    cancel();
    clock.advance(100);

    expect(ran).toEqual([]);
  });
});

describe('the system’s clock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs its callback once after the delay, and not when cancelled', () => {
    vi.useFakeTimers();

    const ran: string[] = [];
    const cancel = systemSchedule({ callback: () => ran.push('cancelled'), delayMs: 100 });

    systemSchedule({ callback: () => ran.push('kept'), delayMs: 100 });
    cancel();
    vi.advanceTimersByTime(99);

    expect(ran).toEqual([]);

    vi.advanceTimersByTime(1);

    expect(ran).toEqual(['kept']);
  });
});
