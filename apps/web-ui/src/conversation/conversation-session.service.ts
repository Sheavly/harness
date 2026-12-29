import { watchTreeApprovals } from '@sheavly/client/approvals/watch-tree-approvals.helper';
import { attachChannels } from '@sheavly/client/attach/attach-channels.helper';
import type { AttachedEvent } from '@sheavly/client/attach/attach.types';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import { watchUsage } from '@sheavly/client/usage/watch-usage.helper';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { ApprovalId } from '@sheavly/protocol/approval/approval.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ChannelViewFeed, WebClient } from '../ports/ports.types.js';
import { FLUSH_DELAY_MS, NOT_STARTED_STATUS, PROBLEM_TEXT } from './conversation.constants.js';
import type { Scheduler, SessionStatus, TranscriptSummary } from './conversation.types.js';
import { MergedViewFeed } from './merged-view-feed.service.js';
import { TranscriptProjector } from './transcript-projector.service.js';

/**
 * The usage is the status bar's alone: a server that has none, or a stream that is lost, leaves the
 * bar empty and the conversation as it is. Anything that is not an error is a bug and goes on.
 */
function ignoreLostUsage(caughtError: unknown): void {
  if (!(caughtError instanceof Error)) throw caughtError;
}

/** The page's own timer, when a test gives none. */
const timerScheduler: Scheduler = (run) => {
  setTimeout(run, FLUSH_DELAY_MS);
};

/**
 * One conversation as the page holds it: the views feed a runtime reads, what the conversation is
 * doing (`status`), and the few things a user does to it (send, stop, close, dismiss a notice).
 * `start` reads the conversation from its beginning and follows it, so a page that reloads, or a
 * second tab, draws the same views from the same entries. It never throws: what goes wrong is a
 * phase of the status, and what the user asked for that did not go through is a fixed `problem`.
 */
export class ConversationSession {
  readonly feed: MergedViewFeed;
  readonly #client: WebClient;
  readonly #id: ConversationId;
  readonly #stop = new AbortController();
  readonly #projector: TranscriptProjector;
  readonly #listeners = new Set<() => void>();
  #status: SessionStatus = NOT_STARTED_STATUS;

  constructor(params: {
    client: WebClient;
    id: ConversationId;
    /** The views channel as a feed; its loss is told to the status. */
    channel: (onFailure: () => void) => ChannelViewFeed;
    schedule?: Scheduler;
  }) {
    this.#client = params.client;
    this.#id = params.id;
    this.feed = new MergedViewFeed(
      params.channel(() => {
        this.#change({ viewsLost: true });
      }),
    );
    this.#projector = new TranscriptProjector({
      sink: this.feed,
      schedule: params.schedule ?? timerScheduler,
      onSummary: (summary) => {
        this.#change(summary);
      },
    });
  }

  /** What the page draws around the views; the same object until something in it changes. */
  getStatus = (): SessionStatus => this.#status;

  /** Calls `listener` when the status changes; the returned function stops it. */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Reads the conversation from its start and follows it; resolves once it is live or has failed. */
  async start(): Promise<void> {
    try {
      await this.#open();
    } catch (caughtError) {
      this.#failed(caughtError);
    }
  }

  /**
   * Sends a prompt; it starts at once or waits in the conversation's queue behind the one that
   * runs. Resolves whether the server took it, so the prompt box keeps the text when it did not.
   */
  async send(text: string): Promise<boolean> {
    return this.#request({
      problem: PROBLEM_TEXT.send,
      run: () => this.#client.call('sendPrompt', { id: this.#id, body: { text } }),
    });
  }

  /** Stops the prompt that runs. */
  async stop(): Promise<void> {
    await this.#request({
      problem: PROBLEM_TEXT.stop,
      run: () => this.#client.send('stopPrompt', { id: this.#id }),
    });
  }

  /** Closes the conversation on the server: its prompts and processes stop and it is stored. */
  async close(): Promise<void> {
    await this.#request({
      problem: PROBLEM_TEXT.close,
      run: () => this.#client.send('closeConversation', { id: this.#id }),
    });
  }

  /**
   * Skips the approvals `ids`: the way to answer what the page had no room to draw, so a command
   * is never left waiting for a request nobody can see.
   */
  async skipApprovals(ids: readonly ApprovalId[]): Promise<void> {
    // allSettled: one refusal must not hide that the others went through.
    const results = await Promise.allSettled(
      ids.map((approval) =>
        this.#client.send('answerApproval', {
          id: this.#id,
          approval,
          body: { response: { decision: 'skip' } },
        }),
      ),
    );
    const failed = results.filter(({ status }) => status === 'rejected').length;

    if (failed === 0) {
      this.#change({ problem: undefined });

      return;
    }

    this.#change({
      problem: failed === ids.length ? PROBLEM_TEXT.skip : PROBLEM_TEXT.skipSome,
    });
  }

  /** Takes a notice away. */
  dismiss(viewKey: string): void {
    this.#projector.dismiss(viewKey);
  }

  /** Lets go of every connection and listener; the page calls it when it leaves the conversation. */
  dispose(): void {
    this.#stop.abort();
    this.#listeners.clear();
  }

  async #open(): Promise<void> {
    const { signal } = this.#stop;
    const attached = await attachChannels({ client: this.#client, id: this.#id, signal });

    for (const entry of attached.replay) this.#projector.takeEntry(entry);

    void this.#follow(attached.live);
    // Before the first prompt is sent: a command that needs approval waits for a UI that answers one.
    const approvals = await watchTreeApprovals({
      client: this.#client,
      id: this.#id,
      onApproval: () => undefined,
      signal,
    });

    approvals.ended.catch((caughtError: unknown) => {
      this.#failed(caughtError);
    });
    this.#followUsage();
    this.#change({ phase: 'live' });
  }

  /** The usage is the status bar's alone: a server without it leaves the bar empty, not the page broken. */
  #followUsage(): void {
    watchUsage({
      client: this.#client,
      id: this.#id,
      onChange: (usage) => {
        this.#projector.takeUsage(usage);
      },
      signal: this.#stop.signal,
    }).then((watched) => {
      watched.ended.catch(ignoreLostUsage);
    }, ignoreLostUsage);
  }

  async #follow(live: AsyncGenerator<AttachedEvent>): Promise<void> {
    try {
      for await (const event of live) {
        if (event.kind === 'entry') this.#projector.takeEntry(event);
        else if (event.kind === 'live') this.#projector.takeLive(event.frame);
        else if (event.frame.channel === TREE_CHANNEL_NAME && event.frame.reason === 'completed') {
          this.#change({ phase: 'ended' });
        }
      }

      if (!this.#stop.signal.aborted) this.#change({ phase: 'ended' });
    } catch (caughtError) {
      this.#failed(caughtError);
    }
  }

  async #request(params: { problem: string; run: () => Promise<unknown> }): Promise<boolean> {
    try {
      await params.run();
      this.#change({ problem: undefined });

      return true;
    } catch (caughtError) {
      // A refusal or a lost connection: the reason is the server's text, and the page says only
      // that it did not go through. Anything that is not an error is not this request's.
      if (!(caughtError instanceof Error)) throw caughtError;

      this.#change({ problem: params.problem });

      return false;
    }
  }

  /** A conversation that is not there (closed) has ended; any other failure is a lost connection. */
  #failed(error: unknown): void {
    if (this.#stop.signal.aborted) return;

    const gone = error instanceof RefusedError && error.code === 'not_found';

    this.#change({ phase: gone ? 'ended' : 'failed' });
  }

  #change(change: Partial<SessionStatus> | TranscriptSummary): void {
    // A conversation that ended stays ended: the closing of its channels is not a failure after it.
    const next = { ...this.#status, ...change };

    if (this.#status.phase === 'ended') next.phase = 'ended';

    const same = (Object.keys(next) as (keyof SessionStatus)[]).every(
      (key) => next[key] === this.#status[key],
    );

    if (same) return;

    this.#status = next;

    for (const listener of [...this.#listeners]) listener();
  }
}
