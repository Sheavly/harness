import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { preChannelConversation } from './pre-channel-conversation.fake.js';

type World = Awaited<ReturnType<typeof preChannelConversation>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const linesOf = async (file: string): Promise<unknown[]> =>
  (await readFile(file, 'utf8'))
    .split('\n')
    .filter((line) => line !== '')
    .map((line): unknown => JSON.parse(line));

/** `value` without the keys the oldest releases never wrote on a task snapshot: its `kind` and session. */
function withoutNewerTaskKeys(value: unknown): unknown {
  if (!isRecord(value)) return value;

  const { kind: _kind, agentSessionId: _session, ...task } = value;

  return task;
}

/**
 * One stream line as the oldest releases wrote it: a task snapshot has no `kind` (a command and a
 * sub-agent alike) and no session, and the `task_running` event names no node. Every other line is
 * as it was.
 */
function oldestStreamLine(line: unknown): unknown {
  if (!isRecord(line)) return line;

  if (line.kind === 'task' && isRecord(line.update)) {
    return { ...line, update: { ...line.update, task: withoutNewerTaskKeys(line.update.task) } };
  }

  if (line.kind !== 'event') return line;

  // The events of that form name no message, so a prompt's text is told from the history alone.
  const { messageId: _message, ...entry } = line;

  if (!isRecord(entry.event) || entry.event.type !== 'task_running') return entry;

  const { nodeId: _node, ...event } = entry.event;

  return { ...entry, event: { ...event, task: withoutNewerTaskKeys(event.task) } };
}

/**
 * Test-only: a conversation of `world` (`preChannelConversation`) as the oldest releases left it,
 * in its own folder: the history is one `history.json` array of messages (no `history.jsonl`, no
 * `seq`), there is no `agents/` or `outputs/` folder, and the stream's task snapshots have no kind
 * and no session, so a sub-agent's task reads as a command and only its call joins it to the
 * session it started. Synthetic: the values are the run's own, which hold nothing private.
 */
export async function oldestFormConversation(params: { world: World }): Promise<void> {
  const { conversation } = params.world;
  const records = await linesOf(path.join(conversation, 'history.jsonl'));
  // The user messages a run adds to the history for the model (added context) carry no message id;
  // the oldest releases kept only what a person typed, which has one, so the window of a run holds
  // one message.
  const messages = records
    .map((record) => (isRecord(record) ? record.entry : record))
    .filter((entry) => !isRecord(entry) || entry.role !== 'user' || entry.id !== undefined);
  const stream = await linesOf(path.join(conversation, 'stream.jsonl'));

  await writeFile(path.join(conversation, 'history.json'), JSON.stringify(messages), {
    mode: 0o600,
  });
  await rm(path.join(conversation, 'history.jsonl'));
  await rm(path.join(conversation, 'agents'), { recursive: true, force: true });
  await rm(path.join(conversation, 'outputs'), { recursive: true, force: true });
  await writeFile(
    path.join(conversation, 'stream.jsonl'),
    `${stream.map((line) => JSON.stringify(oldestStreamLine(line))).join('\n')}\n`,
    { mode: 0o600 },
  );
}
