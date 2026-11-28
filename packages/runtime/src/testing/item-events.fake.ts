import type { ItemEvent, ItemId } from '@sheavly/protocol/item/item.types';
import {
  itemEventSchema,
  itemIdSchema,
  itemStartedEventSchema,
} from '@sheavly/protocol/item/item.validator';

/**
 * Test-only: the item events a loop publishes, built by the number of the item they are about
 * (`1`, `2`, …) and checked against the protocol's schema, so a test never publishes one the loop
 * could not.
 */

/** The id of item number `n`. */
export const itemIdOf = (n: number): ItemId =>
  itemIdSchema.parse(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);

export const messageStarted = (n: number) =>
  itemStartedEventSchema.parse({ type: 'item_started', itemId: itemIdOf(n), kind: 'message' });

export const reasoningStarted = (n: number) =>
  itemStartedEventSchema.parse({ type: 'item_started', itemId: itemIdOf(n), kind: 'reasoning' });

export const toolStarted = (n: number, name = 'read_file') =>
  itemStartedEventSchema.parse({
    type: 'item_started',
    itemId: itemIdOf(n),
    kind: 'tool_call',
    name,
    description: `calling ${name}`,
    turn: 0,
  });

/** Text of item `n` from `offset`: the item's text before it is `offset` code units long. */
export const deltaOf = (params: { n: number; offset: number; text: string }): ItemEvent =>
  itemEventSchema.parse({
    type: 'item_delta',
    itemId: itemIdOf(params.n),
    offset: params.offset,
    text: params.text,
  });

export const messageCompleted = (n: number, text: string): ItemEvent =>
  itemEventSchema.parse({
    type: 'item_completed',
    item: { kind: 'message', id: itemIdOf(n), text, reason: 'completed' },
  });

export const reasoningCompleted = (n: number): ItemEvent =>
  itemEventSchema.parse({
    type: 'item_completed',
    item: { kind: 'reasoning', id: itemIdOf(n), omitted: 10, reason: 'completed' },
  });

export const toolCompleted = (n: number, name = 'read_file'): ItemEvent =>
  itemEventSchema.parse({
    type: 'item_completed',
    item: {
      kind: 'tool_call',
      id: itemIdOf(n),
      name,
      description: `calling ${name}`,
      turn: 0,
      result: { content: 'ok', isError: false, durationMs: 1 },
      reason: 'completed',
    },
  });

/**
 * One line for each event, with the item's number after a hash: the item's kind after `start`
 * (and a tool's name), the offset after an `@` and the text in quotes for a `delta`, and `done`.
 */
export function describeEvents(events: readonly ItemEvent[]): string[] {
  const numberOf = (id: string) => String(Number(id.slice(-12)));

  return events.map((event) => {
    if (event.type === 'item_delta') {
      return `delta #${numberOf(event.itemId)} @${String(event.offset)} ${JSON.stringify(event.text)}`;
    }

    if (event.type === 'item_completed') return `done #${numberOf(event.item.id)}`;

    const name = event.kind === 'tool_call' ? ` ${event.name}` : '';

    return `start ${event.kind} #${numberOf(event.itemId)}${name}`;
  });
}
