import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { reply, testApi } from '../../testing/api.fake.js';
import { storeLogs } from '../../testing/logs.fake.js';
import { storedProblemLines } from '../../testing/stored-problem-lines.fake.js';

const PRIVATE_TITLE = 'private title that must not be logged';
/** A first prompt, which becomes the conversation's title. */
const PRIVATE_PROMPT = 'private prompt that titles the conversation';
/** A title a client chose with a rename. */
const PRIVATE_NAME = 'private name a client gave the conversation';

/**
 * A kept conversation whose tree channel is gone (a half form: channels with no tree and no
 * stream), closed so a reopen finds it. The reopen restores no sessions from it and says so.
 */
async function conversationWithoutTree(params: { prompt?: string } = {}) {
  const { prompt } = params;
  const root = await mkdtemp(path.join(tmpdir(), 'stored-channels-log-'));
  const store = new FileConversationStore({ folder: root, onProblem: () => undefined });
  const scripts = { first: [reply('OK')], ...(prompt && { [prompt]: [reply('OK')] }) };
  const api = testApi(scripts, store, undefined, storeLogs(store));
  const id = conversationIdSchema.parse(await api.start());

  // A first prompt titles the conversation from what was typed.
  if (prompt) for await (const _frame of api.runOf({ id, text: prompt }));

  // A node's own title is stored in its channel; the log must never repeat it.
  await store.channel({ id, channel: 'broken-1' }).append({
    channel: 'broken-1',
    cursor: 's0',
    at: 1,
    type: 'opened',
    node: { id: 'broken-1', kind: 'agent', title: PRIVATE_TITLE },
  });
  await api.conversations.close(id);
  await rm(path.join(root, 'conversations', id, 'channels', 'tree.jsonl'));

  return { root, id, api };
}

/** The lines of the conversation's `log.jsonl` that carry the event, once the sink has written them. */
async function problemLines(params: { root: string; id: string; count: number }) {
  return storedProblemLines({
    folder: path.join(params.root, 'conversations', params.id),
    count: params.count,
  });
}

describe('what a reopen logs about the stored channels of a conversation', () => {
  it('writes a warning with the conversation id, the kind and the counts, and none of what is stored', async () => {
    const { root, id, api } = await conversationWithoutTree();

    try {
      await api.conversations.reopen(id);

      const { lines, text } = await problemLines({ root, id, count: 1 });

      expect(lines[0]).toMatchObject({
        level: 'warn',
        conversationId: id,
        code: 'restore_gaps',
        reason: 'lost_sessions:0,facts_unknown:0,no_usable_tree:1',
      });
      expect(text).not.toContain(PRIVATE_TITLE);
      expect(text).not.toContain(root);
    } finally {
      await api.conversations.closeAll();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('never writes the title a first prompt gave the conversation, in a line about it or any other', async () => {
    const { root, id, api } = await conversationWithoutTree({ prompt: PRIVATE_PROMPT });

    try {
      await api.conversations.reopen(id);

      const { text } = await problemLines({ root, id, count: 1 });

      expect((await api.conversations.listStored())[0]?.title).toBe(PRIVATE_PROMPT);
      expect(text).not.toContain(PRIVATE_PROMPT);
    } finally {
      await api.conversations.closeAll();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('never writes a title a client chose, in a line about the channels or any other', async () => {
    const { root, id, api } = await conversationWithoutTree();

    try {
      await api.conversations.reopen(id);
      expect(
        (
          await api.request(`/conversations/${id}/title`, {
            method: 'PUT',
            body: { title: PRIVATE_NAME },
          })
        ).status,
      ).toBe(204);
      await api.conversations.close(id);
      await api.conversations.reopen(id);

      const { text } = await problemLines({ root, id, count: 2 });

      expect((await api.conversations.listStored())[0]?.title).toBe(PRIVATE_NAME);
      expect(text).not.toContain(PRIVATE_NAME);
    } finally {
      await api.conversations.closeAll();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('says it at every reopen while the conversation has no tree to restore from, and nothing of the stored text', async () => {
    const { root, id, api } = await conversationWithoutTree();

    try {
      await api.conversations.reopen(id);
      await api.conversations.close(id);
      await api.conversations.reopen(id);

      const { lines, text } = await problemLines({ root, id, count: 2 });

      expect(lines.map((line) => line.code)).toEqual(['restore_gaps', 'restore_gaps']);
      expect(text).not.toContain(PRIVATE_TITLE);
    } finally {
      await api.conversations.closeAll();
      await rm(root, { recursive: true, force: true });
    }
  });
});
