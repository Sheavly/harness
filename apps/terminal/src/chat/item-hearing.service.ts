import type { ChatItem } from '../transcript/transcript.types.js';
import type { Renderer } from '../render/render.service.js';
import type { RunningTool, Write } from '../render/render.types.js';
import { CardPlacer } from './card-placer.service.js';
import type { HearingHooks } from './chat.types.js';
import { failedRunMessage, runStateOf } from './chat.utils.js';
import type { NodeTitles } from './node-titles.service.js';

/**
 * The step every transcript view shares: it takes the items of a feed in the order the feed told
 * them, lets the cards of sub-agents wait for the call that started them (`CardPlacer`), and draws
 * each item through the `Renderer`, so the same items are the same rows in the chat and in a
 * follower. What differs between them (a run starting or ending, the tree's notices of the queue)
 * is told to the `hooks`, and what the renderer shows of what is running is reported once per
 * change.
 */
export class ItemHearing {
  readonly #renderer: Renderer;
  readonly #write: Write;
  readonly #hooks: HearingHooks;
  readonly #placer = new CardPlacer();
  readonly #titles: NodeTitles | undefined;
  #reportedTools: readonly RunningTool[];
  #reportedThinking = false;

  /** `titles`, when given, keeps the title of every card heard (a follower keeps none). */
  constructor(params: {
    renderer: Renderer;
    write: Write;
    hooks: HearingHooks;
    titles?: NodeTitles;
  }) {
    this.#titles = params.titles;
    this.#renderer = params.renderer;
    this.#write = params.write;
    this.#hooks = params.hooks;
    this.#reportedTools = params.renderer.running;
  }

  /**
   * Draws one item of the feed, and what the placer lets go with it. The feed's items come once
   * each; a sub-agent's card is drawn where the agent called the tool that started it, which can
   * be a later item.
   */
  hear(item: ChatItem): void {
    // On arrival, not when drawn: the card is known to this terminal even while it waits for its call.
    this.#titles?.remember(item);

    for (const placed of this.#placer.place(item)) this.#hearPlaced(placed);
  }

  /** Draws the cards still held for a call, which a run's end shows no more is coming. */
  drawHeldCards(): void {
    for (const card of this.#placer.drain()) this.#renderer.item(card);
  }

  /** A run is over: its held cards are drawn, and no call that was running is shown as running. */
  finishRun(): void {
    this.drawHeldCards();
    // A stopped or failed run can end without the result of a call that was running.
    this.#renderer.clearRunning();
    this.reportLiveState();
  }

  /** Tells the hooks whether the model thinks and the running tools, for what changed since. */
  reportLiveState(): void {
    this.#reportThinking();
    this.#reportTools();
  }

  #reportThinking(): void {
    if (this.#renderer.thinking === this.#reportedThinking) return;
    this.#reportedThinking = this.#renderer.thinking;
    this.#hooks.onThinking(this.#reportedThinking);
  }

  #reportTools(): void {
    if (this.#renderer.running === this.#reportedTools) return;
    this.#reportedTools = this.#renderer.running;
    this.#hooks.onTools(this.#reportedTools);
  }

  /** Shows one item the placer let through, in the order it gave them. */
  #hearPlaced(item: ChatItem): void {
    switch (item.type) {
      case 'run_started':
        this.#hooks.onRunStart(item);
        break;
      case 'queue_changed':
      case 'prompt_started':
      case 'prompt_refused':
        this.#hooks.onNotice(item);
        break;
      case 'event':
        this.#hearEvent(item);
        break;
      // An item draws like an event and never starts or ends a run: `run_started` and `done` do.
      case 'item_event':
      case 'event_omitted':
      case 'agent':
      case 'extension_node':
      case 'storage_failed':
      case 'server_restarted':
      case 'extension_event':
        this.#renderer.item(item);
        this.reportLiveState();
        break;
    }
  }

  /** One loop event of the agent: its state, its drawing, and the run's end at `done`. */
  #hearEvent(item: Extract<ChatItem, { type: 'event' }>): void {
    const runState = runStateOf(item.event);

    if (runState) this.#hooks.onRunState(runState);
    this.#renderer.item(item);

    const message = failedRunMessage(item);

    if (message) this.#write(`  message ${message}\n`);
    this.reportLiveState();
    if (item.event.type === 'done') this.#hooks.onRunEnd(item.event.reason);
  }
}
