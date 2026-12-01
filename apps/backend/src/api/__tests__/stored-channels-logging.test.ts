import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { reply, testApi } from '../../testing/api.fake.js';
import { storeLogs } from '../../testing/logs.fake.js';

const PRIVATE_TITLE = 'private title that must not be logged';
/** A first prompt, which becomes the conversation's title. */
const PRIVATE_PROMPT = 'private prompt that titles the conversation';
/** A title a client chose with a rename. */
const PRIVATE_NAME = 'private name a client gave the conversation';

const loggedSchema = z.looseObject({
  event: z.string(),
  level: z.string(),
  conversationId: z.string(),
  code: z.string().optional(),
  channels: z.string().optional(),
  count: z.number().optional(),
});

/** A kept conversation with an agent channel that cannot be read, closed so a reopen finds it. */
async function conversationWithUnreadableChannel(params: { prompt?: string } = {}) {
  const { prompt } = params;
  const root = await mkdtemp(path.join(tmpdir(), 'stored-channels-log-'));
  const store = new FileConversationStore({ folder: root, onProblem: () => undefined });
  const scripts = { first: [reply('OK')], ...(prompt && { [prompt]: [reply('OK')] }) };
  const api = testApi(scripts, store, undefined, storeLogs(store));
  const id = conversationIdSchema.parse(await api.start());
  const log = store.channel({ id, channel: 'broken-1' });

  // A first prompt titles the conversation from what was typed.
  if (prompt) for await (const _frame of api.runOf({ id, text: prompt }));

  // A numbered channel's node with a byte cursor: the migration cannot read it.
  await log.append({
    channel: 'broken-1',
    cursor: 'b0',
    at: 1,
    type: 'opened',
    node: { id: 'broken-1', kind: 'agent', title: PRIVATE_TITLE },
  });
  // Closed, so the repair of lost channels that follows the migration writes nothing to it.
  await log.append({ channel: 'broken-1', cursor: 'b0', at: 2, type: 'closed' });
  await api.conversations.close(id);

  return { root, id, api };
}

/** The lines of the conversation's `log.jsonl` that carry the event, once the sink has written them. */
async function problemLines(params: { root: string; id: string; count: number }) {
  return vi.waitFor(async () => {
    const text = await readFile(
      path.join(params.root, 'conversations', params.id, 'log.jsonl'),
      'utf8',
    );
    const lines = text
      .trim()
      .split('\n')
      .map((line) => loggedSchema.parse(JSON.parse(line)))
      .filter((line) => line.event === 'conversation.stored_channels_problem');

    expect(lines).toHaveLength(params.count);

    return { lines, text };
  });
}

describe('what a reopen logs about the stored channels of a conversation', () => {
  it('writes a warning with the conversation id, the kind, the channel ids and the count, and none of what is stored', async () => {
    const { root, id, api } = await conversationWithUnreadableChannel();

    try {
      await api.conversations.reopen(id);

      const { lines, text } = await problemLines({ root, id, count: 1 });

      expect(lines[0]).toMatchObject({
        level: 'warn',
        conversationId: id,
        code: 'unreadable',
        channels: 'broken-1',
        count: 1,
      });
      expect(text).not.toContain(PRIVATE_TITLE);
      expect(text).not.toContain(root);
    } finally {
      await api.conversations.closeAll();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('never writes the title a first prompt gave the conversation, in a line about it or any other', async () => {
    const { root, id, api } = await conversationWithUnreadableChannel({ prompt: PRIVATE_PROMPT });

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
    const { root, id, api } = await conversationWithUnreadableChannel();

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

  it('writes the next open’s skip as its own kind, and says again nothing of the stored text', async () => {
    const { root, id, api } = await conversationWithUnreadableChannel();

    try {
      await api.conversations.reopen(id);
      await api.conversations.close(id);
      await api.conversations.reopen(id);

      const { lines, text } = await problemLines({ root, id, count: 2 });

      expect(lines.map((line) => line.code)).toEqual(['unreadable', 'skipped_known_unreadable']);
      expect(lines[1]).toMatchObject({ channels: 'broken-1', count: 1 });
      expect(text).not.toContain(PRIVATE_TITLE);
    } finally {
      await api.conversations.closeAll();
      await rm(root, { recursive: true, force: true });
    }
  });
});
