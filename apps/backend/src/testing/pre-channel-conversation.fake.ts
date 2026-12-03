import { glob, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { startControlledTask } from '@sheavly/runtime/testing/controlled-task.fake';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { until } from '@sheavly/testing/wait/until.fake';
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
 * It has what those releases wrote, by the real writers: `index.json` and `stream.jsonl` (the
 * stream's one global `seq`), `history.jsonl`, the sub-agent's `agents/<session>.history.jsonl` and
 * the complete output log of a command the main agent started (`outputs/<ref>.log`). The index and
 * one stream line (the first `session_model`, with the session snapshot it carries) are in the
 * form of the release before `effort`, which named it `mode`, so the legacy readers are exercised.
 *
 * It deliberately has no `channels/` folder: no tree, node or usage channel, and none of their
 * `.idx` caches, markers or staging. The channel files the real run wrote are removed, so the
 * stream and the histories are whatever the current writers write, which is not proven to be
 * byte-for-byte what an old release wrote. Everything it names is made fresh, and no secret
 * is in it: the model is the scripted one and the command prints `built`.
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
  await run.backend.conversations.close(run.id);

  await rm(path.join(conversation, 'channels'), { recursive: true, force: true });
  await writeModeEraIndex({ store, id: run.id, conversation });
  await writeModeEraStream({ store, id: run.id, conversation });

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
    agentSession: await agentSessionOf(conversation),
    /** The command's task id, its output reference and its complete log. */
    taskId: command.task.id,
    outputRef: capture.log.ref,
    outputLog: path.join(conversation, 'outputs', `${capture.log.ref}.log`),
  };
}

/** Where the backend kept conversation `id` under `home`: its workspace folder and its own. */
async function locatedConversation(params: { home: string; id: ConversationId }) {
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

/** Rewrites the index with `mode` where it has `effort`, as the release before `effort` wrote it. */
async function writeModeEraIndex(params: {
  store: FileConversationStore;
  id: ConversationId;
  conversation: string;
}): Promise<void> {
  const { store, id, conversation } = params;
  const stored = (await store.list()).find((each) => each.id === id);

  if (!stored) throw new Error('the conversation has no index');

  const { effort, ...rest } = stored;

  await writeFile(
    path.join(conversation, 'index.json'),
    `${JSON.stringify({ ...rest, mode: effort }, null, 2)}\n`,
    { mode: 0o600 },
  );
}

/**
 * Rewrites the stream with its first `session_model` line in the old form: `mode` for `effort`, in
 * the update and in the session snapshot it carries. Every other line is as it was.
 */
async function writeModeEraStream(params: {
  store: FileConversationStore;
  id: ConversationId;
  conversation: string;
}): Promise<void> {
  const { store, id, conversation } = params;
  const lines: string[] = [];
  let aged = false;

  for await (const entry of store.entries(id).read()) {
    if (!aged && entry.kind === 'update' && entry.update.type === 'session_model') {
      lines.push(JSON.stringify(withMode(entry)));
      aged = true;
    } else {
      lines.push(JSON.stringify(entry));
    }
  }

  if (!aged) throw new Error('the stream has no session_model line to age');

  await writeFile(path.join(conversation, 'stream.jsonl'), `${lines.join('\n')}\n`, {
    mode: 0o600,
  });
}

/** `entry` with `mode` in place of `effort` in its update and its session; `medium` when it had none. */
function withMode(entry: object): object {
  if (!isRecord(entry) || !isRecord(entry.update) || !isRecord(entry.update.session)) {
    throw new Error('not a session update');
  }

  const { effort, session, ...update } = entry.update;
  const { effort: sessionEffort, ...snapshot } = session;

  return {
    ...entry,
    update: {
      ...update,
      mode: effort ?? 'medium',
      session: { ...snapshot, mode: sessionEffort ?? effort ?? 'medium' },
    },
  };
}
