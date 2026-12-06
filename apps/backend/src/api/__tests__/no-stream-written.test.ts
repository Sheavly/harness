import { appendFile, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { answerApprovals } from '../../testing/approval-answerer.fake.js';
import { ranPrompt, replyText } from '../../testing/channel-run.fake.js';
import { locatedConversation } from '../../testing/pre-channel-conversation.fake.js';
import { useReopenedPreChannel } from '../../testing/reopened-pre-channel.fake.js';
import { useSubAgentRuns } from '../../testing/sub-agent-run.fake.js';
import { FRESH_ANSWER } from '../../testing/testing.constants.js';
import type { Heard } from '../../testing/testing.types.js';

// The conversation's story is its channels: a conversation this release makes has no stream, and
// one an earlier release left reopens and goes on without writing one.

/** What a line of the old stream says of where it is: its number, time and session. */
const LINE = z.object({ seq: z.number(), at: z.number(), sessionId: z.string() });

const runs = useSubAgentRuns();
const reopening = useReopenedPreChannel();

/** What `store` yields of conversation `id`'s old stream, to its end. */
async function streamOf(params: { store: FileConversationStore; id: ConversationId }) {
  const lines: unknown[] = [];

  for await (const entry of params.store.legacyStream(params.id).read()) lines.push(entry);

  return lines;
}

/** The names of the files under a conversation's folder, relative to it. */
async function filesOf(conversation: string): Promise<string[]> {
  const found = await readdir(conversation, { recursive: true, withFileTypes: true });

  return found
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(conversation, path.join(entry.parentPath, entry.name)))
    .sort();
}

/** Whether a run's events say the conversation's storage failed. */
const storageFailed = (heard: readonly Heard[]) =>
  heard.some(
    (each) =>
      each.kind === 'entry' &&
      each.entry.type === 'event' &&
      each.entry.event.type === 'storage_failed',
  );

/** Sends a prompt to a reopened conversation and expects the answer, with no storage failure. */
async function expectsAPrompt<
  TReopened extends {
    backend: { client: Parameters<typeof ranPrompt>[0]['client'] };
    world: { id: ConversationId };
    status: number;
  },
>(reopened: TReopened): Promise<TReopened> {
  const { backend, world, status } = reopened;
  const heard = await ranPrompt({ client: backend.client, id: world.id, text: 'And now?' });

  expect(status).toBe(200);
  expect(replyText(heard)).toBe(FRESH_ANSWER);
  expect(storageFailed(heard)).toBe(false);

  return reopened;
}

describe('a conversation this release makes', () => {
  it('has no stream after a run that started a sub-agent and asked for an approval, only its channels', async () => {
    const run = await runs.ranFirst();
    const live = run.backend.conversations.get(run.id);
    const answering = await answerApprovals({
      client: run.backend.client,
      id: run.id,
      response: { decision: 'skip' },
    });

    await live.harness.approvals.request({
      callId: callIdSchema.parse('ask-1'),
      sessionId: live.harness.mainSession.id,
      tool: 'ask',
      command: 'rm -rf build',
      concerns: [],
      signal: new AbortController().signal,
    });
    await answering.stop();
    await live.harness.nodeChannels?.flush();
    await live.harness.treeChannel?.flush();
    await live.harness.usageChannel?.flush();
    await run.backend.conversations.close(run.id);

    const { conversation, workspace } = await locatedConversation({
      home: path.join(run.base, 'home'),
      id: run.id,
    });
    const files = await filesOf(conversation);
    const store = new FileConversationStore({ folder: workspace, onProblem: () => undefined });

    expect(answering.heard).toHaveLength(1);
    expect(files).not.toContain('stream.jsonl');
    expect(files).toEqual(
      expect.arrayContaining([
        'index.json',
        'history.jsonl',
        path.join('channels', 'tree.jsonl'),
        path.join('channels', `${run.main}.jsonl`),
        path.join('channels', `${run.child}.jsonl`),
      ]),
    );
    // The log file is made by its first line: the one tool error of the run (the scripted sub-agent
    // reports its status without a description), and nothing else.
    const logged = (await readFile(path.join(conversation, 'log.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line): unknown => JSON.parse(line));

    expect(logged).toMatchObject([{ event: 'tool.failed', toolName: 'report_status' }]);
    expect(await streamOf({ store, id: run.id })).toEqual([]);
  });
});

describe('a conversation an earlier release left, reopened', () => {
  it('migrates its old stream into channels and accepts a prompt', async () => {
    await expectsAPrompt(await reopening.reopened({ oldest: false }));
  });

  it('accepts a prompt when it has channels and no stream at all', async () => {
    const { world } = await expectsAPrompt(await reopening.reopenedNative());
    const { conversation } = await locatedConversation(world);

    expect(await filesOf(conversation)).not.toContain('stream.jsonl');
  });

  it('accepts a prompt and leaves its stream untouched when the stream holds a retired event', async () => {
    let before = '';
    let stream = '';
    const { backend, world, status } = await reopening.reopened({
      oldest: false,
      beforeReopen: async (folder) => {
        stream = path.join(folder, 'stream.jsonl');

        const last: unknown = JSON.parse(
          (await readFile(stream, 'utf8')).trim().split('\n').at(-1) ?? '',
        );
        const { seq, at, sessionId } = LINE.parse(last);
        // A line of an event type the current schema refuses, with the next `seq` of the stream.
        const retired = {
          seq: seq + 1,
          at,
          sessionId,
          kind: 'event',
          event: { seq: seq + 1, type: 'retired_event' },
        };

        await appendFile(stream, `${JSON.stringify(retired)}\n`);
        before = await readFile(stream, 'utf8');
      },
    });
    const heard = await ranPrompt({ client: backend.client, id: world.id, text: 'And now?' });

    await backend.conversations.closeAll();

    expect(status).toBe(200);
    expect(replyText(heard)).toBe(FRESH_ANSWER);
    expect(storageFailed(heard)).toBe(false);
    // The stream is read for the migration only: a prompt after it is never written to it.
    expect(await readFile(stream, 'utf8')).toBe(before);
  });
});
