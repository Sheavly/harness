import { now } from '@sheavly/core/clock/clock.helper';
import type { ChangeLog } from '../changes/change-log.service.js';
import type { FailureLog } from '../failures/failure-log.service.js';
import type { StepOutputLog } from '../outputs/step-output-log.service.js';
import type { Item, ItemEvent, ItemId } from '@sheavly/protocol/item/item.types';
import type { ApprovalWaits } from './approval-waits.service.js';
import { callOf, toolResultEventOf } from './item-tool.utils.js';
import { MAX_TRACKED_ITEMS } from './render.constants.js';
import type { ItemSink, Look, ToolItem } from './render.types.js';
import { commandOf, shownTaskId, toolNameLine, toolTitle } from './render.utils.js';
import { plainTerminalText } from './terminal-text.utils.js';
import { drawToolResult } from './tool-result.helper.js';

type DeltaEvent = Extract<ItemEvent, { type: 'item_delta' }>;
type ToolStartedEvent = Extract<ItemEvent, { type: 'item_started'; kind: 'tool_call' }>;

/**
 * Draws a channel in the item form: what its items say as they happen (`ItemEvent`), to the
 * `Renderer`'s output through `sink`. It holds what only matters within a run: how much of each open
 * message was written, the tool items started and not completed, and how many tools each turn
 * started. A reader told only the stored items (a replay, a reopened chat) never sees a start or
 * a delta, so it draws everything from the completed item and no parallel line.
 */
export class ItemDrawing {
  readonly #look: Look;
  readonly #changes: ChangeLog;
  readonly #failures: FailureLog;
  readonly #outputs: StepOutputLog;
  readonly #waits: ApprovalWaits;
  readonly #sink: ItemSink;
  /** The UTF-16 code units of each open message already written. */
  readonly #drawn = new Map<ItemId, number>();
  /** The tool items started and not completed, so a start told again counts once. */
  readonly #started = new Set<ItemId>();
  /** The tool items started in each turn that has not ended. */
  readonly #startedInTurn = new Map<number, number>();
  /**
   * The items that completed, oldest first, so a frame told after one (a delta, a start told again
   * by a resume) is not drawn again. At most `MAX_TRACKED_ITEMS`, the oldest giving way.
   */
  readonly #done = new Set<ItemId>();

  constructor(params: {
    look: Look;
    changes: ChangeLog;
    failures: FailureLog;
    outputs: StepOutputLog;
    waits: ApprovalWaits;
    sink: ItemSink;
  }) {
    this.#waits = params.waits;
    this.#look = params.look;
    this.#changes = params.changes;
    this.#failures = params.failures;
    this.#outputs = params.outputs;
    this.#sink = params.sink;
  }

  /** One thing an item said. A reasoning item has nothing to draw: the `Renderer` counts it. */
  hear(event: ItemEvent): void {
    switch (event.type) {
      case 'item_started':
        if (event.kind === 'tool_call') this.#toolStarted(event);
        break;
      case 'item_delta':
        this.#delta(event);
        break;
      case 'item_completed':
        this.#completed(event.item);
        break;
    }
  }

  /** A turn ended: says so when more than one tool was started in it, and forgets its count. */
  turnEnded(turn: number): void {
    const started = this.#startedInTurn.get(turn) ?? 0;

    this.#startedInTurn.delete(turn);
    if (started > 1) this.#sink.activity(this.#look.parallel(started));
  }

  /** The run is over: what was open in it is not coming back. */
  forget(): void {
    this.#drawn.clear();
    this.#started.clear();
    this.#startedInTurn.clear();
    this.#done.clear();
  }

  /** Notes that item `id` completed, forgetting the oldest done item past the cap. */
  #finish(id: ItemId): void {
    this.#done.add(id);

    const [oldest] = this.#done;

    if (this.#done.size > MAX_TRACKED_ITEMS && oldest !== undefined) this.#done.delete(oldest);
  }

  /**
   * Writes what a delta adds past what was written. A delta that starts beyond it means text was
   * missed: nothing is written, and the completed item fills the gap.
   */
  #delta(event: DeltaEvent): void {
    // Told after its item completed (a reorder, a reconnect), or an item past what is tracked: the
    // completed item draws it.
    if (this.#done.has(event.itemId)) return;
    if (!this.#drawn.has(event.itemId) && this.#drawn.size >= MAX_TRACKED_ITEMS) return;

    const drawn = this.#drawn.get(event.itemId) ?? 0;

    if (event.offset > drawn) return;

    const fresh = event.text.slice(drawn - event.offset);

    if (fresh === '') return;
    this.#drawn.set(event.itemId, drawn + fresh.length);
    this.#sink.reply(plainTerminalText(fresh));
  }

  #completed(item: Item): void {
    // An item told complete twice (the same stored entry after a reconnect) is drawn once.
    if (this.#done.has(item.id)) return;
    if (item.kind === 'message') this.#messageCompleted(item);
    else if (item.kind === 'tool_call') this.#toolCompleted(item);

    this.#finish(item.id);
  }

  /** Writes the rest of the text: all of it when no delta was seen. */
  #messageCompleted(item: Extract<Item, { kind: 'message' }>): void {
    const drawn = this.#drawn.get(item.id) ?? 0;

    this.#drawn.delete(item.id);
    this.#sink.reply(plainTerminalText(item.text.slice(drawn)));
  }

  #toolStarted(event: ToolStartedEvent): void {
    // An item in progress is told again when a subscription starts: it runs once. One that has
    // completed is not started again by a late frame, and past the cap an item is drawn only when
    // it completes.
    if (this.#started.has(event.itemId) || this.#done.has(event.itemId)) return;
    if (this.#started.size >= MAX_TRACKED_ITEMS) return;
    this.#started.add(event.itemId);
    this.#startedInTurn.set(event.turn, (this.#startedInTurn.get(event.turn) ?? 0) + 1);
    this.#sink.startTool({
      // The item's own id: unique, where a provider's call id repeats across turns.
      id: event.itemId,
      // The model wrote it, and the status line prints it.
      description: toolTitle(event.description),
      startedAt: now(),
    });
  }

  /**
   * Draws the tool whole, in the order the tools settled: its title, then what it came to. The
   * title is written here for every look, since nothing held it at the start.
   */
  #toolCompleted(item: ToolItem): void {
    this.#started.delete(item.id);
    this.#sink.endTool(item.id);

    const { callId, task } = item;
    // A step that launched a sub-agent a row already waits for is that row, which says its task.
    const launched =
      task && callId !== undefined
        ? this.#sink.cards.launched({ callId, taskId: shownTaskId(task.info.id) })
        : undefined;

    if (launched !== undefined) {
      this.#sink.activity(launched);

      return;
    }

    this.#drawTool(item);
    // A sub-agent's start card that waited for this step, and found no task, is drawn after it.
    if (callId !== undefined) this.#sink.activity(this.#sink.cards.release(callId));
  }

  #drawTool(item: ToolItem): void {
    this.#sink.activity(
      this.#look.toolStarted({
        description: toolTitle(item.description),
        command: commandOf(callOf(item)),
      }),
    );

    if (item.task) {
      this.#sink.activity(
        this.#look.taskRunning({ label: '', id: shownTaskId(item.task.info.id) }),
      );
    } else if (item.omitted?.result === undefined) {
      this.#drawResult(item);
    } else {
      this.#sink.activity(
        this.#look.tooLarge({ tool: toolNameLine(item.name), eventType: 'tool_result' }),
      );
    }
  }

  #drawResult(item: ToolItem): void {
    const { lines, latest } = drawToolResult({
      event: toolResultEventOf(item),
      look: this.#look,
      // The title sits right above the result, so a result needs no label to tell it apart.
      label: '',
      changes: this.#changes,
      failures: this.#failures,
      outputs: this.#outputs,
      waits: this.#waits,
    });

    if (latest) this.#sink.latest(latest);
    for (const text of lines) this.#sink.activity(text);
  }
}
