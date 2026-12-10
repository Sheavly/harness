import type { Renderer } from '../render/render.service.js';
import type { RunningTool, Write } from '../render/render.types.js';
import { defaultPalette } from '../theme/palette.utils.js';
import type { Palette } from '../theme/theme.types.js';
import { unknownPromptCommand } from './chat-prompt.helper.js';
import type { LinkFile } from '../changes/changes.types.js';
import type { ChatItem } from '../transcript/transcript.types.js';
import { describeCommand, describeLatest } from './chat-describe.helper.js';
import { CHAT_HELP, LINE_COLUMNS, STOP_SAID } from './chat.constants.js';
import type {
  ChatConversation,
  ChatRun,
  Describer,
  HearingHooks,
  Leave,
  PendingWork,
  RunState,
  TurnOutcome,
} from './chat.types.js';
import { parseChatInput } from './chat.utils.js';
import { ItemHearing } from './item-hearing.service.js';
import type { NodeTitles } from './node-titles.service.js';
import type { StopResult } from '../interrupt/interrupt.types.js';
import { describeFailure } from '../render/terminal-text.utils.js';
import { runEffortCommand, runModelCommand } from './chat-model.helper.js';
import { hearQueueNotice } from './chat-notice.helper.js';
import { EarlierCommand } from './earlier-command.service.js';
import { OwedMessages } from './owed-messages.service.js';
import { ChatAttachments } from './chat-attachments.service.js';
import type { ClipboardReader } from '../clipboard/clipboard-reader.service.js';

/**
 * The chat's logic, apart from how a person types to it or sees it: lines go in (`submit`), the
 * conversation's output comes out through `write`. The backend owns whether the conversation is
 * busy: a prompt is sent at once and the backend starts it or keeps it in its own queue, and
 * everything shown (the echo, the run's output, the queue, its end) comes from the transcript
 * feed's items through `hear`. A UI decides what a key does (Ctrl+C is `stop`) and what to show;
 * this only does it.
 *
 * The chat's commands (`/help`, `/model`, `/attach`, `/paste`, `/attachments`, `/detach`, `/stop`, `/exit`,
 * `/close`) and skills (`/<name>`) are read here, so every
 * UI that has a text box treats them the same.
 */
export class ChatSession {
  readonly #conversation: ChatConversation;
  readonly #write: Write;
  readonly #onQueue: (queue: readonly string[]) => void;
  readonly #onBusy: (busy: boolean) => void;
  readonly #onSend: (text: string) => void;
  readonly #onTurnEnd: (outcome: TurnOutcome) => void;
  readonly #onReplyComplete: () => void;
  readonly #onExit: (leave: Leave) => void;
  readonly #describer: Describer;
  /** The files staged for the next message. */
  readonly #attachments: ChatAttachments;
  /** Draws the feed's items, as every view of a transcript does. */
  readonly #hearing: ItemHearing;
  /** The lines the backend accepted from this chat and has not finished with. */
  readonly #owed = new OwedMessages();
  /** What the UI was last told, so `onBusy` fires on a change only. */
  #reportedBusy = false;
  /** From the main run's start on the feed to its `done`. */
  #run: ChatRun | undefined;
  /** The backend's queue, as its newest notice (or the read at start) said. */
  #queued: readonly string[] = [];
  /** Lines typed and not yet handled; they are handled one at a time, in the order typed. */
  #handling = 0;
  #work: Promise<void> = Promise.resolve();
  #idleWaiters: (() => void)[] = [];
  #ended = false;
  #dropping: Promise<void> | undefined;
  /** `/earlier`: what a replay of a cut history can still load, which the replay offers it. */
  readonly earlier: EarlierCommand;

  constructor(params: {
    conversation: ChatConversation;
    renderer: Renderer;
    write: Write;
    /** Told whenever the backend's queue of waiting lines changes. */
    onQueue?: (queue: readonly string[]) => void;
    /** Told when a main run starts, the user's or the backend's own, and when it ends. */
    onBusy?: (busy: boolean) => void;
    /** Told when the backend starts a line the user sent (not when it is queued), to show it. */
    onSend?: (text: string) => void;
    /** Told when the user's line has run to its end, after all its output was written. */
    onTurnEnd?: (outcome: TurnOutcome) => void;
    /** After all output, only for a backend-confirmed completed prompt, never errors or stops. */
    onReplyComplete?: () => void;
    /** Makes a file path in what `/changes` prints a link; a path as it is if none. */
    linkFile?: LinkFile;
    /** Told whenever the set of tools running changes, so a UI can show what it waits on. */
    onTools?: (tools: readonly RunningTool[]) => void;
    /** Told when the main session's model starts or stops signalling reasoning. */
    onThinking?: (thinking: boolean) => void;
    /**
     * Told when the main run says it works, or is held open waiting on this many grouped tasks
     * (0 when only ungrouped tasks or services remain).
     */
    onRunState?: (state: RunState) => void;
    /** Told once, when the user asked to leave: `/exit` and `/quit` detach, `/close` ends it. */
    onExit: (leave: Leave) => void;
    /** The terminal's width now, which a diff is cut to; a plain line terminal has none. */
    columns?: () => number;
    /** The colours of what `/changes` and `/errors` print; the default theme's if none. */
    palette?: Palette;
    /** The folder `/attach` reads relative paths from: the terminal's own unless a test says. */
    cwd?: string;
    /** What `/paste` reads and the clock it names an image by: this session's own unless a test says. */
    attachments?: { clipboard?: ClipboardReader; now?: () => number };
    /** Keeps the title of each card the session draws, for a UI that labels a view with it. */
    nodeTitles?: NodeTitles;
  }) {
    this.#conversation = params.conversation;
    this.#attachments = new ChatAttachments({
      conversation: params.conversation,
      cwd: params.cwd ?? process.cwd(),
      ...params.attachments,
    });
    this.#write = params.write;
    this.earlier = new EarlierCommand(params.renderer);
    this.#onQueue = params.onQueue ?? (() => undefined);
    this.#onBusy = params.onBusy ?? (() => undefined);
    this.#onSend = params.onSend ?? (() => undefined);
    this.#onTurnEnd = params.onTurnEnd ?? (() => undefined);
    this.#onReplyComplete = params.onReplyComplete ?? (() => undefined);
    this.#hearing = new ItemHearing({
      renderer: params.renderer,
      write: params.write,
      ...(params.nodeTitles && { titles: params.nodeTitles }),
      hooks: {
        onRunStart: (start) => this.#startRun(start),
        onRunEnd: (outcome) => this.#endRun(outcome),
        onNotice: (notice) => this.#hearNotice(notice),
        onRunState: params.onRunState ?? (() => undefined),
        onThinking: params.onThinking ?? (() => undefined),
        onTools: params.onTools ?? (() => undefined),
      },
    });
    this.#onExit = params.onExit;
    this.#describer = {
      renderer: params.renderer,
      palette: params.palette ?? defaultPalette,
      columns: params.columns ?? (() => LINE_COLUMNS),
      linkFile: params.linkFile ?? ((path) => path),
    };
  }

  /** The lines waiting in the backend's queue, oldest first, as its notices last said. */
  get queued(): readonly string[] {
    return this.#queued;
  }

  /** The work that goes on if the chat detaches now: a run going, and the lines waiting. */
  get pending(): PendingWork {
    return { running: this.#run !== undefined, queued: this.#queued.length };
  }

  /**
   * Handles a line after the ones typed before it: a chat command runs here at once, even while a
   * run goes; a prompt is sent to the backend, which starts it or queues it.
   */
  submit(line: string): void {
    if (this.#ended) return;
    this.#handling += 1;
    this.#work = this.#work.then(async () => {
      try {
        await this.#handle(line);
      } finally {
        this.#handling -= 1;
        this.#settle();
      }
    });
  }

  /** What `/changes <target>` says: the files changed in this chat, or the diffs `target` names. */
  describeChanges(target?: string): string {
    return describeCommand({ from: this.#describer, kind: 'changes', target });
  }

  /** What `/errors <target>` says: the failed steps with more to say, or the one `target` names. */
  describeFailures(target?: string): string {
    return describeCommand({ from: this.#describer, kind: 'errors', target });
  }

  /** The newest collapsed line's whole text, for a key that expands it. */
  describeLatest(): string {
    return describeLatest(this.#describer);
  }

  /** Resolves when every line typed so far has been handled; a run one started may still go. */
  handled(): Promise<void> {
    return this.#work;
  }

  /**
   * Resolves when no line typed is still being handled, no main run goes, and every line the
   * backend accepted from this chat has run, been refused or been taken out of the queue.
   */
  idle(): Promise<void> {
    return new Promise((resolve) => {
      this.#idleWaiters.push(resolve);
      this.#settle();
    });
  }

  /**
   * Stops the main run going, the user's or the backend's own; its history stays valid, and an
   * upload in flight (`/paste`, `/attach`) is cancelled with it. Lines waiting stay in the
   * backend's queue and run after it: stopping a prompt is not leaving. This is what Ctrl+C does
   * while a run goes and what `/stop` does.
   */
  stop(): StopResult {
    const run = this.#run;
    const cancelled = this.#attachments.cancelUploads();

    if (!run) return cancelled ? 'stopped' : 'idle';
    if (run.stopAsked) return 'stopping';
    run.stopAsked = true;
    this.#conversation
      .stop()
      .catch((caughtError: unknown) =>
        this.#print(`✗ Could not stop the run: ${describeFailure(caughtError)}`),
      );

    return 'stopped';
  }

  /**
   * Shows the lines the backend kept from an earlier run, read at start: they wait without
   * running until the user sends the next line, as reopening never sends pending input.
   */
  restoreQueued(lines: readonly string[]): void {
    this.#queued = [...lines];
    this.#onQueue(this.#queued);
  }

  /** Drops the backend's waiting lines, which a user who closes the conversation does not want sent; once. */
  dropQueued(): Promise<void> {
    this.#dropping ??= this.#conversation
      .setQueue([])
      .catch((caughtError: unknown) =>
        this.#print(`✗ Could not drop the queued lines: ${describeFailure(caughtError)}`),
      );

    return this.#dropping;
  }

  /**
   * Shows one item of the transcript feed and follows the main run's start and end, the backend's
   * queue, what is owed and the live state (tools, thinking, run state) from it. The feed's items
   * come once each; a sub-agent's card is drawn where the main agent called the tool that started
   * it, which can be a later item.
   */
  hear(item: ChatItem): void {
    this.#hearing.hear(item);
    this.#settle();
  }

  /** The feed is lost for good: a run still going ended without its `done`, so it failed. */
  lostFeed(caughtError: unknown): void {
    this.#print(`✗ lost the live feed: ${describeFailure(caughtError)}`);
    this.#hearing.drawHeldCards();
    if (this.#run) this.#endRun('failed');
    // Nothing more will be heard, so nothing the backend owes can arrive.
    this.#owed.clear();
    this.#settle();
  }

  /**
   * A replayed run whose channel closed with no `done` was cut off (the server died): it ended
   * failed, as a run does that did not finish. No notice, the connection is fine; none when no
   * run goes.
   */
  endLostRun(): void {
    if (this.#run) this.#endRun('failed');
    this.#settle();
  }

  async #handle(line: string): Promise<void> {
    // A line typed after `/exit` or `/close` is not handled.
    if (this.#ended) return;

    const parsed = parseChatInput(line);

    switch (parsed.kind) {
      case 'exit':
        this.#ended = true;
        this.#onExit('detach');
        break;
      case 'close':
        this.#ended = true;
        await this.dropQueued();
        this.#onExit('close');
        break;
      case 'stop':
        this.#print(STOP_SAID[this.stop()]);
        break;
      case 'help':
        this.#print(CHAT_HELP);
        break;
      case 'usage':
        this.#print(`${parsed.message} /help lists the commands.`);
        break;
      case 'changes':
      case 'errors':
      case 'output':
        this.#print(
          describeCommand({ from: this.#describer, kind: parsed.kind, target: parsed.target }),
        );
        break;
      case 'earlier':
        await this.#printCommand(() => this.earlier.run(this.#run !== undefined));
        break;
      case 'model':
        await this.#printCommand(() => this.#modelCommand(parsed.name));
        break;
      case 'attach':
      case 'paste':
      case 'attachments':
      case 'detach':
        await this.#printCommand(() => this.#attachments.run(parsed));
        break;
      case 'effort':
        await this.#printCommand(() =>
          runEffortCommand({ conversation: this.#conversation, typed: parsed.name }),
        );
        break;
      case 'prompt':
        await this.#printCommand(() => this.#sendPrompt(parsed.text));
        break;
      case 'empty':
        break;
    }
  }

  #print(text: string): void {
    this.#write(`${text}\n`);
  }

  async #printCommand(run: () => Promise<string | undefined>): Promise<void> {
    try {
      const said = await run();

      if (said !== undefined) this.#print(said);
    } catch (caughtError) {
      this.#print(`✗ ${describeFailure(caughtError)}`);
    }
  }

  /**
   * Sends a message, which runs any skills it mentions (`/<name>` anywhere in it); one it starts
   * with that no skill has is an unknown command, reported instead of sent. What it does is heard
   * on the feed, and the line is owed until it does; what is returned is printed.
   */
  async #sendPrompt(text: string): Promise<string | undefined> {
    const unknown = await unknownPromptCommand({ text, conversation: this.#conversation });

    if (unknown) return `Unknown command /${unknown}; /help lists them.`;

    // Whether the backend starts the line or queues it, it takes these staged files with it; a
    // file staged while the send is in flight is for the next line, so only these are cleared.
    const sent = this.#attachments.takeSent();
    const { messageId } = await this.#conversation.submit(text, sent.inputs);

    this.#attachments.clearSent({ sent, messageId });
    this.#owed.owe(messageId);

    return undefined;
  }

  /** `/model`, and after a switch the warning for staged images the new model cannot see. */
  async #modelCommand(typed: string | undefined): Promise<string> {
    const said = await runModelCommand({ conversation: this.#conversation, typed });

    if (typed === undefined) return said;

    const warning = await this.#attachments.warnAfterSwitch();

    return warning ? `${said}\n${warning}` : said;
  }

  /** The tree's notices of the backend's queue: what waits, and what was refused. */
  #hearNotice(item: Parameters<HearingHooks['onNotice']>[0]): void {
    hearQueueNotice({
      item,
      owed: this.#owed,
      attachments: this.#attachments,
      showQueue: (queued) => this.restoreQueued(queued),
      print: (text) => this.#print(text),
    });
  }

  /**
   * A run's start: a prompt's is the user's line, echoed now, and a wake's the backend's own. A
   * run still going has lost its `done`, so it ended failed before this one starts.
   */
  #startRun(start: Extract<ChatItem, { type: 'run_started' }>): void {
    if (this.#run) this.#endRun('failed');
    this.#run = { cause: start.cause, messageId: start.messageId, stopAsked: false };
    if (start.cause === 'prompt' && start.text !== undefined) this.#onSend(start.text);
    this.#reportBusy();
  }

  /**
   * The main run's end: a prompt's run ends its turn, and a completed one that was not stopped is
   * a reply. Its line is paid; a wake's `done` pays nothing, its message being an earlier prompt's.
   */
  #endRun(outcome: TurnOutcome): void {
    const run = this.#run;

    this.#run = undefined;
    this.#hearing.finishRun();

    if (run?.cause === 'prompt') {
      this.#owed.settle(run.messageId);
      this.#write('\n');
      if (outcome === 'completed' && !run.stopAsked) this.#onReplyComplete();
      this.#onTurnEnd(outcome);
    }

    this.#reportBusy();
  }

  /** Resolves the `idle` waiters once nothing is handled, runs, or is owed by the backend. */
  #settle(): void {
    if (this.#handling > 0 || this.#run || !this.#owed.none) return;

    for (const resolve of this.#idleWaiters.splice(0)) resolve();
  }

  /** Tells the UI whether a main run goes, once per change. */
  #reportBusy(): void {
    const busy = this.#run !== undefined;

    if (busy === this.#reportedBusy) return;
    this.#reportedBusy = busy;
    this.#onBusy(busy);
  }
}
