import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@sheavly/protocol/event/event.types';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import { itemIdSchema } from '@sheavly/protocol/item/item.validator';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { SessionRegistry } from '../sessions/sessions.service.js';
import type { FeedRecord } from '../sessions/sessions.types.js';
import { STARTED_BY } from './sessions.fake.js';

/** Test-only: a user message id. */
export function messageIdOf() {
  return messageIdSchema.parse('0f8fad5b-d9cb-469f-a165-70867728950e');
}

/** Test-only: the start of a message item. */
export function messageStarted(): ItemEvent {
  return { type: 'item_started', itemId: itemIdSchema.parse(randomUUID()), kind: 'message' };
}

/** Test-only: a text delta of a message item. */
export function delta(text: string): ItemEvent {
  return { type: 'item_delta', itemId: itemIdSchema.parse(randomUUID()), offset: 0, text };
}

/** Test-only: a completed tool call item, holding `input`. */
export function toolCompleted(input: unknown): ItemEvent {
  return {
    type: 'item_completed',
    item: {
      kind: 'tool_call',
      id: itemIdSchema.parse(randomUUID()),
      name: 'read_file',
      description: 'reading',
      turn: 1,
      input,
      reason: 'completed',
    },
  };
}

/** Test-only: a loop event of text. */
export function textEvent(text: string): AgentEvent {
  return { seq: 0, type: 'text_delta', text };
}

/** Test-only: an input that cannot be copied: a function. */
export function uncopiableInput(): unknown {
  return { run: () => undefined };
}

/** Test-only: an input nested far deeper than a copy can follow, built without recursion. */
export function deeplyNestedInput(): unknown {
  let input: unknown = {};

  for (let level = 0; level < 100_000; level++) input = { inner: input };

  return input;
}

/** Test-only: runs `run` and returns what was thrown uncaught, outside it, once the microtasks have run. */
export async function uncaughtDuring(run: () => void): Promise<unknown[]> {
  const uncaught: unknown[] = [];
  const onUncaught = (error: unknown) => uncaught.push(error);

  process.on('uncaughtException', onUncaught);
  run();
  await new Promise((resolve) => setTimeout(resolve, 0));
  process.off('uncaughtException', onUncaught);

  return uncaught;
}

/** Test-only: a sub-agent of `parentId`. */
export function startChildOf(params: { sessions: SessionRegistry; parentId: SessionId }) {
  return params.sessions.startChild({
    parentId: params.parentId,
    startedByCall: STARTED_BY,
    title: 'Child',
  });
}

/** Test-only: a registry with a main session, and every record its listener of the run feed heard. */
export function mainWorld() {
  const sessions = new SessionRegistry();
  const main = sessions.startMain({ title: 'Main' });
  const heard: FeedRecord[] = [];

  sessions.subscribeRun((record) => heard.push(record));

  return { sessions, main, heard };
}

/** Test-only: a registry with a main session and a child of it, and every record its listener heard. */
export function worldWithChild() {
  const sessions = new SessionRegistry();
  const main = sessions.startMain({ title: 'Main' });
  const child = startChildOf({ sessions, parentId: main.id });
  const heard: FeedRecord[] = [];

  sessions.subscribeRun((record) => heard.push(record));

  return { sessions, main, child, heard };
}

/** Test-only: the record a registry hands a writer for item `item` of `sessionId`, stamped `at` 1. */
export function itemRecordOf(params: { sessionId: SessionId; item: ItemEvent }): FeedRecord {
  return { sessionId: params.sessionId, messageId: undefined, at: 1, item: params.item };
}

/** Test-only: the item events among `records`, in order. */
export function itemsOf(records: readonly FeedRecord[]): ItemEvent[] {
  return records.flatMap((record) => ('item' in record ? [record.item] : []));
}

/** Test-only: the type of each record's event or item event, prefixed by which it is. */
export function typesOf(records: readonly FeedRecord[]): string[] {
  return records.map((record) =>
    'item' in record ? `item:${record.item.type}` : `event:${record.event.type}`,
  );
}

/** Test-only: the item a heard completed item record holds. */
export function completedItemOf(record: FeedRecord | undefined) {
  return record && 'item' in record && record.item.type === 'item_completed'
    ? record.item.item
    : undefined;
}
