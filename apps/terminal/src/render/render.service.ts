import { now } from '@sheavly/core/clock/clock.helper';
import { plainTerminalText } from './terminal-text.utils.js';
import { ChangeLog } from '../changes/change-log.service.js';
import type { ChatItem } from '../transcript/transcript.types.js';
import { FailureLog } from '../failures/failure-log.service.js';
import { StepOutputLog } from '../outputs/step-output-log.service.js';
import { ApprovalWaits } from './approval-waits.service.js';
import { extensionEventFields, extensionNodeRow } from './extension-node.utils.js';
import { ItemDrawing } from './item-drawing.service.js';
import { logLook } from './log-look.utils.js';
import type { ModelNames } from './model-names.service.js';
import type { Expandable, Look, ReplySink, RunningTool, Section, Write } from './render.types.js';
import { noticeLine } from './notice-line.utils.js';
import {
  commandOf,
  shownTaskId,
  terminalConnection,
  toolNameLine,
  toolTitle,
} from './render.utils.js';
import { taskCompletedLine } from './task-completed.utils.js';
import { restartText } from './restart-notice.utils.js';
import { SubAgentRows } from './sub-agent-rows.service.js';
import { drawToolResult } from './tool-result.helper.js';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import type { CallId } from '@sheavly/protocol/message/message.types';

type EventOf<T extends EntryEvent['type']> = Extract<EntryEvent, { type: T }>;

/**
 * The terminal front end of the chat, the demo and the workbook: one line (or block) per event of
 * the main session and per sub-agent update, from the backend's stream, written to `write`.
 * It says the run waits only when `run_state` says it is held on grouped tasks. Kept stateful
 * only for the current tool batch size, the titles it holds back until their result (when the
 * look pairs steps), the reasoning count, the tools running now (`running`), and the file changes
 * and failures it has seen (`changes`, `failures`, whatever the look shows of them).
 */
export class Renderer {
  /** Every file change printed so far, for a screen to show in full when asked. */
  readonly changes = new ChangeLog();
  /** Every failed step that had more to say than its line, for a screen to show in full. */
  readonly failures = new FailureLog();
  /** Every command's or search's output the preview left lines out of, for a screen to show in full. */
  readonly outputs = new StepOutputLog();
  /** How long the user took to answer each call's approval, which a step's time leaves out. */
  readonly approvalWaits = new ApprovalWaits();
  #latest: Expandable | undefined;
  // Replaced, never changed in place, so a caller sees a change by the array not being the same.
  #running: readonly RunningTool[] = [];
  #batchSize = 0;
  /** Titles not written yet, in call order: a look that pairs steps writes each with its result. */
  #held: { id: CallId; text: string }[] = [];
  #reasoningItems = 0;
  #thinking = false;
  #last: Section | undefined;
  #lineOpen = false;
  /** Draws a channel in the item form: its items, as they happen. */
  readonly #items: ItemDrawing;
  /** The cards of sub-agents, and the ends of their tasks: two rows each in a look that has them. */
  readonly #agents: SubAgentRows;

  /**
   * `look` is how it reads: the complete plain log by default, or `chatLook` for a person.
   * `reply` is where the model's text goes; by default it is written like everything else.
   */
  constructor(
    private readonly write: Write,
    private readonly look: Look = logLook,
    private readonly reply: ReplySink = { write, end: () => undefined },
    /** The names of the models a sub-agent's card says; none, and a card says no model. */
    names?: ModelNames,
  ) {
    this.#agents = new SubAgentRows(look, names);
    this.#items = new ItemDrawing({
      look,
      changes: this.changes,
      failures: this.failures,
      outputs: this.outputs,
      waits: this.approvalWaits,
      sink: {
        reply: (text) => this.#reply(text),
        activity: (text) => this.#activity(text),
        startTool: (tool) => (this.#running = [...this.#running, tool]),
        endTool: (id) => this.#endRunningTool(id),
        latest: (expandable) => (this.#latest = expandable),
        cards: this.#agents,
      },
    });
  }

  /** Which of the collapsed lines printed last is the newest, for Ctrl+O to expand. */
  get latestExpandable(): Expandable | undefined {
    return this.#latest;
  }

  /**
   * The tool calls that have started and not returned, oldest first. The array is replaced on
   * every change, so a caller that kept the last one knows by identity whether it changed.
   */
  get running(): readonly RunningTool[] {
    return this.#running;
  }

  /** Whether the main session's model is reasoning now, as its provider signalled it. */
  get thinking(): boolean {
    return this.#thinking;
  }

  /**
   * Forgets the running tools and any signalled reasoning, for a prompt that ended without its
   * `done` (a failure, a stop).
   * A title still held is written without a result, so what was running is not lost.
   */
  clearRunning(): void {
    this.#thinking = false;
    if (this.#running.length > 0) this.#running = [];
    this.#items.forget();
    this.#showHeldSteps();
    this.#activity(this.#agents.flush());
  }

  /**
   * One item of the transcript feed: the main agent's events, an event too large to store, the
   * conversation's notices, and a sub-agent's card. The items of a channel in the item form (`item_event`) draw the same lines, a tool when it
   * completes, in the order the tools settled.
   */
  item(item: ChatItem): void {
    switch (item.type) {
      case 'event':
        this.event(item.event);
        break;
      case 'item_event':
        this.#itemEvent(item.event);
        break;
      case 'event_omitted':
        this.#omitted(item);
        break;
      case 'agent':
        this.#activity(this.#agents.card(item));
        break;
      case 'extension_node':
        this.#activity(this.look.extensionNode(extensionNodeRow(item.node)));
        break;
      case 'storage_failed':
        this.#storageFailed(item.error);
        break;
      case 'extension_event':
        this.#extensionEvent(item);
        break;
      case 'server_restarted':
        this.#activity(this.look.serverRestarted(restartText(item)));
        break;
      case 'run_started':
      case 'queue_changed':
      case 'prompt_started':
      case 'prompt_refused':
        // Drawn by nothing here: the chat's session reads them (a run's start and echo, the
        // queue, a refused line) and shows them itself.
        break;
    }
  }

  /** One loop event of the main session. */
  event(event: EntryEvent): void {
    switch (event.type) {
      case 'run_state':
        if (event.state === 'waiting' && event.groupedTasks > 0) {
          this.#activity(this.look.awaitingTasks(event.groupedTasks));
        }

        break;
      case 'usage':
      case 'harness_notice':
        // Not transcript output: usage feeds the status line, and a persistent notice (a finished
        // task, a sub-agent's report) is already drawn by `task_completed` and the agent cards.
        break;
      case 'text_delta':
        this.#reply(plainTerminalText(event.text));
        break;
      case 'reasoning':
        this.#reasoningItems++; // opaque; resent to the model automatically
        break;
      case 'reasoning_activity':
        this.#thinking = event.active; // content-free; shown only by the live indicator
        break;
      case 'model_connection':
        this.#activity(this.look.modelConnection(terminalConnection(event.connection)));
        break;

      case 'tool_call_started': {
        // The title enters the renderer here, escaped once: the running list and the step read it.
        const description = toolTitle(event.description);

        this.#running = [...this.#running, { id: event.call.id, description, startedAt: now() }];
        // Already running; its result is shown after the model's turn.
        this.#startStep({ id: event.call.id, description, command: commandOf(event.call) });
        break;
      }

      case 'tool_batch':
        this.#batchSize = event.calls.length;
        if (this.#batchSize > 1) this.#activity(this.look.parallel(this.#batchSize));
        // A lone call has nothing to be mixed up with, so its title shows now. That is once the
        // model has stopped streaming (the batch is only known then), not when the call started:
        // text the model streams after a call is written before its title.
        else this.#showHeldSteps();
        break;
      case 'tool_result':
        this.#running = this.#running.filter(({ id }) => id !== event.call.id);
        this.#showHeldSteps(event.call.id);
        this.#toolResult(event);
        this.#activity(this.#agents.release(event.call.id));
        break;
      case 'task_running':
        this.#taskRunning(event);
        break;
      case 'task_completed':
        this.#taskCompleted(event);
        break;
      case 'message_received':
      case 'context_added':
      case 'model_input_changed':
      case 'summary_started':
      case 'summary_done':
      case 'summary_failed':
      case 'hook_failed':
        this.#activity(noticeLine({ look: this.look, event }));
        break;
      case 'turn_end':
        this.#activity(noticeLine({ look: this.look, event }));
        // Only a reader of the item form has counted the turn's tools: the events never did.
        this.#items.turnEnded(event.turn);
        break;
      case 'run_failed':
        this.clearRunning();
        this.#activity(this.look.runFailed(plainTerminalText(event.error)));
        // A failed run has no `done`, so this is where its prompt ends.
        this.reply.end();
        this.#endPrompt();
        break;
      case 'storage_failed':
        this.#storageFailed(event.error);
        break;
      case 'extension_event':
        this.#extensionEvent(event);
        break;
      case 'done':
        this.#done(event);
        break;
    }
  }

  /** An event the backend could not store: the tool step it was the result of is over. */
  #omitted(item: Extract<ChatItem, { type: 'event_omitted' }>): void {
    const { call, eventType } = item;

    if (call) {
      this.#endRunningTool(call.id);
      this.#showHeldSteps(call.id);
    }

    // Only a result is "the result of" a tool: a call that started or became a task is an event
    // of its own type, whose name the stub names too.
    this.#activity(
      this.look.tooLarge({
        tool: call && eventType === 'tool_result' ? toolNameLine(call.name) : undefined,
        eventType: plainTerminalText(eventType),
      }),
    );
  }

  /** What an item said: a reasoning item is counted for the `done` line, the rest is drawn. */
  #itemEvent(event: ItemEvent): void {
    if (event.type === 'item_completed' && event.item.kind === 'reasoning') {
      this.#reasoningItems++;
    } else {
      this.#items.hear(event);
    }
  }

  /** Drops the running tool `id`, if it runs, keeping the same list when it does not. */
  #endRunningTool(id: RunningTool['id']): void {
    if (this.#running.some((tool) => tool.id === id)) {
      this.#running = this.#running.filter((tool) => tool.id !== id);
    }
  }

  /** Not the end of a run: the prompt carries on, and only the next one is refused. */
  #storageFailed(error: string): void {
    this.#activity(this.look.storageFailed(plainTerminalText(error)));
  }

  /**
   * The fallback only, never `data`, and never a switch on `kind`: a kind this terminal does not
   * know still shows its text. One line, so it cannot imitate other output.
   */
  #extensionEvent(params: { extension: string; text: string }): void {
    this.#activity(this.look.extensionEvent(extensionEventFields(params)));
  }

  /** The model's reply, as it streams: a section of its own, apart from what the run did. */
  #reply(text: string): void {
    if (text === '') return;
    this.#enter('reply');
    this.reply.write(text);
    this.#lineOpen = !text.endsWith('\n');
  }

  /** One thing the run did; `''` is a look choosing to show nothing. */
  #activity(text: string): void {
    if (text === '') return;
    this.#enter('activity');
    this.write(text);
    this.#lineOpen = false;
  }

  #enter(section: Section): void {
    const gap = this.look.gap({ from: this.#last, to: section, lineOpen: this.#lineOpen });

    // An empty write is not a pause in a reply: a screen ends the reply on any other output.
    if (gap !== '') this.write(gap);
    this.#last = section;
  }

  /** The prompt is over: the next one starts a fresh layout, not a gap after this one's text. */
  #done(event: EventOf<'done'>): void {
    this.clearRunning();
    this.reply.end();
    this.#activity(
      this.look.done({
        reason: event.reason,
        events: event.seq + 1,
        reasoning: this.#reasoningItems,
      }),
    );
    this.#endPrompt();
  }

  /** Forgets what only mattered within this prompt. */
  #endPrompt(): void {
    this.#last = undefined;
    this.#lineOpen = false;
    this.#reasoningItems = 0;
  }

  /** A paired title already sits above its result, so only an unpaired batch repeats it. */
  #label(description: string): string {
    return this.#batchSize > 1 && !this.look.pairSteps ? `${toolTitle(description)} · ` : '';
  }

  /**
   * Writes a step's title now, or holds it when the look pairs steps: a batch's results all come
   * after its starts, so a title written at its start would sit above another step's result.
   */
  #startStep(step: { id: CallId; description: string; command: string | undefined }): void {
    const text = this.look.toolStarted(step);

    if (this.look.pairSteps) this.#held.push({ id: step.id, text });
    else this.#activity(text);
  }

  /** Writes the held title of step `id`, or every held title when none is named. */
  #showHeldSteps(id?: CallId): void {
    const shown = this.#held.filter((step) => id === undefined || step.id === id);

    this.#held = this.#held.filter((step) => !shown.includes(step));
    for (const { text } of shown) this.#activity(text);
  }

  #toolResult(event: EventOf<'tool_result'>): void {
    const { lines, latest } = drawToolResult({
      event,
      look: this.look,
      label: this.#label(event.description),
      changes: this.changes,
      failures: this.failures,
      outputs: this.outputs,
      waits: this.approvalWaits,
    });

    if (latest) this.#latest = latest;
    for (const text of lines) this.#activity(text);
  }

  /** A step started background work: a sub-agent waiting for it has its row, which stands for the step. */
  #taskRunning(event: EventOf<'task_running'>): void {
    const id = shownTaskId(event.task.id);
    const launched = this.#agents.launched({ callId: event.call.id, taskId: id });

    if (launched !== undefined) {
      this.#held = this.#held.filter((step) => step.id !== event.call.id);
      this.#activity(launched);

      return;
    }

    this.#showHeldSteps(event.call.id);
    this.#activity(this.look.taskRunning({ label: this.#label(event.description), id }));
  }

  #taskCompleted({ task }: EventOf<'task_completed'>): void {
    const at = now();
    const { text, consumed } = this.#agents.taskFinished({ task, at });

    this.#activity(text);
    if (!consumed) this.#activity(taskCompletedLine({ look: this.look, task, at }));
  }
}
