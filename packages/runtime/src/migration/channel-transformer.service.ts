import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { cursorKind } from '@sheavly/protocol/channel/channel.utils';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import { MAX_ITEM_TEXT_CHARS } from '@sheavly/protocol/item/item.constants';
import type { Item, ItemId } from '@sheavly/protocol/item/item.types';
import { cutAtCodePoint } from '@sheavly/protocol/item/item.utils';
import type { CallId, MessageId } from '@sheavly/protocol/message/message.types';
import { ChannelUnreadableError } from '../errors/migration.errors.js';
import { isReplacedByItem } from '../nodes/item-entry.utils.js';
import type {
  Draft,
  DropReason,
  Flushed,
  PendingStart,
  PlacedStep,
  TransformResult,
  Unreadable,
  UnreadableReason,
  UnmappedReason,
} from './migration.types.js';
import {
  flushedToolItem,
  itemDraft,
  messageIdOf,
  messageItem,
  omittedHeader,
  omittedToolItem,
  pendingStart,
  settledToolItem,
  unmappableReason,
} from './migration.utils.js';
import { eventTypeSchema, omittedStubSchema, storedEntrySchema } from './migration.validator.js';
import { PendingStarts } from './pending-starts.service.js';

/** The text of the message being merged: what has not become an item yet. */
type TextRun = { messageId: MessageId | undefined; text: string; at: number };

/** A replaced event entry: its type, and the event when it parsed as the loop sends it. */
type ReplacedEvent = { type: string; event: EntryEvent | undefined };

/**
 * Transforms the entries of one agent channel of the earlier form into the entries of the item
 * form, one entry at a time, keeping only what the next entry may need: the text of the message
 * being merged (at most `MAX_ITEM_TEXT_CHARS` code units once an entry is handled), the calls of one
 * turn waiting for their result (at most `MAX_PENDING_STARTS`) and the old-to-new cursors of the
 * `named` ones. The log is not trusted: every field read is checked, an entry that cannot be placed
 * is dropped and counted, and a log that cannot be read at all ends `entries` with a
 * `ChannelUnreadableError`, after the entries before it were yielded.
 */
export class ChannelTransformer {
  readonly #channel: string;
  readonly #named: ReadonlySet<string>;
  readonly #mintItemId: () => ItemId;
  /** The named cursors of a numbered channel: each ends in the map or counts as past the end. */
  readonly #expected: number;
  readonly #map = new Map<string, string>();
  readonly #dropped: Record<DropReason, number> = {
    invalid_event: 0,
    unplaced_stub: 0,
    text_stub: 0,
    reasoning_stub: 0,
    item_refused: 0,
  };
  readonly #unmapped: Record<UnmappedReason, number> = { malformed: 0, other_kind: 0, past_end: 0 };
  /** Old cursors of named entries that did not survive, until the next entry written. */
  #waiting: string[] = [];
  readonly #starts = new PendingStarts();
  #run: TextRun | undefined;
  #read = 0;
  #written = 0;
  #lastAt = 0;
  #closed = false;
  #complete = false;
  #unreadable: Unreadable | undefined;

  constructor(params: { channel: string; named: ReadonlySet<string>; mintItemId: () => ItemId }) {
    this.#channel = params.channel;
    this.#named = params.named;
    this.#mintItemId = params.mintItemId;

    let expected = 0;

    for (const cursor of params.named) {
      const reason = unmappableReason(cursor);

      if (reason === undefined) expected += 1;
      else this.#unmapped[reason] += 1;
    }

    this.#expected = expected;
  }

  /** What was found so far: complete once `entries` ended without an error. */
  result(): TransformResult {
    const pastEnd = this.#complete ? this.#expected - this.#map.size : 0;

    return {
      complete: this.#complete,
      read: this.#read,
      written: this.#written,
      map: new Map(this.#map),
      dropped: { ...this.#dropped },
      unmapped: { ...this.#unmapped, past_end: pastEnd },
      unreadable: this.#unreadable,
    };
  }

  /**
   * The new log. Read it once. It throws `ChannelUnreadableError` for a log it cannot read, so a
   * caller that writes it keeps the old one and discards what it wrote.
   */
  async *entries(source: AsyncIterable<unknown>): AsyncGenerator<ChannelEntry> {
    for await (const raw of source) {
      const entry = this.#check(raw);

      yield* this.#place(this.#draftsOf(entry));
      this.#read += 1;
    }

    yield* this.#place([...this.#closeRun(), ...this.#interruptAll(this.#lastAt)]);
    // The log ended: a start still waiting was never settled.
    this.#complete = true;
  }

  /** Checks that `raw` is the next entry of a numbered channel's log, as `isWellFormedChannelLog` does. */
  #check(raw: unknown): ChannelEntry {
    const parsed = storedEntrySchema.safeParse(raw);

    if (!parsed.success) return this.#refuse('malformed_entry');

    const entry = parsed.data;
    const failure = this.#failureOf(entry);

    if (failure !== undefined) return this.#refuse(failure);

    this.#closed = entry.type === 'closed';
    this.#lastAt = entry.at;

    return entry;
  }

  #failureOf(entry: ChannelEntry): UnreadableReason | undefined {
    if (entry.channel !== this.#channel) return 'wrong_channel';

    if (this.#read === 0) {
      if (cursorKind(entry.cursor) === 'byte') return 'not_numbered';
      if (entry.type !== 'opened') return 'not_opened';
      if (entry.format !== undefined) return 'item_form';
    } else if (entry.type === 'opened' || this.#closed) {
      return 'misplaced_boundary';
    }

    return entry.cursor === `s${String(this.#read)}` ? undefined : 'cursor_order';
  }

  #refuse(reason: UnreadableReason): never {
    this.#unreadable = { reason, index: this.#read };

    throw new ChannelUnreadableError({ reason, channel: this.#channel, index: this.#read });
  }

  /**
   * Gives each draft the next cursor, in order. A draft the writer's fit rule refuses is counted and
   * leaves no gap. A `watch` step puts a named old cursor in the waiting list at its place in the
   * order, so it maps to the first entry written after it, not to one written before it.
   */
  *#place(steps: PlacedStep[]): Generator<ChannelEntry> {
    for (const draft of steps) {
      if (typeof draft !== 'function') {
        this.#waiting.push(draft.watch);
        continue;
      }

      const cursor = `s${String(this.#written)}`;
      const entry = this.#build({ draft, cursor });

      if (entry === undefined) continue;

      this.#written += 1;

      for (const old of this.#waiting) this.#map.set(old, cursor);

      this.#waiting = [];

      yield entry;
    }
  }

  #build(params: { draft: Draft; cursor: string }): ChannelEntry | undefined {
    try {
      return params.draft(params.cursor);
    } catch (caughtError) {
      if (!(caughtError instanceof StoreError)) throw caughtError;

      this.#dropped.item_refused += 1;

      return undefined;
    }
  }

  /** The entries of the new log an old entry becomes, whose cursors are not known yet. */
  #draftsOf(entry: ChannelEntry): PlacedStep[] {
    const replaced = this.#replacedEvent(entry);

    if (replaced?.event?.type === 'text_delta') return this.#hearText(entry, replaced.event.text);

    // Anything but a text of the message being merged ends its run, and the item of the run comes
    // before that entry, where the writer places it; so do the calls an end of run leaves unsettled.
    const before = [...this.#closeRun(), ...this.#boundary(entry)];

    return [...before, ...this.#watch(entry), ...this.#own({ entry, replaced })];
  }

  /** What the entry itself becomes. */
  #own(params: { entry: ChannelEntry; replaced: ReplacedEvent | undefined }): Draft[] {
    const { entry, replaced } = params;

    if (replaced) return this.#replace({ entry, replaced });

    if (entry.type === 'event_omitted') return this.#hearStub(entry);

    return this.#passThrough(entry);
  }

  #replacedEvent(entry: ChannelEntry): ReplacedEvent | undefined {
    if (entry.type !== 'event') return undefined;

    const head = eventTypeSchema.safeParse(entry.event);

    if (!head.success || !isReplacedByItem(head.data.type)) return undefined;

    const parsed = entryEventSchema.safeParse(entry.event);

    return { type: head.data.type, event: parsed.success ? parsed.data : undefined };
  }

  /** Notes that the entry's old cursor is named, to map it to the first entry written at or after it. */
  #watch(entry: ChannelEntry): PlacedStep[] {
    return this.#named.has(entry.cursor) ? [{ watch: entry.cursor }] : [];
  }

  #drop(reason: DropReason): Draft[] {
    this.#dropped[reason] += 1;

    return [];
  }

  #hearText(entry: ChannelEntry, text: string): PlacedStep[] {
    const messageId = messageIdOf(entry);
    const closing = this.#run && this.#run.messageId !== messageId ? this.#closeRun() : [];
    const drafts: PlacedStep[] = [...closing, ...this.#watch(entry)];
    const run = this.#run ?? { messageId, text: '', at: entry.at };

    run.text += text;
    run.at = entry.at;
    this.#run = run;

    while (run.text.length > MAX_ITEM_TEXT_CHARS) {
      const head = cutAtCodePoint({ text: run.text, max: MAX_ITEM_TEXT_CHARS });

      run.text = run.text.slice(head.length);
      drafts.push(this.#messageDraft({ ...run, text: head }));
    }

    return drafts;
  }

  #messageDraft(run: TextRun): Draft {
    const { messageId, text, at } = run;

    return this.#itemDraft({
      item: messageItem({ id: this.#mintItemId(), text }),
      at,
      messageId,
    });
  }

  #closeRun(): Draft[] {
    const run = this.#run;

    this.#run = undefined;

    return run && run.text !== '' ? [this.#messageDraft(run)] : [];
  }

  #itemDraft(params: { item: Item; at: number; messageId?: MessageId | undefined }): Draft {
    return itemDraft({ channel: this.#channel, ...params });
  }

  /** The loop's events an item replaces: placed as items, or dropped when they are not what the loop sends. */
  #replace(params: { entry: ChannelEntry; replaced: ReplacedEvent }): Draft[] {
    const { entry, replaced } = params;
    const { event } = replaced;
    const at = entry.at;
    const messageId = messageIdOf(entry);

    if (replaced.type === 'tool_batch') return [];

    if (event === undefined) return this.#drop('invalid_event');

    if (event.type === 'reasoning') {
      const item: Item = {
        kind: 'reasoning',
        id: this.#mintItemId(),
        item: event.item,
        reason: 'completed',
      };

      return [this.#itemDraft({ item, at, messageId })];
    }

    if (event.type === 'tool_call_started') {
      const { call, description } = event;

      return this.#hearStart({
        start: pendingStart({
          callId: call.id,
          name: call.name,
          description,
          turn: this.#starts.nextTurn,
        }),
        at,
      });
    }

    if (event.type !== 'tool_result' && event.type !== 'task_running') return [];

    const { message } = event;

    if (message.role !== 'tool') return this.#drop('invalid_event');

    const start = this.#starts.take(event.call.id);
    const turn = start?.turn ?? this.#starts.lastTurn;
    const item = settledToolItem({ id: this.#mintItemId(), event, message, turn });

    return [this.#itemDraft({ item, at, messageId })];
  }

  /** An `event_omitted` stub, told by the type of the event it stands for. */
  #hearStub(entry: ChannelEntry): Draft[] {
    const stub = omittedStubSchema.safeParse(entry);

    if (!stub.success) return this.#passThrough(entry);

    const { eventType, size, call } = stub.data;
    const { at } = entry;

    if (eventType === 'tool_batch') return [];

    if (eventType === 'text_delta') return this.#drop('text_stub');

    if (eventType === 'reasoning') return this.#drop('reasoning_stub');

    const settles = eventType === 'tool_result' || eventType === 'task_running';

    if (!settles && eventType !== 'tool_call_started') return this.#passThrough(entry);

    if (settles) return this.#hearResultStub({ entry, call, size });

    if (call === undefined) return this.#drop('unplaced_stub');

    const start = pendingStart({
      callId: call.id,
      name: call.name,
      description: '',
      turn: this.#starts.nextTurn,
    });

    return this.#hearStart({ start, at });
  }

  /**
   * A stub of a result. One that names its call settles that call's start. One older releases
   * wrote without a call is anonymous: the loop releases results as tools finish, so it cannot be
   * told which call it is for. With one start waiting it settles that start; with none it is dropped
   * and counted; with several its size waits for the flush, which gives the calls still unsettled
   * then, oldest first, the sizes in order.
   */
  #hearResultStub(params: {
    entry: ChannelEntry;
    call: { id: CallId; name: string } | undefined;
    size: number;
  }): Draft[] {
    const { entry, call, size } = params;
    const start = call === undefined ? this.#starts.takeOnlyWaiting() : this.#starts.take(call.id);

    const header = omittedHeader({ call, start });

    // No header: a stub with no call and not exactly one start waiting.
    if (header === undefined) return this.#starts.defer(size) ? [] : this.#drop('unplaced_stub');

    const item = omittedToolItem({
      id: this.#mintItemId(),
      ...header,
      size,
      turn: start?.turn ?? this.#starts.lastTurn,
    });

    return [this.#itemDraft({ item, at: entry.at, messageId: messageIdOf(entry) })];
  }

  /** A call started: the ones `PendingStarts` hands back as flushed become items. */
  #hearStart(params: { start: PendingStart; at: number }): Draft[] {
    return this.#flushed({ starts: this.#starts.add(params.start), at: params.at });
  }

  /**
   * A flushed call is an omitted item when a deferred stub stood for its result, else an
   * interrupted one. Deferred stubs no call was left for are dropped and counted.
   */
  #flushed(params: { starts: Flushed[]; at: number }): Draft[] {
    this.#dropped.unplaced_stub += this.#starts.takeUnplaced();

    return params.starts.map((flushed) => {
      const item = flushedToolItem({ id: this.#mintItemId(), flushed });

      return this.#itemDraft({ item, at: params.at });
    });
  }

  /** The calls that still wait when a run or the channel ends: a crash left them without a result. */
  #interruptAll(at: number): Draft[] {
    return this.#flushed({ starts: this.#starts.drain(), at });
  }

  /** An entry the item form keeps as it is, but for its cursor (and `format` on `opened`). */
  #passThrough(entry: ChannelEntry): Draft[] {
    const format = entry.type === 'opened' ? { format: ITEM_CHANNEL_FORMAT } : {};

    return [(cursor) => ({ ...entry, cursor, ...format })];
  }

  /** What an entry that ends a turn or a run does to the calls waiting and to the turn count. */
  #boundary(entry: ChannelEntry): Draft[] {
    const head = entry.type === 'event' ? eventTypeSchema.safeParse(entry.event) : undefined;
    const type = head?.success ? head.data.type : undefined;

    if (type === 'turn_end') this.#starts.endTurn();

    const endsRun = entry.type === 'run_started' || entry.type === 'closed' || type === 'done';
    const unsettled = endsRun ? this.#interruptAll(entry.at) : [];

    // A log from before `run_started` marks a run's end with `done` only, so each of them resets.
    if (endsRun) this.#starts.startRun();

    return unsettled;
  }
}
