import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  agentClosed,
  agentEvent,
  agentItem,
  agentNode,
  agentOpened,
  agentRunStarted,
  commandClosed,
  treeEntry,
  usageEntry,
  usageOpened,
} from '@sheavly/client/testing/frames.fake';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { writeJsonFile, writeTextFile } from '@sheavly/storage/json-file/json-file.helper';
import { itemIdOf } from '../../testing/item-feed.fake.js';
import { childNode } from '../../testing/tree-feed.fake.js';

const FIRST = messageIdSchema.parse('00000000-0000-4000-8000-000000000001');
const SECOND = messageIdSchema.parse('00000000-0000-4000-8000-000000000002');
const MAIN_REF = { id: 'a1', rootId: 'a1', depth: 1 };
const OK = { content: 'ok', isError: false, durationMs: 300 };

/** What the fixture's sub-agent says it is doing, and what its extension's node says it holds. */
const SEARCHING = 'Searching the repo';
const WRAPPING_UP = 'Wrapping up';
const SYNCED = 'all synced';

/** A reply of the main agent, as an item. */
const reply = (params: { n: number; text: string }) => ({
  kind: 'message',
  id: itemIdOf(params.n),
  text: params.text,
  reason: 'completed',
});

/** A tool item; `more` is what its call did: a result, a launched task, a result left out. */
const tool = (params: { n: number; name: string; more: object }) => ({
  kind: 'tool_call',
  id: itemIdOf(params.n),
  callId: `call_${String(params.n)}`,
  name: params.name,
  description: `Step ${String(params.n)}`,
  turn: 0,
  input: { command: `step ${String(params.n)}` },
  reason: 'completed',
  ...params.more,
});

/** What a tool item holds when its call started node `node`, with the task that says so. */
const launched = (params: { call: number; node: string; command: string }) => ({
  task: {
    info: {
      id: `t${String(params.call)}`,
      callId: `call_${String(params.call)}`,
      command: params.command,
      description: 'work',
      kind: 'task',
      status: 'running',
      startedAt: 1,
      output: '',
    },
    nodeId: params.node,
    durationMs: 2,
  },
});

/** The logs of a conversation as they are written: each entry numbered in its channel and stamped in write order. */
function recorder() {
  const logs = new Map<string, object[]>();
  let clock = 0;

  return {
    logs,
    /** Writes the entry `make` builds, which is told its number in `channel`. */
    put: (channel: string, make: (n: number) => object) => {
      const log = logs.get(channel) ?? [];

      clock += 1;
      log.push({ ...make(log.length), order: clock, at: 1_000 + clock });
      logs.set(channel, log);
    },
    last: (channel: string) => (logs.get(channel)?.length ?? 0) - 1,
  };
}

type Recorder = ReturnType<typeof recorder>;

const treeNote = (params: { rec: Recorder; type: string; fields: object }) =>
  params.rec.put('tree', (n) => treeEntry({ n, type: params.type, fields: params.fields }));

/** An item written on the main agent's channel, for the message it answers. */
const mainItem = (params: { rec: Recorder; item: object; messageId: MessageId }) =>
  params.rec.put('a1', (n) =>
    agentItem({ name: 'a1', n, item: params.item, messageId: params.messageId }),
  );

const mainEvent = (params: { rec: Recorder; body: object; messageId: MessageId }) =>
  params.rec.put('a1', (n) =>
    agentEvent({ name: 'a1', n, event: params.body, messageId: params.messageId }),
  );

const mainRun = (params: { rec: Recorder; messageId: MessageId; text: string }) =>
  params.rec.put('a1', (n) =>
    agentRunStarted({
      name: 'a1',
      n,
      cause: 'prompt',
      messageId: params.messageId,
      text: params.text,
    }),
  );

/** The sub-agent `a2` the third tool started, from its opening to its end. */
function subAgent(rec: Recorder): void {
  const info = { id: 'a2', kind: 'agent', parent: 'a1', title: 'Helper' } as const;
  const node = childNode({ ...info, spawnedBy: 'call_3' });

  treeNote({ rec, type: 'node_opened', fields: { node } });
  rec.put('a2', () => ({
    ...agentOpened('a2'),
    node,
    spawnedAt: { channel: 'a1', cursor: `s${String(rec.last('a1'))}` },
    format: 1,
  }));
  rec.put('a2', (n) =>
    agentRunStarted({ name: 'a2', n, cause: 'prompt', messageId: SECOND, text: 'Look around' }),
  );
  treeNote({
    rec,
    type: 'node_updated',
    fields: { node: childNode({ ...info, status: SEARCHING }) },
  });
  rec.put('a2', (n) =>
    agentItem({ name: 'a2', n, item: reply({ n: 4, text: 'Found a.ts.' }), messageId: SECOND }),
  );
  // Its last word is said by an update, and the close repeats it: a tree that already held the end
  // state would see no change at the update, and draw no card for it. (An update cannot carry an
  // ended state: the protocol refuses it, an end is a `node_closed`.)
  treeNote({
    rec,
    type: 'node_updated',
    fields: { node: childNode({ ...info, status: WRAPPING_UP }) },
  });
  rec.put('a2', (n) => agentClosed({ name: 'a2', n }));
  treeNote({
    rec,
    type: 'node_closed',
    fields: { node: childNode({ ...info, state: 'completed', status: WRAPPING_UP }) },
  });
}

/** An extension's node under `a1` whose text changes through an update, and is closed saying the same. */
function extensionNode(rec: Recorder): void {
  const node = (params: { state: 'running' | 'completed'; text: string }) => ({
    id: 'x1',
    kind: 'someone.sync',
    parent: 'a1',
    title: 'Syncing',
    state: params.state,
    startedAt: 1,
    ...(params.state === 'completed' && { endedAt: 3 }),
    version: 1,
    data: {},
    text: params.text,
  });

  treeNote({
    rec,
    type: 'node_opened',
    fields: { node: node({ state: 'running', text: 'syncing' }) },
  });
  treeNote({
    rec,
    type: 'node_updated',
    fields: { node: node({ state: 'running', text: SYNCED }) },
  });
  treeNote({
    rec,
    type: 'node_closed',
    fields: { node: node({ state: 'completed', text: SYNCED }) },
  });
}

/** The command `c3` a tool started, which ended with exit code 0 after 12 bytes of output. */
function command(rec: Recorder): void {
  const info = { id: 'c3', kind: 'command', parent: 'a1' } as const;
  const more = launched({ call: 4, node: 'c3', command: 'make' });

  mainItem({ rec, item: tool({ n: 4, name: 'run_command', more }), messageId: FIRST });
  treeNote({ rec, type: 'node_opened', fields: { node: childNode(info) } });
  rec.put('c3', () => ({
    channel: 'c3',
    cursor: 'b0',
    type: 'opened',
    node: childNode(info),
    spawnedAt: { channel: 'a1', cursor: `s${String(rec.last('a1'))}` },
  }));
  rec.put('c3', () => commandClosed({ name: 'c3', bytes: 12 }));
  treeNote({
    rec,
    type: 'node_closed',
    fields: { node: { ...childNode({ ...info, state: 'completed' }), exitCode: 0 } },
  });
}

/** The first run: a reply, a tool, a sub-agent, a command, a tool with its result left out, one that failed. */
function firstRun(rec: Recorder): void {
  const idle = (lastOutcome: string) => ({
    node: { ...agentNode({ id: 'a1', state: 'idle' }), lastOutcome },
  });
  const failed = { result: { content: 'permission denied', isError: true, durationMs: 5 } };
  const items = [
    reply({ n: 1, text: 'Looking.' }),
    tool({ n: 2, name: 'run_command', more: { result: OK } }),
    tool({ n: 3, name: 'start_agent', more: launched({ call: 3, node: 'a2', command: 'helper' }) }),
  ];

  treeNote({
    rec,
    type: 'prompt_started',
    fields: { text: 'Build it', messageId: FIRST, queued: [] },
  });
  mainRun({ rec, messageId: FIRST, text: 'Build it' });
  for (const item of items) mainItem({ rec, item, messageId: FIRST });
  subAgent(rec);
  command(rec);
  extensionNode(rec);
  mainItem({
    rec,
    item: tool({ n: 5, name: 'run_command', more: { omitted: { result: 90_000 } } }),
    messageId: FIRST,
  });
  mainItem({ rec, item: tool({ n: 6, name: 'edit_file', more: failed }), messageId: FIRST });
  mainItem({ rec, item: reply({ n: 7, text: 'Done.' }), messageId: FIRST });
  mainEvent({
    rec,
    body: { seq: 0, type: 'done', reason: 'completed', session: MAIN_REF },
    messageId: FIRST,
  });
  treeNote({ rec, type: 'node_updated', fields: idle('completed') });
}

/** The second run, which fails; with `open` it never ends: no `run_failed` and no `done`. */
function secondRun(params: { rec: Recorder; open: boolean }): void {
  const { rec, open } = params;
  const body = (more: object) => ({ ...more, session: MAIN_REF });

  treeNote({
    rec,
    type: 'prompt_started',
    fields: { text: 'Now fix it', messageId: SECOND, queued: [] },
  });
  mainRun({ rec, messageId: SECOND, text: 'Now fix it' });
  mainItem({ rec, item: reply({ n: 8, text: 'Trying.' }), messageId: SECOND });

  if (open) return;

  mainEvent({
    rec,
    body: body({ seq: 0, type: 'run_failed', error: 'model fell over' }),
    messageId: SECOND,
  });
  mainEvent({ rec, body: body({ seq: 1, type: 'done', reason: 'failed' }), messageId: SECOND });
  treeNote({
    rec,
    type: 'node_updated',
    fields: { node: { ...agentNode({ id: 'a1', state: 'idle' }), lastOutcome: 'failed' } },
  });
}

/**
 * Test-only: the channels of a conversation as the item layout stores them, as raw entries by
 * channel name, each stamped with `order` in the order it was written. The main agent `a1` runs
 * twice (the second fails, or with `open` never ends); in its first run it starts a sub-agent `a2`
 * and a command `c3` (exit code 0), and has a tool with its result left out and one that failed.
 * The tree and the usage channel are there too. Every entry is valid for its channel's schema.
 */
export function conversationChannels(params: { open?: boolean } = {}): Record<string, object[]> {
  const rec = recorder();

  rec.put('tree', (n) => treeEntry({ n, type: 'opened' }));
  treeNote({
    rec,
    type: 'node_opened',
    fields: { node: agentNode({ id: 'a1', state: 'running' }) },
  });
  rec.put('a1', () => ({ ...agentOpened('a1'), format: 1 }));
  firstRun(rec);
  secondRun({ rec, open: params.open ?? false });
  rec.put('usage', () => usageOpened);
  rec.put('usage', (n) => usageEntry({ n, node: 'a1', calls: 1, total: 1 }));
  rec.put('usage', (n) => usageEntry({ n, node: 'a2', calls: 1, total: 2 }));
  rec.put('usage', (n) => usageEntry({ n, node: 'a1', calls: 2, total: 3 }));

  return Object.fromEntries(rec.logs);
}

/** Test-only: writes `entries` as `channels/<channel>.jsonl` of `folder`, a line each. */
export async function writeChannelFile(params: {
  folder: string;
  channel: string;
  entries: readonly object[];
}): Promise<void> {
  const { folder, channel, entries } = params;

  await writeTextFile({
    file: path.join(folder, 'channels', `${channel}.jsonl`),
    text: entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''),
  });
}

/**
 * Test-only: a conversation folder with the channels of `conversationChannels` and an
 * `index.json` titled `title`, which the channels' own nodes never say.
 */
export async function writeConversation(params: {
  folder: string;
  open?: boolean;
  title?: string;
}): Promise<void> {
  const { folder, title = 'Renamed by hand' } = params;
  const channels = conversationChannels({
    ...(params.open !== undefined && { open: params.open }),
  });

  for (const [channel, entries] of Object.entries(channels)) {
    await writeChannelFile({ folder, channel, entries });
  }

  await writeJsonFile({
    file: path.join(folder, 'index.json'),
    value: {
      id: '5c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f',
      title,
      titleSource: 'user',
      modelId: '4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30',
      effort: 'medium',
      workspace: '/work/demo',
      profile: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
      status: 'closed',
      startedAt: 1,
      updatedAt: 2_000,
    },
  });
}

/**
 * Test-only: the lines of `channels/<channel>.jsonl` of `folder`, changed by `edit` and written
 * back, each ended by a newline, then `tail` as it is: a write a crash cut off has no newline.
 */
export async function editChannelLines(params: {
  folder: string;
  channel: string;
  edit?: (lines: string[]) => string[];
  tail?: string;
}): Promise<void> {
  const { folder, channel, edit = (lines) => lines, tail = '' } = params;
  const file = path.join(folder, 'channels', `${channel}.jsonl`);
  const lines = (await readFile(file, 'utf8')).split('\n').filter((line) => line !== '');

  await writeTextFile({ file, text: `${edit(lines).join('\n')}\n${tail}` });
}
