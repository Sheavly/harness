import { glob, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { startControlledTask } from '@sheavly/runtime/testing/controlled-task.fake';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { until } from '@sheavly/testing/wait/until.fake';
import { oldRunStream } from './old-run-stream.fake.js';
import { untilSettled } from './settled.fake.js';
import type { useSubAgentRuns } from './sub-agent-run.fake.js';

/** A run `useSubAgentRuns().ranFirst()` made: a real backend whose main agent started a sub-agent. */
type RanFirst = Awaited<ReturnType<ReturnType<typeof useSubAgentRuns>['ranFirst']>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Test-only: a conversation as the releases before the channel layout left it, in the folder of a
 * real backend `run` made (`useSubAgentRuns().ranFirst()`), which is closed.
 *
 * It has what those releases wrote: `index.json` and `stream.jsonl` (the stream's one global
 * `seq`), `history.jsonl`, the sub-agent's `agents/<session>.history.jsonl` and the complete
 * output log of a command the main agent started (`outputs/<ref>.log`). The history and the
 * output are the real run's. The stream is not: nothing writes one now, so `oldRunStream` builds
 * the entries of the run, with its sessions, model and command. The index and the first stream
 * line (the main session's start, with its snapshot) are in the form of the release before
 * `effort`, which named it `mode`, so the legacy readers are exercised.
 *
 * It deliberately has no `channels/` folder: no tree, node or usage channel, and none of their
 * `.idx` caches, markers or staging. Everything it names is made fresh, and no secret is in it:
 * the model is the scripted one and the command prints `built`.
 */
export async function preChannelConversation(params: { run: RanFirst }) {
  const { run } = params;
  const live = run.backend.conversations.get(run.id);
  const home = path.join(run.base, 'home');
  const { conversation, workspace } = await locatedConversation({ home, id: run.id });
  const store = new FileConversationStore({ folder: workspace, onProblem: () => undefined });
  const capture = await store.outputs(run.id).create();
  const command = startControlledTask({
    tasks: live.harness.tasks,
    sessionId: live.harness.mainSession.id,
    callId: callIdSchema.parse('call_1'),
    command: 'make',
    description: 'build',
    capture,
  });

  command.print('built\n');
  command.finish(0);
  await until(() => live.harness.tasks.get(command.task.id)?.status !== 'running');
  await capture.close();
  await untilSettled(live);

  const main = live.harness.mainSession.id;

  await run.backend.conversations.close(run.id);

  const agentSession = await agentSessionOf(conversation);
  const prompt = await firstPromptOf(conversation);
  const stored = (await store.list()).find((each) => each.id === run.id);

  if (!stored?.modelId) throw new Error('the conversation has no model');

  await rm(path.join(conversation, 'channels'), { recursive: true, force: true });
  await writeModeEraIndex({ stored, conversation });
  await writeModeEraStream({
    conversation,
    entries: oldRunStream({
      main,
      child: agentSession,
      modelId: stored.modelId,
      firstMessage: prompt.id,
      firstAt: prompt.at,
      command: {
        taskId: command.task.id,
        outputRef: capture.log.ref,
        outputBytes: Buffer.byteLength('built\n'),
      },
    }),
  });

  return {
    /** The conversation, and the nodes of its main agent and its sub-agent as the run named them. */
    id: run.id,
    nodes: { main: run.main, child: run.child },
    /** The backend's home and the folder it works in, where another backend can reopen it. */
    home,
    project: path.join(run.base, 'project'),
    /** The workspace folder a `FileConversationStore` is made over, and the conversation's own. */
    workspace,
    conversation,
    /** The sub-agent's session id, and its history file. */
    agentSession,
    /** The command's task id, its output reference and its complete log. */
    taskId: command.task.id,
    outputRef: capture.log.ref,
    outputLog: path.join(conversation, 'outputs', `${capture.log.ref}.log`),
  };
}

/** Test-only: where the backend kept conversation `id` under `home`: its workspace folder and its own. */
export async function locatedConversation(params: { home: string; id: ConversationId }) {
  const pattern = path.join(
    params.home,
    'profiles',
    '*',
    'workspaces',
    '*',
    'conversations',
    params.id,
  );

  for await (const found of glob(pattern)) {
    return { conversation: found, workspace: path.dirname(path.dirname(found)) };
  }

  throw new Error('the backend kept the conversation nowhere under its home');
}

async function agentSessionOf(conversation: string): Promise<SessionId> {
  const [file] = await readdir(path.join(conversation, 'agents'));

  if (!file) throw new Error('the conversation has no sub-agent history');

  return sessionIdSchema.parse(file.slice(0, -'.history.jsonl'.length));
}

/** The id and time of the first prompt the history holds: the one a person typed. */
async function firstPromptOf(conversation: string) {
  const text = await readFile(path.join(conversation, 'history.jsonl'), 'utf8');

  for (const line of text.split('\n').filter((each) => each !== '')) {
    const record: unknown = JSON.parse(line);
    const entry = isRecord(record) ? record.entry : undefined;

    if (isRecord(entry) && entry.role === 'user' && typeof entry.at === 'number') {
      return { id: messageIdSchema.parse(entry.id), at: entry.at };
    }
  }

  throw new Error('the history has no prompt of a person');
}

/** Rewrites the index with `mode` where it has `effort`, as the release before `effort` wrote it. */
async function writeModeEraIndex(params: {
  stored: Awaited<ReturnType<FileConversationStore['list']>>[number];
  conversation: string;
}): Promise<void> {
  const { stored, conversation } = params;
  const { effort, ...rest } = stored;

  await writeFile(
    path.join(conversation, 'index.json'),
    `${JSON.stringify({ ...rest, mode: effort }, null, 2)}\n`,
    { mode: 0o600 },
  );
}

/**
 * Writes `entries` as `stream.jsonl`, the first line (the main session starting) in the old form:
 * `mode` for `effort` in the session snapshot it carries. Every other line is as it is.
 */
async function writeModeEraStream(params: {
  conversation: string;
  entries: readonly object[];
}): Promise<void> {
  const [first, ...rest] = params.entries;

  if (!first) throw new Error('the stream has no line to age');

  const lines = [withMode(first), ...rest].map((entry) => JSON.stringify(entry));

  await writeFile(path.join(params.conversation, 'stream.jsonl'), `${lines.join('\n')}\n`, {
    mode: 0o600,
  });
}

/** `entry` with `mode` in place of `effort` in its session; `medium` when it had none. */
function withMode(entry: object): object {
  if (!isRecord(entry) || !isRecord(entry.update) || !isRecord(entry.update.session)) {
    throw new Error('not a session update');
  }

  const { session, ...update } = entry.update;
  const { effort, ...snapshot } = session;

  return { ...entry, update: { ...update, session: { ...snapshot, mode: effort ?? 'medium' } } };
}
