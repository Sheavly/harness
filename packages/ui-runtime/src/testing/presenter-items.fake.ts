import type { Item } from '@sheavly/protocol/item/item.types';
import { itemSchema } from '@sheavly/protocol/item/item.validator';
import type { MessageItem, CompletedToolCall } from '../presenters/presenters.types.js';

/**
 * Items as an agent's channel stores them (`item_completed`'s `item`), one per kind and per case
 * the presenters must hold: a reply, reasoning, a command with its result, a call whose result
 * was left out, a call that launched a task, an edit with an input, and a call stopped before its
 * tool settled. Each is parsed with the wire schema, so a fixture that stops being a valid item
 * fails here.
 */
function item(raw: object): Item {
  return itemSchema.parse(raw);
}

/** A message item parsed from `raw`; a test of another kind is a mistake in the test. */
export function messageItem(raw: object): MessageItem {
  const parsed = item(raw);

  if (parsed.kind !== 'message') throw new TypeError('not a message item');

  return parsed;
}

/** A tool call item parsed from `raw`. */
export function toolCallItem(raw: object): CompletedToolCall {
  const parsed = item(raw);

  if (parsed.kind !== 'tool_call') throw new TypeError('not a tool call item');

  return parsed;
}

const ids = {
  message: '10000000-0000-4000-8000-000000000001',
  reasoning: '10000000-0000-4000-8000-000000000002',
  command: '10000000-0000-4000-8000-000000000003',
  omitted: '10000000-0000-4000-8000-000000000004',
  launched: '10000000-0000-4000-8000-000000000005',
  edit: '10000000-0000-4000-8000-000000000006',
  interrupted: '10000000-0000-4000-8000-000000000007',
};

export const storedMessage = (): MessageItem =>
  messageItem({
    kind: 'message',
    id: ids.message,
    text: '# Done\n\nI ran the **tests**:\n\n- `npm test` passed\n- [docs](https://example.com/docs)\n\n| file | state |\n| --- | --- |\n| a.ts | ok |\n',
    reason: 'completed',
  });

export const storedReasoning = (): Item =>
  item({ kind: 'reasoning', id: ids.reasoning, omitted: 5000, reason: 'completed' });

/** A foreground `run_command` that finished: its output is its node's, never in the item. */
export const storedCommandCall = (): CompletedToolCall =>
  toolCallItem({
    kind: 'tool_call',
    id: ids.command,
    callId: 'call_01',
    name: 'run_command',
    description: 'Run the unit tests',
    turn: 2,
    input: { command: 'npm test -- --run' },
    result: { content: 'Tests 12 passed', isError: false, durationMs: 4210 },
    reason: 'completed',
  });

/** A call whose result was too large to keep: the item says how large it was. */
export const storedOmittedResultCall = (): CompletedToolCall =>
  toolCallItem({
    kind: 'tool_call',
    id: ids.omitted,
    callId: 'call_02',
    name: 'read_file',
    description: 'Read the lockfile',
    turn: 2,
    input: { path: 'package-lock.json' },
    omitted: { result: 2_400_000 },
    reason: 'completed',
  });

/** A call that launched a background task: it has a task and a node, and no result of its own. */
export const storedLaunchedTaskCall = (): CompletedToolCall =>
  toolCallItem({
    kind: 'tool_call',
    id: ids.launched,
    callId: 'call_03',
    name: 'run_command',
    description: 'Start the dev server',
    turn: 3,
    input: { command: 'npm run dev', background: true },
    task: {
      info: {
        id: 't3',
        callId: 'call_03',
        nodeId: 'task-3',
        command: 'npm run dev',
        description: 'Start the dev server',
        kind: 'task',
        status: 'running',
        startedAt: 1_700_000_000_000,
        output: 'ready on :3000\n',
      },
      nodeId: 'task-3',
      durationMs: 12,
    },
    reason: 'completed',
  });

/** A tool that is not a command: its result is text for the model, shown as markdown. */
export const storedEditCall = (): CompletedToolCall =>
  toolCallItem({
    kind: 'tool_call',
    id: ids.edit,
    callId: 'call_04',
    name: 'edit_file',
    description: 'Fix the import',
    turn: 4,
    input: { path: 'src/a.ts', oldText: "from './b'", newText: "from './b.js'" },
    result: { content: 'Edited src/a.ts (12 → 12 lines)', isError: false, durationMs: 8 },
    reason: 'completed',
  });

/** A call stopped before its tool settled: the result is the placeholder the history holds. */
export const storedInterruptedCall = (): CompletedToolCall =>
  toolCallItem({
    kind: 'tool_call',
    id: ids.interrupted,
    callId: 'call_05',
    name: 'run_command',
    description: 'Run the build',
    turn: 5,
    input: { command: 'npm run build' },
    result: { content: 'Interrupted before the tool finished.', isError: true, durationMs: 0 },
    reason: 'interrupted',
  });
