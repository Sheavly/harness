import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Item, ItemEvent } from '@sheavly/protocol/item/item.types';
import { itemSchema } from '@sheavly/protocol/item/item.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import {
  completedEvent,
  cutToolItemOf,
  deltaOf,
  toolResultOf,
  itemIdOf,
  reasoningItemOf,
  taskItemOf,
  toolItemOf,
} from '../../testing/item-events.fake.js';
import { copiedForListeners } from '../item-copy.utils.js';
import type { PublishedItem } from '../sessions.types.js';

/** A value `structuredClone` refuses, typed as the unknown it is. */
function uncloneable(): unknown {
  return { run: () => undefined };
}

function published(event: ItemEvent): PublishedItem {
  return { sessionId: sessionIdSchema.parse(randomUUID()), messageId: undefined, event };
}

/** The item a completed event of the copy holds, which the case expects it to. */
function itemOf(copy: PublishedItem): Item | undefined {
  return copy.event.type === 'item_completed' ? copy.event.item : undefined;
}

describe('copiedForListeners', () => {
  it('returns a frozen copy, not the event itself, when it can be copied', () => {
    const input = { path: 'a.ts' };
    const event = completedEvent(toolItemOf(1, { input }));
    const copy = copiedForListeners(published(event));

    expect(copy.event).toEqual(event);
    expect(copy.event).not.toBe(event);
    expect(Object.isFrozen(copy)).toBe(true);
    expect(Object.isFrozen(itemOf(copy))).toBe(true);
    expect(Object.isFrozen(input)).toBe(false);
  });

  it('leaves out an input it cannot copy, marked omitted with an unknown size, and keeps the result', () => {
    const copy = copiedForListeners(
      published(completedEvent(toolItemOf(1, { input: uncloneable() }))),
    );

    expect(itemOf(copy)).toEqual(cutToolItemOf({ result: toolResultOf(), omitted: { input: 1 } }));
    expect(Object.isFrozen(itemOf(copy))).toBe(true);
  });

  it("leaves out an input whose getter throws, which is no clone error but the value's own", () => {
    const hostile: unknown = {
      get path(): string {
        throw new TypeError('a getter of the value');
      },
    };
    const copy = copiedForListeners(published(completedEvent(toolItemOf(1, { input: hostile }))));

    expect(itemOf(copy)).toEqual(cutToolItemOf({ result: toolResultOf(), omitted: { input: 1 } }));
  });

  it('copies an input that holds a typed array, which cannot be frozen', () => {
    const input: unknown = { bytes: new Uint8Array([1, 2, 3]) };
    const copy = copiedForListeners(published(completedEvent(toolItemOf(1, { input }))));

    expect(itemOf(copy)).toEqual(toolItemOf(1, { input }));
    expect(itemOf(copy)).not.toHaveProperty('omitted');
  });

  it('leaves out the result too when it cannot be copied either', () => {
    const result = { ...toolResultOf(), artifacts: [{ kind: 'x', run: uncloneable() }] };
    const copy = copiedForListeners(published(completedEvent(toolItemOf(1, { result }))));

    expect(itemOf(copy)).toEqual(cutToolItemOf({ omitted: { input: 1, result: 1 } }));
  });

  it('does not mark an input omitted that the item never had', () => {
    const { input: _input, ...bare } = toolItemOf(1);
    const result = { ...toolResultOf(), artifacts: [{ kind: 'x', run: uncloneable() }] };
    const copy = copiedForListeners(published(completedEvent({ ...bare, result })));

    expect(itemOf(copy)).toEqual(cutToolItemOf({ omitted: { result: 1 } }));
  });

  it('falls back to the header alone when what is left is still not copyable', () => {
    const launched = taskItemOf({ n: 1, nodeId: nodeIdSchema.parse('node_1') });
    const { task } = launched;

    // A proxy is something `structuredClone` refuses, and no form but the header drops the task.
    const item = task
      ? { ...launched, task: { ...task, info: new Proxy(task.info, {}) } }
      : launched;
    const copy = copiedForListeners(published(completedEvent(item)));

    // The item had an input and no result: only the input is marked as left out, and the task,
    // which the schema has no marker for, is gone without one.
    expect(itemOf(copy)).toEqual(cutToolItemOf({ omitted: { input: 1 } }));
    expect(itemSchema.safeParse(itemOf(copy)).success).toBe(true);
  });

  it('leaves out the opaque state of reasoning it cannot copy, marked omitted', () => {
    const copy = copiedForListeners(
      published(completedEvent(reasoningItemOf({ n: 1, data: uncloneable() }))),
    );

    expect(itemOf(copy)).toEqual({
      kind: 'reasoning',
      id: itemIdOf(1),
      reason: 'completed',
      omitted: 1,
    });
    expect(itemSchema.safeParse(itemOf(copy)).success).toBe(true);
  });

  it('copies a delta, which holds only strings, and freezes it', () => {
    const event = deltaOf({ n: 1, offset: 0, text: 'a' });
    const copy = copiedForListeners(published(event));

    expect(copy.event).toEqual(event);
    expect(Object.isFrozen(copy.event)).toBe(true);
  });
});
