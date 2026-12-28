/**
 * What this enforces: a presenter answers a view for any item, however malformed, and never throws;
 * the wrapper every exported presenter goes through keeps the item's key when it can be read, and
 * a view that says the item could not be shown when it cannot. What it does NOT enforce: that a
 * malformed item is shown well, only that it is shown as unshown.
 */
import { describe, expect, it } from 'vitest';
import { malformed } from '../../testing/malformed-values.fake.js';
import { presentedText, presentedViewProblems } from '../../testing/presented-view.fake.js';
import { storedMessage } from '../../testing/presenter-items.fake.js';
import { presentMessage } from '../present-message.utils.js';
import { presentSafely } from '../presented-view.utils.js';

describe('presentSafely', () => {
  it('answers what present answers when it does not throw, including nothing', () => {
    const view = presentMessage(storedMessage());

    expect(presentSafely({ kind: 'x', surface: 'transcript', present: () => view })).toBe(view);
    expect(
      presentSafely({ kind: 'x', surface: 'transcript', present: () => undefined }),
    ).toBeUndefined();
  });

  it.each([
    ['a TypeError', () => new TypeError('no')],
    ['a RangeError (a stack overflow)', () => new RangeError('Maximum call stack size exceeded')],
    ['a plain Error', () => new Error('no')],
  ])('answers the unshown view when present throws %s', (_name, thrown) => {
    const view = presentSafely({
      kind: 'message',
      surface: 'transcript',
      idOf: () => 'abc',
      present: () => {
        throw thrown();
      },
    });

    expect(view.key).toBe('message.abc');
    expect(presentedText(view)).toContain('could not be shown');
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('uses the fallback when it has a view, and the unshown view when it throws or declines', () => {
    const fallbackView = presentMessage(storedMessage());
    const run = (fallback: () => typeof fallbackView | undefined) =>
      presentSafely({
        kind: 'message',
        surface: 'transcript',
        present: () => {
          throw new TypeError('no');
        },
        fallback,
      });

    expect(run(() => fallbackView)).toBe(fallbackView);
    expect(presentedText(run(() => undefined))).toContain('could not be shown');
    expect(
      presentedText(
        run(() => {
          throw new TypeError('no');
        }),
      ),
    ).toContain('could not be shown');
  });

  it('keys the unshown view by kind alone when the view has no item, and by `unknown` when its id is not a string', () => {
    const fail = () => {
      throw new TypeError('no');
    };

    expect(presentSafely({ kind: 'usage', surface: 'status', present: fail }).key).toBe('usage');
    expect(
      presentSafely({ kind: 'message', surface: 'transcript', idOf: () => 7, present: fail }).key,
    ).toBe('message.unknown');
    expect(
      presentSafely({ kind: 'message', surface: 'transcript', idOf: fail, present: fail }).key,
    ).toBe('message.unknown');
  });

  it('gives a panel the title it needs, so the view is valid', () => {
    const view = presentSafely({
      kind: 'node-tree',
      surface: 'panel',
      title: 'Tasks',
      present: () => {
        throw new TypeError('no');
      },
    });

    expect(presentedViewProblems(view)).toEqual([]);
  });
});

describe('presentMessage never throws', () => {
  it.each([
    ['text undefined', { text: undefined }],
    ['text a number', { text: 7 }],
    ['text null', { text: null }],
    ['reason undefined', { reason: undefined, text: undefined }],
    ['id undefined', { id: undefined, text: undefined }],
  ])('answers the unshown view for a message with %s', (_name, fields) => {
    const view = presentMessage(malformed(storedMessage(), fields));

    expect(presentedText(view)).toContain('could not be shown');
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('keeps the message’s key when only its text is wrong', () => {
    const item = storedMessage();

    expect(presentMessage(malformed(item, { text: undefined })).key).toBe(`message.${item.id}`);
  });

  it('answers for an item that is not an object at all', () => {
    for (const item of [undefined, null, 7, 'text']) {
      const view = presentMessage(item as never);

      expect(presentedText(view)).toContain('could not be shown');
    }
  });
});
