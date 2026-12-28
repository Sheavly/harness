/**
 * What this enforces: a tool call that is not what it claims to be (an input that cannot be
 * written as JSON, a missing name or description) is a view that says it could not be shown, and
 * never an exception. What it does NOT enforce: that such an item is shown in part.
 */
import { describe, expect, it } from 'vitest';
import { malformed, unwritableInputs } from '../../testing/malformed-values.fake.js';
import { presentedText, presentedViewProblems } from '../../testing/presented-view.fake.js';
import { storedCommandCall, storedEditCall } from '../../testing/presenter-items.fake.js';
import { presentToolCall } from '../present-tool-call.utils.js';

describe('presentToolCall never throws', () => {
  it.each(Object.entries(unwritableInputs()))(
    'answers the unshown view for an input that is %s',
    (_name, input) => {
      const item = storedEditCall();
      const view = presentToolCall({ item: malformed(item, { input: input() }) });

      expect(view.key).toBe(`tool-call.${item.id}`);
      expect(presentedText(view)).toContain('could not be shown');
      expect(presentedViewProblems(view)).toEqual([]);
    },
  );

  it.each([
    ['a name that is undefined', { name: undefined }],
    ['a description that is undefined', { description: undefined }],
    ['a name that is a number', { name: 7 }],
    ['a result that is a string', { result: 'done' }],
    ['a result with no content', { result: { isError: false, durationMs: 1 } }],
    ['a task with no info', { task: { nodeId: 'task-1', durationMs: 1 } }],
  ])('answers the unshown view for %s', (_name, fields) => {
    const view = presentToolCall({ item: malformed(storedEditCall(), fields) });

    expect(presentedText(view)).toContain('could not be shown');
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('offers nothing to act on when it falls back', () => {
    const view = presentToolCall({
      item: malformed(storedCommandCall(), { name: undefined }),
    });

    expect(JSON.stringify(view.root)).not.toMatch(/"type":"(button|form|choice|confirm)"/);
  });

  it('answers for an item that is not an object, and for no params at all', () => {
    for (const item of [undefined, null, 7]) {
      expect(presentedText(presentToolCall({ item: item as never }))).toContain(
        'could not be shown',
      );
    }

    expect(presentedText(presentToolCall(undefined as never))).toContain('could not be shown');
  });
});
