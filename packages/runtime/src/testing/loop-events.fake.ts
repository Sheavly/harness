import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { nodeItemSchema } from '@sheavly/protocol/channel/item-entry.validator';
import { agentEventSchema, entryEventSchema } from '@sheavly/protocol/event/event.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { conversation } from './stored-conversation.fake.js';

/** What publishing a loop event needs of a conversation (`conversation`, or an `itemWorld`). */
type Publishing = Pick<ReturnType<typeof conversation>, 'sessions' | 'main'>;

/**
 * Test-only: the bodies of the loop events a run sends, in the form the schema accepts, for a
 * call named `read_file` unless said. A test gives each its own `seq` when it publishes it.
 */
export const loopBody = {
  text: (text: string) => ({ type: 'text_delta', text }),
  reasoning: (data: unknown) => ({ type: 'reasoning', item: { source: 'test', data } }),
  usage: () => ({ type: 'usage', usage: { tokens: null } }),
  turnEnd: () => ({ type: 'turn_end', turn: 0, stopReason: 'end_turn' }),
  toolStarted: (id = 'call_1') => ({ type: 'tool_call_started', ...described(id) }),
  toolBatch: (ids: string[]) => ({ type: 'tool_batch', calls: ids.map(described) }),
  toolResult: (id = 'call_1') => ({
    type: 'tool_result',
    ...described(id),
    message: { role: 'tool', toolCallId: id, content: 'ok', isError: false, at: 1 },
    durationMs: 1,
  }),
  taskRunning: (id = 'call_1') => ({
    type: 'task_running',
    ...described(id),
    task: {
      id: 'task_1',
      command: 'sleep 1',
      description: 'waiting',
      kind: 'task',
      status: 'running',
      startedAt: 1,
      output: '',
    },
    message: { role: 'tool', toolCallId: id, content: 'started', isError: false, at: 1 },
    durationMs: 1,
  }),
  reasoningActivity: () => ({ type: 'reasoning_activity', active: true }),
  runState: () => ({ type: 'run_state', state: 'working', groupedTasks: 0 }),
  /** The run's `done`, for the session `session` (what `startMain` or `startChild` returned). */
  done: (session: object) => ({ type: 'done', reason: 'completed', messages: [], session }),
};

function described(id: string) {
  return {
    call: { id, name: 'read_file', input: { path: 'a.ts' } },
    description: 'calling read_file',
  };
}

/**
 * Test-only: what publishes the loop events of `session` (the main agent by default) as the loop
 * sends them: each `body` is checked against the schema first, so a test never publishes one the
 * loop could not, and numbered from 0 in the order it is given.
 */
export function loopEventsOf(params: { world: Publishing; session?: SessionId }) {
  const { world, session = world.main.id } = params;
  let seq = 0;

  return (body: object) => {
    world.sessions.publish({ sessionId: session, event: agentEventSchema.parse({ seq, ...body }) });
    seq += 1;
  };
}

/**
 * Test-only: a channel's entries as one line each: an `item` as `item <kind> #<number>` (a tool's
 * name after the kind is left out), an `event` as `event <type>`, any other entry as its type.
 */
export function entryLines(entries: ChannelEntry[]): string[] {
  return entries.map((entry) => {
    if (entry.type === 'event') return `event ${entryEventSchema.parse(entry.event).type}`;

    if (entry.type !== 'item') return entry.type;

    const { item } = nodeItemSchema.parse(entry);

    return `item ${item.kind} #${String(Number(item.id.slice(-12)))}`;
  });
}
