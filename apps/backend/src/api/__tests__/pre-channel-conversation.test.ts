import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { oldStreamOf } from '@sheavly/runtime/testing/old-stream.fake';
import { conversationFilesOf } from '@sheavly/storage/conversation-format/conversation-files.helper';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { testBackend } from '../../testing/backend.fake.js';
import { preChannelConversation } from '../../testing/pre-channel-conversation.fake.js';
import { useSubAgentRuns } from '../../testing/sub-agent-run.fake.js';

// The conversation the releases before the channel layout left: what it holds, what it lacks, and
// that the backend reopens it with its history intact (its transcript is not asserted here).

const runs = useSubAgentRuns();

describe('a conversation stored before the channel layout', () => {
  it('has its stream, histories, command output and an index of the mode era, and no channels', async () => {
    const world = await preChannelConversation({ run: await runs.ranFirst() });
    const names = await readdir(world.conversation);
    const index: unknown = JSON.parse(
      await readFile(path.join(world.conversation, 'index.json'), 'utf8'),
    );
    const stream = (await readFile(path.join(world.conversation, 'stream.jsonl'), 'utf8')).split(
      '\n',
    );

    expect(names).toEqual(
      expect.arrayContaining(['index.json', 'stream.jsonl', 'history.jsonl', 'agents', 'outputs']),
    );
    expect(names.filter((name) => name.startsWith('channels'))).toEqual([]);
    await expect(stat(path.join(world.conversation, 'channels'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await readdir(path.join(world.conversation, 'agents'))).toEqual([
      `${world.agentSession}.history.jsonl`,
    ]);
    expect(await readFile(world.outputLog, 'utf8')).toBe('built\n');
    expect(index).toHaveProperty('mode');
    expect(index).not.toHaveProperty('effort');
    // One line of the stream is of the old form, and the rest are not.
    expect(stream.filter((line) => line.includes('"mode"'))).toHaveLength(1);
  });

  it('is read by the step’s own stream reader, and its history is intact', async () => {
    const world = await preChannelConversation({ run: await runs.ranFirst() });
    const store = new FileConversationStore({
      folder: world.workspace,
      onProblem: (problem) => {
        throw new Error(`unusable stored file: ${problem.message}`);
      },
    });
    const kept = (await store.list()).find((each) => each.id === world.id);
    const seqs: number[] = [];
    const agent: number[] = [];

    const files = conversationFilesOf({ id: world.id, folder: world.conversation, store });

    for await (const entry of oldStreamOf(files)) seqs.push(entry.seq);

    for await (const record of store.history({ id: world.id }).read()) seqs.push(record.seq);

    for await (const record of store
      .history({
        id: world.id,
        session: world.agentSession,
      })
      .read()) {
      agent.push(record.seq);
    }

    expect(kept).toMatchObject({ id: world.id });
    expect(seqs.length).toBeGreaterThan(4);
    expect(agent.length).toBeGreaterThan(0);
    expect(await store.channels(world.id)).toEqual([]);
  });

  it('is reopened by a backend that finds no channels, and its history is intact', async () => {
    const world = await preChannelConversation({ run: await runs.ranFirst() });
    const backend = testBackend({
      home: world.home,
      workspace: world.project,
      fetch: fakeFetch([]).fetch,
    });
    const reopened = await backend.call(`/stored-conversations/${world.id}/reopen`, {
      method: 'POST',
    });
    const after = await (await backend.call(`/conversations/${world.id}/messages`)).json();

    expect(reopened.status).toBe(200);
    expect(JSON.stringify(after)).toContain('Inspect the project');
    expect(JSON.stringify(after)).toContain('Reading the notes.');
    await backend.conversations.closeAll();
  });
});
