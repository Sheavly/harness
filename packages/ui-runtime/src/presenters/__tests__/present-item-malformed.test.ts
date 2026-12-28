/**
 * What this enforces: an item that is not one is a view that says it could not be shown, never an
 * exception and never `undefined`, which means reasoning and only reasoning.
 */
import { describe, expect, it } from 'vitest';
import { presentedText, presentedViewProblems } from '../../testing/presented-view.fake.js';
import { storedReasoning } from '../../testing/presenter-items.fake.js';
import { presentItem } from '../present-item.utils.js';

describe('presentItem never throws', () => {
  it.each([
    ['an item with no kind', {}],
    ['an item of a kind that is not known', { kind: 'artifact', id: 'abc' }],
    ['an item that is null', null],
    ['an item that is a string', 'message'],
    ['a message with no text', { kind: 'message', id: 'abc' }],
    ['a tool call with no name', { kind: 'tool_call', id: 'abc', description: 'x' }],
  ])('answers the unshown view for %s', (_name, item) => {
    const view = presentItem({ item: item as never });

    expect(view).toBeDefined();
    expect(presentedText(view as NonNullable<typeof view>)).toContain('could not be shown');
    expect(presentedViewProblems(view as NonNullable<typeof view>)).toEqual([]);
  });

  it('keeps the item’s id in the key when it is a string, and says unknown when it is not', () => {
    const unknownKind: unknown = { kind: 'artifact', id: 'abc' };
    const noId: unknown = {};

    expect(presentItem({ item: unknownKind as never })?.key).toBe('item.abc');
    expect(presentItem({ item: noId as never })?.key).toBe('item.unknown');
  });

  it('answers for no params at all', () => {
    expect(presentedText(presentItem(undefined as never) as never)).toContain('could not be shown');
  });

  it('still answers nothing for reasoning, which is the one item with no view', () => {
    expect(presentItem({ item: storedReasoning() })).toBeUndefined();
  });
});
