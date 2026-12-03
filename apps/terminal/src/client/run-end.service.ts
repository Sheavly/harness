import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { RunOutcome } from '@sheavly/protocol/session/session.types';
import { CHANNEL_CLOSED_BEFORE_DONE } from './client.constants.js';
import type { RunEnded } from './client.types.js';

/**
 * Tells how the runs of the agents' channels end, from the entries they carry: a run starts with
 * `run_started` and ends with its `done`, whichever way it ended: a failed run says why in a
 * `run_failed` just before its one `done`. A run that answers a prompt is found by the user message
 * it answers (`messageId`), so entries heard before the prompt was sent are not missed. Feed it
 * every entry of the conversation in the order they arrive; it reads only an agent's channel.
 */
export class RunEndWatch {
  /** The prompt each channel's run answers now; none for a run that delivers background work. */
  readonly #answering = new Map<string, MessageId | undefined>();
  readonly #failures = new Map<string, string>();
  readonly #ended = new Map<MessageId, RunEnded>();
  readonly #waiting = new Map<MessageId, { node: string; settle: (ended: RunEnded) => void }>();
  readonly #last = new Map<string, RunOutcome>();
  readonly #closed = new Set<string>();

  /** Reads one entry of any channel. */
  hear(entry: AttachedSource): void {
    // Nothing is written to a channel after its `closed`, so a run it still held open (no `done`
    // before it: the agent was lost) can no longer end by itself.
    if (entry.type === 'closed' && entry.channel !== TREE_CHANNEL_NAME) {
      this.#closed.add(entry.channel);

      for (const [messageId, { node }] of this.#waiting) {
        if (node === entry.channel) this.#endWithoutDone({ messageId });
      }

      return;
    }

    if (entry.type === 'run_started') {
      this.#answering.set(entry.channel, entry.cause === 'prompt' ? entry.messageId : undefined);
      this.#failures.delete(entry.channel);

      return;
    }

    if (entry.type !== 'event') return;

    if (entry.event.type === 'run_failed') {
      this.#failures.set(entry.channel, entry.event.error);
    } else if (entry.event.type === 'done') {
      this.#last.set(entry.channel, entry.event.reason);
      this.#end({
        channel: entry.channel,
        ended: { outcome: entry.event.reason, error: this.#failures.get(entry.channel) },
      });
    }
  }

  /** How the last run of `channel` that said it ended did, if one did. */
  lastOutcome(channel: string): RunOutcome | undefined {
    return this.#last.get(channel);
  }

  /**
   * Resolves with how the run that answers `messageId` ended: at once if it already has. Resolves
   * with nothing when `signal` aborts first, so the caller decides what leaving means. When
   * `node`'s channel (the agent that carries the run) closes before the run's `done`, whether the
   * run had started or still waited in the queue, it resolves as a failed run that says so.
   */
  ended(params: {
    messageId: MessageId;
    node: string;
    signal: AbortSignal;
  }): Promise<RunEnded | undefined> {
    const { messageId, node, signal } = params;
    const known = this.#ended.get(messageId);

    if (known) return Promise.resolve(known);

    if (this.#closed.has(node)) return Promise.resolve(this.#endWithoutDone({ messageId }));

    if (signal.aborted) return Promise.resolve(undefined);

    const waiting = Promise.withResolvers<RunEnded | undefined>();
    const leave = () => waiting.resolve(undefined);

    signal.addEventListener('abort', leave, { once: true });
    this.#waiting.set(messageId, {
      node,
      settle: (ended) => {
        signal.removeEventListener('abort', leave);
        waiting.resolve(ended);
      },
    });

    return waiting.promise;
  }

  /** Ends the run answering `messageId` as failed, its channel having closed without a `done`. */
  #endWithoutDone(params: { messageId: MessageId }): RunEnded {
    const { messageId } = params;
    const ended: RunEnded = { outcome: 'failed', error: CHANNEL_CLOSED_BEFORE_DONE };

    this.#ended.set(messageId, ended);
    this.#waiting.get(messageId)?.settle(ended);
    this.#waiting.delete(messageId);

    return ended;
  }

  /** Ends the run `channel` is answering, once: its `done` after a `run_failed` is not a new end. */
  #end(params: { channel: string; ended: RunEnded }): void {
    const { channel, ended } = params;
    const messageId = this.#answering.get(channel);

    if (messageId === undefined || this.#ended.has(messageId)) return;

    this.#ended.set(messageId, ended);
    this.#waiting.get(messageId)?.settle(ended);
    this.#waiting.delete(messageId);
  }
}
