import { describe, expect, it } from 'vitest';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { PIXEL_PNG_BASE64 } from '../../testing/attachment-conversations.constants.js';
import {
  attachmentConversations,
  firstRef,
  pngInput,
  startPrompted,
} from '../../testing/attachment-conversations.fake.js';
import { idle } from '../../testing/held-conversations.fake.js';
import { DEFAULT_CONVERSATION_TITLE } from '../conversations.constants.js';

/** The entries of conversation `id`'s main agent channel, as the store kept them. */
async function mainChannel(params: {
  made: ReturnType<typeof attachmentConversations>;
  store: MemoryConversationStore;
  id: ConversationId;
}) {
  const { made, store, id } = params;
  const { harness } = made.conversations.get(id);
  const node = harness.sessions.nodeIdOf(harness.mainSession.id) as string;
  const entries: Record<string, unknown>[] = [];

  for await (const entry of store.channel({ id, channel: node }).read(undefined)) {
    entries.push(entry);
  }

  return entries;
}

describe('what a prompt with attachments leaves on the stored channels', () => {
  it('says on the agent’s channel which files the prompt carried, as references with their name, type and size', async () => {
    const store = new MemoryConversationStore();
    const made = attachmentConversations({ store });
    const id = await startPrompted({
      made,
      text: 'see this',
      attachments: [pngInput('shot.png')],
    });
    const started = (await mainChannel({ made, store, id })).filter(
      (entry) => entry.type === 'run_started',
    );

    expect(started).toMatchObject([
      {
        cause: 'prompt',
        text: 'see this',
        attachments: [{ mediaType: 'image/png', name: 'shot.png', bytes: 70 }],
      },
    ]);
    expect(JSON.stringify(started)).not.toContain(PIXEL_PNG_BASE64);
  });

  it('says the same for a prompt of only an attachment, whose text is empty', async () => {
    const store = new MemoryConversationStore();
    const made = attachmentConversations({ store });
    const id = await startPrompted({ made, text: '', attachments: [pngInput()] });

    expect(
      (await mainChannel({ made, store, id })).find((entry) => entry.type === 'run_started'),
    ).toMatchObject({ cause: 'prompt', text: '', attachments: [{ name: 'pixel.png' }] });
  });
});

describe('a conversation with attachments, reopened after a restart', () => {
  it('restores the user message with its references, and they resolve again from the conversation’s store', async () => {
    const store = new MemoryConversationStore();
    const first = attachmentConversations({ store });
    const id = await startPrompted({ made: first, text: 'a picture', attachments: [pngInput()] });
    const [before] = first.conversations.messages(id);
    const ref = firstRef(before);

    await first.conversations.close(id);

    // A restart: new objects over the same stored conversation.
    const second = attachmentConversations({ store });

    await second.conversations.reopen(id);

    const [after] = second.conversations.messages(id);

    expect(after).toEqual(before);
    expect(await second.attachmentsOf(id)?.store.info(ref.attachment)).toEqual(ref);
    expect((await second.attachmentsOf(id)?.store.read(ref.attachment))?.bytes.byteLength).toBe(70);

    // A prompt after the restart reaches the model with the earlier file still in its history.
    await second.conversations.submit({ id, prompt: { text: 'and then?' } });
    await idle({ conversations: second.conversations, id });

    expect(JSON.stringify(second.sent.at(-1))).toContain(ref.attachment);
  });

  it('keeps the title a prompt of only an attachment gave, never blank', async () => {
    const store = new MemoryConversationStore();
    const first = attachmentConversations({ store });
    const id = await startPrompted({
      made: first,
      text: '',
      attachments: [pngInput('notes.png')],
    });

    await first.conversations.close(id);

    const second = attachmentConversations({ store });

    await second.conversations.reopen(id);

    expect(second.conversations.list()[0]?.title).toBe('notes.png (image/png, 70 B)');
    expect((await second.conversations.listStored())[0]?.title).toBe('notes.png (image/png, 70 B)');
  });

  it('titles a reopened conversation that has no title yet from the files of its first message', async () => {
    const store = new MemoryConversationStore();
    const first = attachmentConversations({ store });
    const id = await startPrompted({ made: first, text: '', attachments: [pngInput('x.png')] });

    await first.conversations.close(id);

    // An index from before titles: its title is the default, so the history titles it.
    const [entry] = await store.list();

    if (!entry) throw new Error('The conversation was not stored');

    const { titleSource: _source, ...older } = entry;

    await store.writeIndex({ ...older, title: DEFAULT_CONVERSATION_TITLE });

    const second = attachmentConversations({ store });

    await second.conversations.reopen(id);

    expect(second.conversations.list()[0]?.title).toBe('x.png (image/png, 70 B)');
  });
});

describe('a new conversation seeded with history', () => {
  it('is refused when the history holds attachments: a reference belongs to the conversation that stored it', async () => {
    const made = attachmentConversations();
    const ref: StoredAttachment = {
      attachment: attachmentRefSchema.parse(crypto.randomUUID()),
      mediaType: 'image/png',
      bytes: 70,
    };
    const histories: HistoryMessage[][] = [
      [{ role: 'user', content: 'x', attachments: [ref] }],
      [
        {
          role: 'tool',
          toolCallId: callIdSchema.parse('c1'),
          content: 'x',
          attachments: [ref],
          isError: false,
        },
      ],
    ];

    for (const messages of histories) {
      await expect(made.conversations.start({ messages })).rejects.toMatchObject({
        reason: 'bad_request',
      });
    }

    expect(made.conversations.list()).toEqual([]);
  });

  it('is started from history without attachments as before', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start({
      messages: [{ role: 'user', content: 'earlier' }],
    });

    expect(made.conversations.messages(id)).toEqual([{ role: 'user', content: 'earlier' }]);
  });
});
