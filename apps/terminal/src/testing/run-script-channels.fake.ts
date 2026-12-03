import {
  agentEvent,
  agentItem,
  agentOpened,
  commandClosed,
  commandOpened,
  outputText,
  treeEntry,
} from '@sheavly/client/testing/frames.fake';
import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { evidenceOfEntry } from '../workbook/evidence.utils.js';
import type { RunEvent } from '../workbook/workbook.types.js';
import { itemIdOf } from './item-feed.fake.js';
import { scriptEntries } from './run-script.fake.js';
import { childNode } from './tree-feed.fake.js';

/** The agent whose channel the scripted run is written on. */
const AGENT = 'a1';

/** The sub-agent the main agent started, with a channel of its own, and the command it ran. */
const SUB_AGENT = 'a2';
const COMMAND = 'c3';

/** The call whose result the channels left out because it was too large to keep. */
const OMITTED_CALL = 'c8';

/** What the omitted result held, which only the old events still have. */
const OMITTED_CONTENT = `${'x'.repeat(200)} NEEDLE`;

/** A tool call that finished: its start and its result, as the loop told them. */
function finishedCall(params: {
  id: string;
  name: string;
  input: object;
  content: string;
  isError?: boolean;
}) {
  const { id, name, input, content, isError = false } = params;
  const call = { id, name, input };

  return [
    { type: 'tool_call_started', call, description: `Call ${id}` },
    {
      type: 'tool_result',
      call,
      description: `Call ${id}`,
      message: { role: 'tool', toolCallId: id, content, isError },
      durationMs: 4,
    },
  ];
}

/**
 * What the sub-agent does while the main agent works: each group arrives right after the main
 * agent's result of the call `after`, so its tool items come between the main agent's.
 */
const SUB_AGENT_CALLS = [
  {
    after: 'c1',
    events: finishedCall({
      id: 'c20',
      name: 'run_command',
      input: { command: 'ls' },
      content: 'sub ran',
    }),
  },
  {
    after: 'c2',
    events: finishedCall({
      id: 'c21',
      name: 'grep',
      input: { pattern: 'x' },
      content: 'no match',
      isError: true,
    }),
  },
];

/**
 * What the run does besides `scriptEntries`: a failed tool, a result too large to keep, one more
 * of a tool the sub-agent also used, and a summary.
 */
const EXTRA = [
  ...finishedCall({
    id: OMITTED_CALL,
    name: 'web_fetch',
    input: { url: 'https://example.test' },
    content: OMITTED_CONTENT,
  }),
  ...finishedCall({
    id: 'c22',
    name: 'run_command',
    input: { command: 'pwd' },
    content: 'after',
  }),
  ...finishedCall({
    id: 'c9',
    name: 'read_file',
    input: { path: 'missing.txt' },
    content: 'File not found',
    isError: true,
  }),
  { type: 'summary_started', reason: 'threshold', tokensBefore: 900, messagesBefore: 12 },
  {
    type: 'summary_done',
    tokensBefore: 900,
    tokensAfter: 300,
    messagesBefore: 12,
    messagesAfter: 4,
    summarized: 8,
    kept: 4,
    summarizer: 'test',
    sections: [],
  },
];

/** An event and the agent whose channel tells it. */
type Told = { agent: string; event: EntryEvent };

/**
 * The events of the scripted run in the order they arrive, numbered in that order, as the old
 * combined stream told them: the main agent's, with the sub-agent's tool calls between them.
 */
function scriptedEvents(): Told[] {
  const told = scriptEntries().flatMap((entry) => (entry.kind === 'event' ? [entry.event] : []));
  const last = told.pop();
  const main = [...told, ...EXTRA.map((event) => entryEventSchema.parse({ ...event, seq: 0 }))];
  const all = [...main, ...(last ? [last] : [])].flatMap((event): Told[] => [
    { agent: AGENT, event },
    ...SUB_AGENT_CALLS.filter(
      ({ after }) => event.type === 'tool_result' && event.call.id === after,
    ).flatMap(({ events }) =>
      events.map((each) => ({
        agent: SUB_AGENT,
        event: entryEventSchema.parse({ ...each, seq: 0 }),
      })),
    ),
  ]);
  const numbered = all.map(({ agent, event }, seq) => ({ agent, event: { ...event, seq } }));

  const withCall = withCallOfStart(numbered.map((each) => each.event));

  return numbered.map(({ agent, event }) => ({ agent, event: withCall(event) }));
}

/**
 * The loop gives a call's result the call it started with; `scriptEntries` names every result's
 * call `run_command`, so here each result takes the call its start named.
 */
function withCallOfStart(events: readonly EntryEvent[]) {
  const starts = new Map(
    events.flatMap((event) => (event.type === 'tool_call_started' ? [[event.call.id, event]] : [])),
  );

  return (event: EntryEvent): EntryEvent => {
    if (event.type !== 'tool_result' && event.type !== 'task_running') return event;

    const start = starts.get(event.call.id);

    return start ? { ...event, call: start.call, description: start.description } : event;
  };
}

/** A tool item for the call `started` that ended as `end` says: a result, or a launched task. */
function toolItem(params: {
  n: number;
  started: Extract<EntryEvent, { type: 'tool_call_started' }>;
  end: Extract<EntryEvent, { type: 'tool_result' | 'task_running' }>;
}): object {
  const { n, started, end } = params;
  const base = {
    kind: 'tool_call',
    id: itemIdOf(n),
    callId: started.call.id,
    name: started.call.name,
    description: started.description,
    turn: 0,
    input: started.call.input,
    reason: 'completed',
  };

  if (end.type === 'task_running') {
    return { ...base, task: { info: end.task, nodeId: end.nodeId ?? 'worker', durationMs: 5 } };
  }

  const { message } = end;

  // Too large to keep: the item says so and holds no result.
  if (started.call.id === OMITTED_CALL) return { ...base, omitted: { result: 90_000 } };

  return {
    ...base,
    result: {
      content: message.role === 'tool' ? message.content : '',
      isError: message.role === 'tool' && message.isError,
      durationMs: end.durationMs,
      ...(end.artifacts !== undefined && { artifacts: end.artifacts }),
    },
  };
}

/**
 * The entries the channels keep for `events`: what a channel in the item form stores. Streamed
 * text becomes a message item, reasoning a reasoning item, and a tool call with its result (or the
 * task it launched) one tool item, told when the call settles; the events the items replace
 * (`tool_call_started`, `tool_batch`) are not stored; a conversation notice is an entry of the
 * tree channel; every other event is stored as it is.
 */
function channelEntries(told: readonly Told[]): AttachedSource[] {
  const entries: AttachedSource[] = structureEntries();
  const lanes = new Map<string, Lane>();
  const started = new Map<string, Extract<EntryEvent, { type: 'tool_call_started' }>>();
  let commandTold = false;
  const laneOf = (agent: string) => {
    const lane = lanes.get(agent) ?? { cursor: 0, items: 0, text: '' };

    lanes.set(agent, lane);

    return lane;
  };
  const push = (agent: string, make: (params: { n: number; items: number }) => object) => {
    const lane = laneOf(agent);

    lane.cursor += 1;
    entries.push(channelEntrySchema.parse(make({ n: lane.cursor, items: lane.items })));
  };
  const item = (agent: string, make: (items: number) => object) => {
    push(agent, ({ n, items }) => agentItem({ name: agent, n, item: make(items) }));
    laneOf(agent).items += 1;
  };
  const startOf = (callId: string) => {
    const call = started.get(callId);

    if (!call) throw new Error(`The script has a result for ${callId} that no call started`);

    return call;
  };
  const flushText = (agent: string) => {
    const lane = laneOf(agent);
    const { text } = lane;

    lane.text = '';

    if (text === '') return;

    item(agent, (n) => ({ kind: 'message', id: itemIdOf(n), text, reason: 'completed' }));
  };

  for (const { agent, event } of told) {
    if (event.type === 'text_delta') {
      laneOf(agent).text += event.text;
      continue;
    }

    flushText(agent);

    if (event.type === 'tool_call_started') started.set(event.call.id, event);
    else if (event.type === 'reasoning') {
      item(agent, (n) => ({
        kind: 'reasoning',
        id: itemIdOf(n),
        item: event.item,
        reason: 'completed',
      }));
    } else if (event.type === 'tool_result' || event.type === 'task_running') {
      item(agent, (n) => toolItem({ n, started: startOf(event.call.id), end: event }));
    } else if (event.type === 'storage_failed' || event.type === 'extension_event') {
      const { type, seq, ...fields } = event;

      entries.push(treeChannelEntrySchema.parse(treeEntry({ n: seq, type, fields })));
    } else if (event.type !== 'tool_batch') {
      push(agent, ({ n }) => agentEvent({ name: agent, n, event }));
    }

    // The command the main agent ran tells its output once the first result is in.
    if (!commandTold && event.type === 'tool_result' && agent === AGENT) {
      entries.push(...commandEntries());
      commandTold = true;
    }
  }

  for (const agent of lanes.keys()) flushText(agent);

  return entries;
}

/** What one agent's channel holds so far: its entries, its items, and the reply text gathering. */
type Lane = { cursor: number; items: number; text: string };

/** The tree's notice that the sub-agent and the command opened, and the sub-agent's own opening. */
function structureEntries(): AttachedSource[] {
  const opened = (node: object) =>
    treeChannelEntrySchema.parse(treeEntry({ n: 1, type: 'node_opened', fields: { node } }));

  return [
    opened(childNode({ id: SUB_AGENT, kind: 'agent' })),
    opened(childNode({ id: COMMAND, kind: 'command' })),
    channelEntrySchema.parse(agentOpened(SUB_AGENT)),
  ];
}

/** The command's channel: it opened, printed and closed. */
function commandEntries(): AttachedSource[] {
  return [
    commandOpened(COMMAND),
    outputText({ name: COMMAND, offset: 0, text: 'built\n' }),
    commandClosed({ name: COMMAND, bytes: 6 }),
  ].map((frame) => channelEntrySchema.parse(frame));
}

/** Test-only: the events a check reads of `entries`, numbered in order as the recorder numbers them. */
export function evidenceOf(entries: readonly AttachedSource[]): RunEvent[] {
  const evidence: RunEvent[] = [];

  for (const entry of entries) {
    evidence.push(...evidenceOfEntry({ entry, seq: evidence.length }));
  }

  return evidence;
}

/**
 * Test-only: one scripted run both ways: `events`, as the old combined stream told them (what an
 * old run's `events.jsonl` holds), and `entries`, what the channels keep of the same run in the
 * item form, in the order they were told. The workbook's checks read the first, and read the second
 * through `evidenceOfEntry`.
 */
export function scriptedRun(): { events: EntryEvent[]; entries: AttachedSource[] } {
  const told = scriptedEvents();

  return { events: told.map(({ event }) => event), entries: channelEntries(told) };
}
