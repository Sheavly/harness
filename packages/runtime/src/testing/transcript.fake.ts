import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { nodeItemSchema } from '@sheavly/protocol/channel/item-entry.validator';
import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { Item } from '@sheavly/protocol/item/item.types';
import { z } from 'zod';

/** One thing an agent said or did, with no id and no cursor: what a reader of the channel sees. */
type StoryLine =
  | { kind: 'message'; text: string; messageId: string | undefined }
  | { kind: 'tool'; name: string; outcome: string; turn: number; reason: string };

type Waiting = { name: string; turn: number; callId: string };

const stubSchema = z.looseObject({
  eventType: z.string(),
  size: z.number(),
  call: z.looseObject({ id: z.string(), name: z.string() }).exactOptional(),
});

const messageIdOf = (entry: ChannelEntry) =>
  typeof entry.messageId === 'string' ? entry.messageId : undefined;

const outcomeOf = (item: Extract<Item, { kind: 'tool_call' }>) => {
  if (item.omitted?.result !== undefined) return 'omitted';

  if (item.task) return 'task';

  return item.result ? `result:${item.result.content}` : 'none';
};

/** The line an `item` entry of the item form is. */
function itemLine(entry: ChannelEntry): StoryLine {
  const { item } = nodeItemSchema.parse(entry);

  if (item.kind === 'message') {
    return { kind: 'message', text: item.text, messageId: messageIdOf(entry) };
  }

  if (item.kind === 'reasoning') return { kind: 'message', text: '', messageId: undefined };

  return {
    kind: 'tool',
    name: item.name,
    outcome: outcomeOf(item),
    turn: item.turn,
    reason: item.reason,
  };
}

/** Adjacent text of one message is one line, as a message that a log splits is still one message. */
function joinMessages(lines: readonly StoryLine[]): StoryLine[] {
  const joined: StoryLine[] = [];

  for (const line of lines) {
    const last = joined.at(-1);

    if (line.kind === 'message' && line.text === '') continue;

    if (line.kind === 'message' && last?.kind === 'message' && last.messageId === line.messageId) {
      joined[joined.length - 1] = { ...last, text: last.text + line.text };
    } else {
      joined.push(line);
    }
  }

  return joined;
}

/** Reads the earlier form as the loop wrote it, in one run, each call's id used once. */
class EarlierFormReader {
  readonly lines: StoryLine[] = [];
  #waiting: Waiting[] = [];
  /** The sizes of the result stubs with no call that wait for the calls still unsettled. */
  #stubs: number[] = [];
  #turnsEnded = 0;

  hear(entry: ChannelEntry): void {
    if (entry.type === 'item') {
      this.lines.push(itemLine(entry));
    } else if (entry.type === 'run_started' || entry.type === 'closed') {
      this.endRun();
    } else if (entry.type === 'event_omitted') {
      this.#hearStub(entry);
    } else if (entry.type === 'event') {
      this.#hearEvent({ entry, event: entryEventSchema.parse(entry.event) });
    }
  }

  /** Whatever still waits for its result never got one, but for the calls a deferred stub stands for. */
  endRun(): void {
    this.#flush(this.#waiting);
    this.#waiting = [];
    this.#turnsEnded = 0;
  }

  /** The oldest of `starts`, as many as there are deferred stubs, were omitted; the rest interrupted. */
  #flush(starts: readonly Waiting[]): void {
    for (const { name, turn } of starts) {
      const stub = this.#stubs.shift();

      this.lines.push({
        kind: 'tool',
        name,
        turn,
        outcome: stub === undefined ? 'none' : 'omitted',
        reason: stub === undefined ? 'interrupted' : 'completed',
      });
    }

    this.#stubs = [];
  }

  #flushBefore(turn: number): void {
    const earlier = this.#waiting.filter((start) => start.turn < turn);

    if (earlier.length === 0) return;

    this.#flush(earlier);
    this.#waiting = this.#waiting.filter((start) => start.turn >= turn);
  }

  #hearStub(entry: ChannelEntry): void {
    const stub = stubSchema.parse(entry);

    if (!['tool_result', 'task_running'].includes(stub.eventType)) return;

    if (stub.call) {
      this.#settle({ callId: stub.call.id, name: stub.call.name, outcome: 'omitted' });

      return;
    }

    // A stub with no call is anonymous: it settles the only start waiting; with none waiting it
    // says nothing; with several it waits for the flush. The order of the sizes is not told here.
    const [only, second] = this.#waiting;

    if (only && !second) this.#settle({ callId: only.callId, name: only.name, outcome: 'omitted' });
    else if (only) this.#stubs.push(stub.size);
  }

  #hearEvent(params: { entry: ChannelEntry; event: EntryEvent }): void {
    const { entry, event } = params;

    if (event.type === 'text_delta') {
      this.lines.push({ kind: 'message', text: event.text, messageId: messageIdOf(entry) });
    } else if (event.type === 'turn_end') {
      this.#turnsEnded += 1;
    } else if (event.type === 'tool_call_started') {
      const turn = this.#turnsEnded + 1;

      // A start of a later turn ends the wait of the calls of earlier turns: their results come
      // before it, so a call still waiting then never got one.
      this.#flushBefore(turn);
      this.#waiting.push({ callId: event.call.id, name: event.call.name, turn });
    } else if (event.type === 'tool_result' || event.type === 'task_running') {
      const task = event.type === 'task_running' && event.nodeId !== undefined;

      this.#settle({
        callId: event.call.id,
        name: event.call.name,
        outcome: task ? 'task' : `result:${event.message.content}`,
      });
    } else if (event.type === 'done') {
      this.endRun();
    }
  }

  #settle(params: { callId: string; name: string; outcome: string }): void {
    const { callId, name, outcome } = params;
    const index = this.#waiting.findIndex((start) => start.callId === callId);
    const [start] = index < 0 ? [] : this.#waiting.splice(index, 1);

    this.lines.push({
      kind: 'tool',
      name,
      outcome,
      turn: start?.turn ?? this.#turnsEnded,
      reason: 'completed',
    });
  }
}

/**
 * Test-only: reduces the entries of an agent channel, of either form, to its transcript: the
 * messages (the text of one message in one line) and the tool calls (name, what came of it, turn
 * and reason), in order, whatever the ids and cursors are. A call that never settled is
 * `interrupted`, as the item form says it. Two channels with the same transcript tell a reader the
 * same story.
 */
export function transcriptOf(entries: readonly ChannelEntry[]): StoryLine[] {
  const reader = new EarlierFormReader();

  for (const entry of entries) reader.hear(entry);

  reader.endRun();

  return joinMessages(reader.lines);
}
