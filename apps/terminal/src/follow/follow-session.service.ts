import type { RunStartCause } from '@sheavly/protocol/channel/channel.types';
import { ItemHearing } from '../chat/item-hearing.service.js';
import type { TurnOutcome } from '../chat/chat.types.js';
import type { ChatItem } from '../transcript/transcript.types.js';
import type { Renderer } from '../render/render.service.js';
import type { Write } from '../render/render.types.js';
import type { FollowHooks } from './follow.types.js';

/**
 * What a follower hears of one sub-agent: the items of its channel and the cards of its own
 * sub-agents, drawn through the same `ItemHearing` as the chat's, so the same items are the same
 * rows. The agent's task, the `run_started` of cause `prompt` its channel begins with, is shown as
 * the user's message, as the chat shows the main agent's. It decides nothing about the
 * conversation and sends nothing to it.
 */
export class FollowSession {
  readonly #write: Write;
  readonly #hooks: FollowHooks;
  readonly #hearing: ItemHearing;
  /** Why the run going began, from its start to its `done`. */
  #run: RunStartCause | undefined;
  #lost = false;
  #ended = false;

  constructor(params: { renderer: Renderer; write: Write; hooks: FollowHooks }) {
    const { renderer, write, hooks } = params;

    this.#write = write;
    this.#hooks = hooks;
    this.#hearing = new ItemHearing({
      renderer,
      write,
      hooks: {
        onRunStart: (start) => this.#startRun(start),
        onRunEnd: (outcome) => this.#endRun(outcome),
        // The conversation's queue is the chat's: a follower is never told of it.
        onNotice: () => undefined,
        onRunState: () => undefined,
        onThinking: (thinking) => hooks.onStatus({ thinking }),
        onTools: (tools) => hooks.onStatus({ tools }),
      },
    });
  }

  /** Whether the agent's channel was lost, as opposed to ended: the agent's end is not a loss. */
  get lost(): boolean {
    return this.#lost;
  }

  /** Whether the agent ended cleanly: after that, a feed that is lost changes nothing. */
  get hasEnded(): boolean {
    return this.#ended;
  }

  /** Draws one item, in the order the feed told it. */
  hear(item: ChatItem): void {
    this.#hearing.hear(item);
  }

  /**
   * The agent's channel ended with `closed`, in `state`: a run still going ended without its
   * `done`, so it failed; the cards held for a call are drawn, and the end is said.
   */
  ended(state: string): void {
    this.#ended = true;
    if (this.#run !== undefined) this.#endRun('failed');
    this.#hearing.finishRun();
    this.#hooks.onAgentEnd();
    this.#hooks.onNotice(`sub-agent ended: ${state}`);
  }

  /**
   * The feed is lost for good: nothing more will come, so a run going ended failed. After the
   * agent ended it is nothing: the screen already says it ended.
   */
  lostFeed(reason: string): void {
    if (this.#ended) return;
    this.#lost = true;
    if (this.#run !== undefined) this.#endRun('failed');
    this.#hearing.finishRun();
    this.#hooks.onNotice(`✗ lost the live feed: ${reason}`);
  }

  /** A run's start: a prompt's is the task or the message sent, shown as the user's message. */
  #startRun(start: Extract<ChatItem, { type: 'run_started' }>): void {
    if (this.#run !== undefined) this.#endRun('failed');
    this.#run = start.cause;
    if (start.cause === 'prompt' && start.text !== undefined) this.#hooks.onEcho(start.text);
  }

  /** A run's end: the cards it held are drawn, and a prompt's run closes its turn. */
  #endRun(outcome: TurnOutcome): void {
    const cause = this.#run;

    this.#run = undefined;
    this.#hearing.finishRun();

    if (cause !== 'prompt') {
      if (cause !== undefined) this.#hooks.onWakeEnd();

      return;
    }

    this.#write('\n');
    this.#hooks.onTurnEnd(outcome);
  }
}
