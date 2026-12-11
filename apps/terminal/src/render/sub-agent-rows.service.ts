import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import type { ModelNames } from './model-names.service.js';
import { DIRECT_SUB_AGENT_DEPTH, MAX_TRACKED_ITEMS } from './render.constants.js';
import type { AgentCard, Look } from './render.types.js';
import { shownTaskId } from './render.utils.js';
import { cardFields, cardLine } from './sub-agent.utils.js';
import { taskFacts } from './task-completed.utils.js';

/** A sub-agent a step launched as a background task, until that task's end is drawn. */
type Launched = {
  taskId: TaskId;
  fields: ReturnType<typeof cardFields>;
  /** Whether its two rows are drawn already, so its `completed` card says nothing more. */
  finished: boolean;
};

/**
 * Draws the cards of sub-agents and the ends of their tasks, two rows for a sub-agent the main
 * agent started in the background where a look has `subAgentRows` (otherwise one row for each card,
 * as the feed tells them). The start card waits for the step that launched it (the call it names),
 * which says its task; a completed card waits for its task's end. Only what is certainly
 * redundant is left out: a card of a sub-agent that failed or was interrupted, and a task that
 * did not finish cleanly, are drawn as they are, and what is held is drawn when the run ends
 * (`flush`), so nothing is hidden for good. Each method returns the text to write, `''` for none.
 */
export class SubAgentRows {
  readonly #look: Look;
  /**
   * Start cards waiting for the call that launched their sub-agent, in the order they came. A
   * list, not a map by call id: a provider may repeat a call id, and every card is drawn once.
   */
  #started: AgentCard[] = [];
  /** The sub-agents launched in the background, by their id, until their task's end is drawn. */
  readonly #launched = new Map<NodeId, Launched>();
  /** `completed` cards waiting for their task's end, by the sub-agent's id. */
  readonly #ended = new Map<NodeId, AgentCard>();
  /** The calls whose step is drawn, oldest first: a start card that names one has nothing to wait for. */
  readonly #shown = new Set<CallId>();

  /** The names of the models a card says, when the screen knows them. */
  readonly #names: ModelNames | undefined;

  constructor(look: Look, names?: ModelNames) {
    this.#look = look;
    this.#names = names;
  }

  /** A card of the feed: drawn now, held for what completes it, or left out as redundant. */
  card(item: AgentCard): string {
    if (!this.#look.subAgentRows) return this.#line(item);

    const { agent } = item;

    if (item.change === 'started') return this.#start(item);

    // A card about an agent whose start still waits for its call: it is not launched, say so first.
    const released = this.#releaseStartOf(agent.id);
    const line = this.#line(item);

    if (item.change === 'status') return released + line;

    const launched = this.#launched.get(agent.id);

    if (launched === undefined || (agent.outcome ?? agent.state) !== 'completed') {
      return released + line;
    }

    if (launched.finished) {
      this.#launched.delete(agent.id);

      return released;
    }

    // A card that cannot wait is drawn: past the cap nothing is kept back.
    if (this.#ended.size >= MAX_TRACKED_ITEMS) return released + line;
    this.#ended.set(agent.id, item);

    return released;
  }

  /**
   * The step that called `callId` launched the background task `taskId`: the row for the
   * sub-agent it started, when that card waits for it; `undefined` when none does.
   */
  launched(params: { callId: CallId; taskId: TaskId }): string | undefined {
    const { callId, taskId } = params;
    const card = this.#started.find((held) => held.agent.spawnedBy === callId);
    const rows = this.#look.subAgentRows;

    if (card === undefined || rows === undefined || this.#launched.size >= MAX_TRACKED_ITEMS) {
      this.#see(callId);

      return undefined;
    }

    // One launch is one card's: a card the same call id names again stays for the step's end.
    this.#started = this.#started.filter((held) => held !== card);

    const fields = cardFields({ agent: card.agent, names: this.#names });

    this.#launched.set(card.agent.id, { taskId, fields, finished: false });

    return rows.running({ ...fields, taskId });
  }

  /** The step that called `callId` is over: the start cards held for it, as they are, in order. */
  release(callId: CallId): string {
    this.#see(callId);

    return this.#drawHeld((card) => card.agent.spawnedBy === callId);
  }

  /**
   * A task finished. `consumed` says its own row is not to be drawn: the sub-agent it ran has two
   * rows, the second drawn here (or by its card, whichever comes second). `text` goes first
   * either way: a held `completed` card of a task that did not finish cleanly.
   */
  taskFinished(params: {
    task: Extract<EntryEvent, { type: 'task_completed' }>['task'];
    at: number;
  }): { text: string; consumed: boolean } {
    const { task, at } = params;
    const rows = this.#look.subAgentRows;
    const shownId = shownTaskId(task.id);
    const entry = [...this.#launched].find(([, launched]) => launched.taskId === shownId);

    if (rows === undefined || entry === undefined) return { text: '', consumed: false };

    const [agentId, launched] = entry;
    const card = this.#ended.get(agentId);
    const clean =
      task.status === 'completed' && (task.exitCode === undefined || task.exitCode === 0);

    this.#ended.delete(agentId);

    // A failed or interrupted card before a clean task prints `failed`, then `completed`: the real
    // backend fails the task of such a sub-agent, so only a foreign feed can show both.
    if (!clean) {
      this.#launched.delete(agentId);

      return { text: card ? this.#line(card) : '', consumed: false };
    }

    const { elapsed, output } = taskFacts({ task, at });

    if (card) this.#launched.delete(agentId);
    else launched.finished = true;

    return {
      text: rows.finished({ ...launched.fields, taskId: launched.taskId, elapsed, output }),
      consumed: true,
    };
  }

  /** The run is over: draws every card still held, as the feed told it. */
  flush(): string {
    const started = this.#drawHeld(() => true);
    const ended = [...this.#ended.values()];

    for (const { agent } of ended) this.#launched.delete(agent.id);
    this.#ended.clear();

    return started + ended.map((item) => this.#line(item)).join('');
  }

  /**
   * A start card: held for its call only when the main agent made that call (a direct sub-agent,
   * depth 2) and the call's step is not drawn yet. A deeper agent's call is in another agent's
   * session, which this feed never shows, so its card would wait for nothing. At the cap
   * (`MAX_TRACKED_ITEMS` held), the card that arrives is drawn at once: none is ever dropped.
   */
  #start(item: AgentCard): string {
    const { spawnedBy, depth } = item.agent;

    if (
      spawnedBy === undefined ||
      depth !== DIRECT_SUB_AGENT_DEPTH ||
      this.#shown.has(spawnedBy) ||
      this.#started.length >= MAX_TRACKED_ITEMS
    ) {
      return this.#line(item);
    }

    this.#started.push(item);

    return '';
  }

  /** Takes the held start cards `wanted` says yes to out of the list; draws them in the order they came. */
  #drawHeld(wanted: (card: AgentCard) => boolean): string {
    const drawn = this.#started.filter(wanted);

    this.#started = this.#started.filter((card) => !drawn.includes(card));

    return drawn.map((item) => this.#line(item)).join('');
  }

  /** The row a card says, with the name of its model when the screen knows it. */
  #line(item: AgentCard): string {
    return cardLine({ look: this.#look, item, names: this.#names });
  }

  /** Notes that the step of `callId` is drawn, forgetting the oldest past the cap. */
  #see(callId: CallId): void {
    this.#shown.add(callId);

    const [oldest] = this.#shown;

    if (this.#shown.size > MAX_TRACKED_ITEMS && oldest !== undefined) this.#shown.delete(oldest);
  }

  /** Draws the start card held for `agentId`, as it is, when there is one. */
  #releaseStartOf(agentId: NodeId): string {
    return this.#drawHeld((card) => card.agent.id === agentId);
  }
}
