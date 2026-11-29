import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type { ItemId } from '@sheavly/protocol/item/item.types';
import { itemSchema } from '@sheavly/protocol/item/item.validator';
import { z } from 'zod';
import { transformAgentChannel } from '../migration/channel-transform.helper.js';
import { ChannelUnreadableError } from '../errors/migration.errors.js';
import type { TransformResult } from '../migration/migration.types.js';
import { loopBody } from './loop-events.fake.js';
import { itemIdOf } from './item-events.fake.js';

/**
 * Test-only: logs of an agent channel of the earlier form, built from the parts a test cares about,
 * and what the transform made of them.
 */

/** The agent node every log here belongs to. */
export const agent = () => 'agent-1';

type Part = Record<string, unknown> & { type: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An `event` entry of the loop event `body`, with the fields of an entry (`messageId`) in `more`. */
export const ev = (body: object, more: Record<string, unknown> = {}): Part => ({
  type: 'event',
  event: body,
  ...more,
});

/** The `turn_end` event of turn `turn`. */
export const turnEnd = (turn: number) => ({ ...loopBody.turnEnd(), turn });

/** A `task_running` event whose call launched node `task-node`. */
export const taskRunning = (id: string) => ({ ...loopBody.taskRunning(id), nodeId: 'task-node' });

/** An `event_omitted` entry for an event of `eventType`, naming `call` when it has one. */
export const stub = (eventType: string, call?: { id: string; name: string }): Part => ({
  type: 'event_omitted',
  eventType,
  seq: 0,
  size: 70_000,
  ...(call && { call }),
});

/**
 * The entries of a log: `opened` (cursor `s0`), then `parts` numbered `s1`, `s2`, …, each an
 * entry of `agent()` with its own `at`; an `event` part's event gets its position as `seq`.
 */
export function agentLog(parts: Part[]): ChannelEntry[] {
  const opened = {
    channel: agent(),
    cursor: 's0',
    at: 1000,
    type: 'opened',
    node: { id: agent(), kind: 'agent' },
  };
  const rest = parts.map((part, index) => ({
    channel: agent(),
    cursor: `s${String(index + 1)}`,
    at: 1001 + index,
    ...part,
    ...(isRecord(part.event) && { event: { seq: index + 1, ...part.event } }),
  }));

  return [opened, ...rest];
}

/** `entries` as the async stream a store reads. */
export async function* streamOf(entries: readonly unknown[]) {
  await Promise.resolve();
  yield* entries;
}

/** What `transformAgentChannel` made of `entries`: the new log, the result, and the error that ended it. */
export async function runTransform(params: {
  entries: AsyncIterable<unknown> | readonly unknown[];
  named?: string[];
  channel?: string;
}): Promise<{
  entries: ChannelEntry[];
  result: TransformResult;
  error: ChannelUnreadableError | undefined;
}> {
  const { entries, named = [], channel = agent() } = params;
  let minted = 0;
  const source = Symbol.asyncIterator in entries ? entries : streamOf(entries);
  const transform = transformAgentChannel({
    channel,
    entries: source,
    named: new Set(named),
    mintItemId: (): ItemId => itemIdOf((minted += 1)),
  });
  const written: ChannelEntry[] = [];
  let error: ChannelUnreadableError | undefined;

  try {
    for await (const entry of transform.entries) written.push(entry);
  } catch (caughtError) {
    if (!(caughtError instanceof ChannelUnreadableError)) throw caughtError;

    error = caughtError;
  }

  return { entries: written, result: transform.result(), error };
}

const eventTypeOf = (entry: ChannelEntry) =>
  z.looseObject({ type: z.string() }).parse(entry.event).type;

/**
 * One short line for each entry: a message as `message <text>`, a tool item as
 * `tool <callId> turn <n> <reason>` (`omitted` when its result was left out), reasoning as
 * `reasoning`, an event as `event <type>`, any other entry as its type.
 */
export function lines(entries: ChannelEntry[]): string[] {
  return entries.map((entry) => {
    if (entry.type === 'event') return `event ${eventTypeOf(entry)}`;

    if (entry.type !== 'item') return entry.type;

    const item = itemSchema.parse(entry.item);

    if (item.kind === 'message') return `message ${item.text.slice(0, 12)}`;

    if (item.kind === 'reasoning') return 'reasoning';

    const omitted = item.omitted ? ' omitted' : '';

    return `tool ${item.callId ?? '-'} turn ${String(item.turn)} ${item.reason}${omitted}`;
  });
}

/** The items of `entries`, parsed. */
export const itemsOf = (entries: ChannelEntry[]) =>
  entries.filter((entry) => entry.type === 'item').map((entry) => itemSchema.parse(entry.item));
