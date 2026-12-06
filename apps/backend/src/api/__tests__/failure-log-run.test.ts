import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEEP_ID } from '@sheavly/host/testing/run.fake';
import { createLogger } from '@sheavly/logger/logger/logger.helper';
import type { LogEntry, LogSink } from '@sheavly/logger/logger/logger.types';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
import { readHistoryEntries } from '@sheavly/core/store/history-log.helper';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { FeedRecord } from '@sheavly/runtime/sessions/sessions.types';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import type { Script } from '@sheavly/testing/provider/provider.types';
import { toolCall } from '@sheavly/testing/provider/routed-provider.fake';
import { reply, testApi } from '../../testing/api.fake.js';
import type { BackendLogs } from '../../logging/logging.types.js';

// The failures of a conversation's runs, from the run feed to its `log.jsonl`, over a real file store.

const SECRET = 'secret-text-of-the-failing-write';
const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();

  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

/** A model failure, as a provider throws it. */
const modelDown =
  (message: string): Script =>
  () => {
    throw new Error(message);
  };

/** A turn that calls a tool no conversation has, so the call ends in an error. */
const callsMissingTool: Script = () => [
  toolCall({ id: 'c1', name: 'no_such_tool', input: {} }),
  { type: 'done' as const, stopReason: 'tool_use' as const },
];

/**
 * The API over a conversation folder: a real file store, logging as the backend does. `stderr`
 * collects what the app's own log would show (every entry but a conversation's file-only ones);
 * `fileSink` replaces where a conversation's failure lines go.
 */
async function onDisk(params: {
  scripts: Record<string, Script[]>;
  root?: string;
  fileSink?: LogSink;
}) {
  const stderr: LogEntry[] = [];
  const collect: LogSink = (entry) => void stderr.push(entry);
  const root = params.root ?? (await mkdtemp(path.join(tmpdir(), 'failure-log-')));
  const store = new FileConversationStore({ folder: root, onProblem: () => undefined });
  const logs: BackendLogs = {
    server: createLogger({ service: 'backend', sinks: [collect] }),
    conversation: (id) =>
      createLogger({ service: 'backend', sinks: [collect, store.logSink(id)] }).child({
        conversationId: id,
      }),
    conversationFile: (id) => params.fileSink ?? store.logSink(id),
  };

  if (!params.root) roots.push(root);

  return { root, store, stderr, api: testApi(params.scripts, store, undefined, logs) };
}

type Logged = { event: string; [key: string]: unknown };

/** The text of a conversation's `log.jsonl`; none while nothing was logged and there is no file. */
async function logText(params: { root: string; id: string }): Promise<string> {
  try {
    return await readFile(path.join(params.root, 'conversations', params.id, 'log.jsonl'), 'utf8');
  } catch (caughtError) {
    // A conversation that logged nothing has no file yet, which is not a failure of the log.
    if (caughtError instanceof Error && 'code' in caughtError && caughtError.code === 'ENOENT') {
      return '';
    }

    throw caughtError;
  }
}

/** The lines of a conversation's `log.jsonl`, as `jq` reads them. */
async function logLines(params: { root: string; id: string }): Promise<Logged[]> {
  const text = await logText(params);

  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Logged);
}

/** The events of the log's lines once there are `count` of them: the sink writes in the background. */
const eventsOnceLogged = async (params: { root: string; id: string; count: number }) =>
  vi.waitFor(async () => {
    const lines = await logLines(params);

    expect(lines).toHaveLength(params.count);

    return lines;
  });

/** Sends `text` and reads the run to its end. */
async function run(params: {
  api: Awaited<ReturnType<typeof onDisk>>['api'];
  id: string;
  text: string;
}) {
  for await (const _heard of params.api.runOf(params)) continue;
}

describe('the failure log of a conversation kept in files', () => {
  it('writes one line for each failed run, failed hook and tool error, and none for anything else', async () => {
    const { root, store, stderr, api } = await onDisk({
      scripts: {
        go: [reply('fine'), callsMissingTool, reply('after the tool'), modelDown('model down')],
      },
    });
    const id = conversationIdSchema.parse(await api.start());
    const { harness } = api.conversations.get(id);
    const feed: FeedRecord[] = [];

    harness.sessions.subscribeRun((record) => feed.push(record));
    await api.conversations.useModel({ id, modelId: DEEP_ID });

    // A run that succeeds writes nothing.
    await run({ api, id, text: 'go' });
    await run({ api, id, text: 'tool' });
    await run({ api, id, text: 'fail' });
    harness.sessions.publish({
      sessionId: harness.mainSession.id,
      event: agentEventSchema.parse({
        seq: 900,
        type: 'hook_failed',
        hook: 'audit',
        handler: 'onError',
        error: 'Hook failed',
      }),
    });
    harness.sessions.publish({
      sessionId: harness.mainSession.id,
      event: agentEventSchema.parse({ seq: 901, type: 'storage_failed', error: 'disk full' }),
    });

    // The prompt that failed is logged to the file too, by the app's own log: four lines, three of the run feed.
    const written = await eventsOnceLogged({ root, id, count: 4 });
    const lines = written.filter((line) => line.service === 'storage');
    const users = (await readHistoryEntries(store.history({ id }))).filter(
      (message) => message.role === 'user',
    );
    const stamped = (type: string) =>
      feed.find((record) => 'event' in record && record.event.type === type)?.at;

    expect(lines.map((line) => line.event)).toEqual(['tool.failed', 'run.failed', 'hook.failed']);

    for (const line of lines) {
      expect(line).toMatchObject({
        service: 'storage',
        level: 'error',
        sessionId: harness.mainSession.id,
        conversationId: id,
        modelId: DEEP_ID,
      });
      expect(line).not.toHaveProperty('seq');
    }

    expect(lines.map((line) => line.messageId)).toEqual([users[1]?.id, users[2]?.id, users[2]?.id]);
    expect(lines[0]?.time).toBe(stamped('tool_result'));
    expect(lines[1]?.time).toBe(stamped('run_failed'));
    expect(lines[2]?.time).toBe(stamped('hook_failed'));
    // No line of it is also on the app's own log.
    expect(stderr.map((entry) => entry.event).filter((event) => event.endsWith('.failed'))).toEqual(
      ['prompt.failed'],
    );
    await api.conversations.closeAll();
    expect(await logLines({ root, id })).toHaveLength(4);
  });

  it('keeps a failure that reaches the app’s log (a prompt that failed) apart from the lines of the run feed', async () => {
    const { root, stderr, api } = await onDisk({ scripts: { go: [modelDown('model down')] } });
    const id = conversationIdSchema.parse(await api.start());

    await run({ api, id, text: 'go' });

    const lines = await eventsOnceLogged({ root, id, count: 2 });

    // The prompt's failure is on both the app's log and the file; the run's own line is in the file alone.
    expect(stderr.filter((entry) => entry.event === 'prompt.failed')).toHaveLength(1);
    expect(stderr.filter((entry) => entry.event === 'run.failed')).toEqual([]);
    expect(lines.map((line) => line.event).sort()).toEqual(['prompt.failed', 'run.failed']);
    await api.conversations.closeAll();
  });

  describe.each([
    { how: 'rejects', failing: (): Promise<void> => Promise.reject(new Error(SECRET)) },
    {
      how: 'throws at once',
      failing: (): Promise<void> => {
        throw new Error(SECRET);
      },
    },
  ])('a log file that $how', ({ failing }) => {
    it('does not fail the run, goes on with later failures and is reported once, with no text', async () => {
      const attempts: LogEntry[] = [];
      const { stderr, api } = await onDisk({
        scripts: { go: [modelDown(`model down ${SECRET}`), callsMissingTool, reply('after')] },
        // Only the failures of the run feed come through here; the app's own lines go to the store.
        fileSink: (entry) => {
          attempts.push(entry);

          return failing();
        },
      });
      const id = conversationIdSchema.parse(await api.start());
      const heard = [];

      for await (const each of api.runOf({ id, text: 'go' })) heard.push(each);

      // The first run failed and ended; a second still runs, and its tool error is projected too.
      await run({ api, id, text: 'again' });
      await vi.waitFor(() => expect(attempts.length).toBeGreaterThanOrEqual(2));

      const told = stderr.filter((entry) => entry.event === 'conversation.failure_log_failed');

      expect(heard.length).toBeGreaterThan(0);
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({ code: 'write_failed', conversationId: id });
      expect(JSON.stringify(told)).not.toContain(SECRET);
      await api.conversations.closeAll();
    });
  });

  it('keeps appending to the same log when the conversation is reopened', async () => {
    const first = await onDisk({ scripts: { go: [modelDown('first failure')] } });
    const id = conversationIdSchema.parse(await first.api.start());

    await run({ api: first.api, id, text: 'go' });
    await eventsOnceLogged({ root: first.root, id, count: 2 });
    await first.api.conversations.close(id);

    const before = await logLines({ root: first.root, id });
    const second = await onDisk({
      root: first.root,
      scripts: { go: [modelDown('second failure')] },
    });

    await second.api.conversations.reopen(id);
    await run({ api: second.api, id, text: 'more' });

    const after = await eventsOnceLogged({ root: first.root, id, count: 4 });

    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.filter((line) => line.event === 'run.failed')).toHaveLength(2);
    await second.api.conversations.closeAll();
  });
});
