import type { AttachedEntry } from '@sheavly/client/attach/attach.types';
import type { LiveFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import type { UsageView } from '@sheavly/protocol/usage/usage.types';
import type { Scheduler, TranscriptSummary, ViewSink } from './conversation.types.js';
import { presentUsageBar } from './usage-bar.utils.js';
import { TranscriptSlots } from './transcript-slots.service.js';
import { TreeViews } from './tree-views.service.js';

/**
 * Turns what a conversation says as it happens (the entries of its channels with the tree around
 * them, what an item says as it is told, its usage) into the views the runtime draws, through the
 * runtime's own presenters. Changes are only marked; one flush, scheduled once for however many
 * came before it, presents what was marked. A replay of hundreds of entries is therefore one pass,
 * and a reply that grows by a delta at a time presents its one view once for each flush.
 *
 * Order stamps place a view in the conversation: an entry carries its own, and what an item says as
 * it happens (which has none) takes the next number after the last seen, so it sorts after what
 * came before it.
 */
export class TranscriptProjector {
  readonly #sink: ViewSink;
  readonly #schedule: Scheduler;
  readonly #told: (summary: TranscriptSummary) => void;
  readonly #slots: TranscriptSlots;
  readonly #tree: TreeViews;
  #latestTree: TreeView = emptyTree();
  #treeStale = false;
  #usage: UsageView | undefined;
  #usageStale = false;
  #sequence = 0;
  #lastAt = 0;
  #pending = false;
  #summary: TranscriptSummary = { busy: false, leftOut: 0, queued: 0, approvals: [] };
  #queued = 0;
  /** A run of the main agent started and its `done` has not come: the one fact that says a prompt is in flight. */
  #running = false;

  constructor(params: {
    sink: ViewSink;
    schedule: Scheduler;
    onSummary: (summary: TranscriptSummary) => void;
  }) {
    this.#sink = params.sink;
    this.#schedule = params.schedule;
    this.#told = params.onSummary;
    this.#slots = new TranscriptSlots(params.sink);
    this.#tree = new TreeViews(params.sink);
  }

  /** One entry of a channel with the tree before and after it, in the order the client hands them on. */
  takeEntry(attached: AttachedEntry): void {
    const { entry, after } = attached;
    const place = this.#placeOf(entry);

    if (this.#tree.isNew(after)) {
      this.#latestTree = after;
      this.#treeStale = true;
    }

    if (
      entry.type === 'queue_changed' ||
      entry.type === 'prompt_started' ||
      entry.type === 'prompt_refused'
    ) {
      this.#queued = entry.queued.length;
    }

    switch (entry.type) {
      case 'run_started':
        this.#running = true;
        break;
      case 'event':
        if (entry.event.type === 'done') this.#running = false;
        break;
      case 'item':
        this.#slots.completeItem({ item: entry.item, ...place });
        break;
      case 'prompt_started':
        this.#slots.addPrompt({ messageId: entry.messageId, text: entry.text, ...place });
        break;
      case 'prompt_refused':
        this.#slots.addNotice({ notice: 'prompt-refused', about: entry.messageId, ...place });
        break;
      case 'storage_failed':
        this.#slots.addNotice({ notice: 'storage-failed', about: 'conversation', ...place });
        break;
      case 'server_restarted':
        this.#slots.addNotice({ notice: 'server-restarted', about: entry.cursor, ...place });
        break;
      default:
        break;
    }

    this.#flushLater();
  }

  /** What an item says as it happens: a reply or call that started, or text a reply grew by. */
  takeLive(frame: LiveFrame): void {
    const { event } = frame;
    const place = { order: this.#nextOrder(), at: this.#lastAt };

    if (event.type === 'item_delta') {
      this.#slots.growMessage({ id: event.itemId, offset: event.offset, text: event.text });
    } else if (event.kind === 'message') {
      this.#slots.startMessage({ id: event.itemId, ...place });
    } else if (event.kind === 'tool_call') {
      const { itemId: id, name, description, callId } = event;

      this.#slots.startTool({
        header: { id, name, description, ...(callId !== undefined && { callId }) },
        ...place,
      });
    }

    this.#flushLater();
  }

  /** The usage as it stands, for the status bar. */
  takeUsage(usage: UsageView): void {
    this.#usage = usage;
    this.#usageStale = true;
    this.#flushLater();
  }

  /** The user dismissed the notice drawn under `viewKey`. */
  dismiss(viewKey: string): void {
    this.#slots.dismiss({ viewKey, at: this.#lastAt });
  }

  /** Presents what was marked now: the scheduler's one call, and a test's. */
  flush(): void {
    this.#pending = false;

    if (this.#treeStale) {
      this.#treeStale = false;
      this.#tree.show({ tree: this.#latestTree, order: this.#sequence, at: this.#lastAt });
      this.#slots.bindNodes(this.#tree.nodeByCall);
    }

    this.#slots.flush();

    if (this.#usageStale && this.#usage) {
      this.#usageStale = false;

      const { summary, details } = presentUsageBar(this.#usage);

      this.#sink.place({ view: summary, order: this.#sequence, at: this.#lastAt });
      this.#sink.place({ view: details, order: this.#sequence, at: this.#lastAt });
    }

    this.#tellSummary();
  }

  #placeOf(entry: { order?: number | undefined; at: number }): { order: number; at: number } {
    const order = entry.order ?? this.#sequence + 1;

    this.#sequence = Math.max(this.#sequence, order);
    this.#lastAt = Math.max(this.#lastAt, entry.at);

    return { order, at: entry.at };
  }

  #nextOrder(): number {
    this.#sequence += 1;

    return this.#sequence;
  }

  #flushLater(): void {
    if (this.#pending) return;

    this.#pending = true;
    this.#schedule(() => {
      this.flush();
    });
  }

  #tellSummary(): void {
    const next = {
      busy: this.#running,
      leftOut: this.#slots.leftOut,
      queued: this.#queued,
      approvals: this.#tree.waiting,
    };

    const { busy, leftOut, queued, approvals } = this.#summary;

    if (
      next.busy === busy &&
      next.leftOut === leftOut &&
      next.queued === queued &&
      next.approvals === approvals
    ) {
      return;
    }

    this.#summary = next;
    this.#told(next);
  }
}
