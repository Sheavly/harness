import { describe, expect, it } from 'vitest';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { MAX_INLINE_ATTACHMENT_BASE64_CHARS } from '@sheavly/protocol/attachment/attachment.constants';
import type { AttachmentInput } from '@sheavly/protocol/attachment/attachment.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { PIXEL_PNG_BASE64 } from '../../testing/attachment-conversations.constants.js';
import {
  attachmentConversations,
  firstRef,
  forgedInput,
  pngInput,
  storeAfterPut,
  userAttachments,
} from '../../testing/attachment-conversations.fake.js';
import { follow, idle } from '../../testing/held-conversations.fake.js';
import type { Conversations } from '../conversations.service.js';

const PIXEL_BYTES = Buffer.from(PIXEL_PNG_BASE64, 'base64').length;
const NOT_A_PNG = Buffer.from('definitely not an image').toString('base64');

/** Submits `prompt` and waits for its run to end. */
async function ask(params: {
  conversations: Conversations;
  id: ConversationId;
  prompt: Parameters<Conversations['submit']>[0]['prompt'];
}) {
  const answer = await params.conversations.submit({ id: params.id, prompt: params.prompt });

  await idle(params);

  return answer;
}

/** What submitting a prompt with `attachments` to conversation `id` is rejected with. */
function refusal(params: {
  made: ReturnType<typeof attachmentConversations>;
  id: ConversationId;
  attachments: AttachmentInput[];
}) {
  const { made, id, attachments } = params;

  return expect(made.conversations.submit({ id, prompt: { text: 'x', attachments } })).rejects;
}

/** The entries of a run or of the queue: what a prompt that started leaves on the stream. */
const runEntries = (entries: ReturnType<typeof follow>) =>
  entries.filter((entry) => entry.kind === 'event' || entry.kind === 'queue');

/** What a refused prompt must have left: no history, no stream entry of a run, no model call. */
function expectNothingStarted(params: {
  made: ReturnType<typeof attachmentConversations>;
  id: ConversationId;
  entries: ReturnType<typeof follow>;
}) {
  const { made, id, entries } = params;

  expect(made.conversations.messages(id)).toEqual([]);
  expect(runEntries(entries)).toEqual([]);
  expect(made.prompts).toEqual([]);
  expect(made.conversations.get(id).conversation.state).toBe('idle');
}

describe('a prompt that carries attachments', () => {
  it('stores an inline file before the run and gives the user message only its reference', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const entries = follow({ conversations: made.conversations, id });

    await ask({ ...made, id, prompt: { text: 'look at this', attachments: [pngInput()] } });

    const [user] = made.conversations.messages(id);
    const kept = userAttachments(user);

    expect(kept).toEqual([
      {
        attachment: expect.any(String) as string,
        mediaType: 'image/png',
        name: 'pixel.png',
        bytes: PIXEL_BYTES,
        facts: { width: 1, height: 1 },
      },
    ]);
    // What the store knows is what the message holds.
    expect(await made.attachmentsOf(id)?.store.info(firstRef(user).attachment)).toEqual(kept[0]);
    // History, the stream and what the host keeps carry the reference and never the bytes.
    expect(JSON.stringify(made.conversations.messages(id))).not.toContain(PIXEL_PNG_BASE64);
    expect(JSON.stringify(entries)).not.toContain(PIXEL_PNG_BASE64);
  });

  it('runs a prompt of only an attachment, and titles the conversation by the file, never blank', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();

    await ask({ ...made, id, prompt: { text: '', attachments: [pngInput('screenshot.png')] } });

    expect(made.conversations.messages(id)[0]).toMatchObject({ role: 'user', content: '' });
    expect(made.conversations.list()[0]?.title).toBe('screenshot.png (image/png, 70 B)');
  });

  it('reuses a file of the same conversation by its reference, with the record the store holds', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();

    await ask({ ...made, id, prompt: { text: 'one', attachments: [pngInput()] } });

    const [first] = made.conversations.messages(id);
    const ref = firstRef(first);

    // A client adds claims of its own to the reference: none of them is read.
    const claim = { attachment: ref.attachment, bytes: 1, mediaType: 'image/gif' };

    await ask({ ...made, id, prompt: { text: 'again', attachments: [claim] } });

    const second = made.conversations.messages(id).find((m) => m.role === 'user' && m !== first);

    expect(userAttachments(second)).toEqual([ref]);
    expect(made.attachmentsOf(id)?.store).toBeInstanceOf(MemoryAttachments);
    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(1);
  });

  it('refuses a reference that is not this conversation’s, and the forged one, before anything starts', async () => {
    const made = attachmentConversations();
    const mine = await made.conversations.start();
    const other = await made.conversations.start();
    const entries = follow({ conversations: made.conversations, id: other });

    await ask({ ...made, id: mine, prompt: { text: 'mine', attachments: [pngInput()] } });

    const [user] = made.conversations.messages(mine);
    const theirs = { attachment: firstRef(user).attachment };

    for (const input of [theirs, forgedInput()]) {
      await expect(
        made.conversations.submit({
          id: other,
          prompt: { text: 'smuggled', attachments: [input] },
        }),
      ).rejects.toMatchObject({ name: 'AttachmentError', reason: 'not_found' });
    }

    // The other conversation's store never held it: its prompts started nothing.
    expect(made.conversations.messages(other)).toEqual([]);
    expect(runEntries(entries)).toEqual([]);
    // Only the first conversation's model was called, and it was shown a placeholder with the
    // reference, never bytes.
    expect(made.prompts).toHaveLength(1);
    expect(made.prompts[0]).toContain('[image: 1x1 png] attachment=');
  });
});

describe('a prompt whose attachments cannot be kept', () => {
  it('rejects a media type the run does not take, storing nothing and starting nothing', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const entries = follow({ conversations: made.conversations, id });

    await refusal({
      made,
      id,
      attachments: [pngInput(), { mediaType: 'application/pdf', data: NOT_A_PNG }],
    }).toMatchObject({ name: 'AttachmentError', reason: 'unsupported_type' });
    // The kind of file is checked for every input before the first is stored.
    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(0);
    expectNothingStarted({ made, id, entries });
  });

  it('rejects bytes that are not the type they claim, and leaves the conversation usable', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const wrong = { mediaType: 'image/png', data: NOT_A_PNG };

    await refusal({ made, id, attachments: [wrong] }).toMatchObject({
      reason: 'invalid_attachment',
    });
    expect(made.conversations.messages(id)).toEqual([]);

    await ask({ ...made, id, prompt: { text: 'still works' } });

    expect(made.prompts).toEqual(['still works']);
  });

  it('rejects a hostile media type and a hostile name as not well formed', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();

    for (const attachment of [
      { mediaType: 'IMAGE/PNG; charset=evil', data: PIXEL_PNG_BASE64 },
      { mediaType: 'image/png', name: '../../etc/passwd', data: PIXEL_PNG_BASE64 },
      { mediaType: 'image/png', name: 'photo\u202egpj.exe', data: PIXEL_PNG_BASE64 },
    ]) {
      await refusal({ made, id, attachments: [attachment] }).toMatchObject({
        name: 'AttachmentError',
      });
    }

    expect(made.conversations.messages(id)).toEqual([]);
    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(0);
  });

  it('refuses 21 attachments and too much inline data before decoding or storing any', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const big = 'A'.repeat(MAX_INLINE_ATTACHMENT_BASE64_CHARS);

    const invalid = { reason: 'invalid_attachment' };

    await refusal({
      made,
      id,
      attachments: Array.from({ length: 21 }, () => pngInput()),
    }).toMatchObject(invalid);
    // Each file is allowed alone; four of them are over what one message may hold.
    await refusal({
      made,
      id,
      attachments: Array.from({ length: 4 }, () => ({ mediaType: 'image/png', data: big })),
    }).toMatchObject(invalid);
    // One file over its own bound, checked before the base64 is read.
    await refusal({
      made,
      id,
      attachments: [{ mediaType: 'image/png', data: `${big}AAAA` }],
    }).toMatchObject(invalid);
    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(0);
    expect(made.conversations.messages(id)).toEqual([]);
  });

  it('refuses a prompt with attachments in a conversation that keeps none', async () => {
    const made = attachmentConversations({ without: true });
    const id = await made.conversations.start();

    await refusal({ made, id, attachments: [pngInput()] }).toMatchObject({
      reason: 'bad_request',
    });
    expect(made.conversations.messages(id)).toEqual([]);
  });

  it('refuses a file past the quota with a user-actionable error, and takes back the files stored before it', async () => {
    const made = attachmentConversations({ storeFor: () => new MemoryAttachments(1) });
    const id = await made.conversations.start();
    const entries = follow({ conversations: made.conversations, id });

    const quota = { reason: 'quota_exceeded' };

    await refusal({
      made,
      id,
      attachments: [pngInput('a.png'), pngInput('b.png')],
    }).toMatchObject(quota);
    expectNothingStarted({ made, id, entries });
    // The first file was deleted again, so the failed prompt took none of the quota: the next
    // prompt with one file fits.
    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(0);
    await ask({ ...made, id, prompt: { text: 'fits', attachments: [pngInput()] } });
    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(1);
  });

  it('leaves nothing behind when the last of several files is not the type it claims', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();

    for (let round = 0; round < 3; round += 1) {
      await refusal({
        made,
        id,
        attachments: [pngInput(), pngInput(), { mediaType: 'image/png', data: NOT_A_PNG }],
      }).toMatchObject({ reason: 'invalid_attachment' });
    }

    expect((made.attachmentsOf(id)?.store as MemoryAttachments).size).toBe(0);
  });

  it('deletes what a prompt stored when its run cannot start, and never what a message holds', async () => {
    const kept = new MemoryAttachments();
    let closeMainConversation: () => Promise<void> = async () => undefined;
    // The conversation ends between the upload and the send, as a delete or a close would.
    const made = attachmentConversations({
      storeFor: () => storeAfterPut(kept, () => closeMainConversation()),
    });
    const id = await made.conversations.start();

    await ask({ ...made, id, prompt: { text: 'one', attachments: [pngInput()] } });

    const held = firstRef(made.conversations.messages(id)[0]);

    closeMainConversation = () => made.conversations.get(id).conversation.close();

    await expect(
      made.conversations.send({
        id,
        prompt: { text: 'two', attachments: [pngInput(), { attachment: held.attachment }] },
      }),
    ).rejects.toMatchObject({ reason: 'session_ended' });
    // The new file is gone; the one a message holds, named again, is not.
    expect(kept.size).toBe(1);
    expect((await kept.info(held.attachment)).attachment).toBe(held.attachment);
  });

  it('stops the prompt when its signal aborts while the files are stored, with a refusal and not an internal error, before any history entry', async () => {
    const abort = new AbortController();
    const kept = new MemoryAttachments();
    const made = attachmentConversations({
      storeFor: () =>
        storeAfterPut(kept, () => abort.abort(new DOMException('stopped', 'AbortError'))),
    });
    const id = await made.conversations.start();
    const entries = follow({ conversations: made.conversations, id });

    await expect(
      made.conversations.submit({
        id,
        prompt: { text: 'x', attachments: [pngInput()] },
        signal: abort.signal,
      }),
    ).rejects.toMatchObject({ name: 'ConversationsError', reason: 'bad_request' });
    expectNothingStarted({ made, id, entries });
    // The file the put kept before the abort was taken back.
    expect(kept.size).toBe(0);
  });

  it('lets a run go on when the signal of the request that sent it aborts once the prompt started', async () => {
    const made = attachmentConversations({ held: [1] });
    const id = await made.conversations.start();
    const request = new AbortController();

    await made.conversations.submit({ id, prompt: { text: 'go' }, signal: request.signal });
    await until(() => made.prompts.length === 1);
    // The answer was given: the request ends, and its signal with it. The run is not the request's.
    request.abort();
    made.release(1);
    await idle({ conversations: made.conversations, id });

    expect(made.conversations.messages(id).at(-1)).toMatchObject({
      role: 'assistant',
      content: 'ok',
    });
  });

  it('keeps nothing of a rejected prompt in a kept conversation’s history', async () => {
    const store = new MemoryConversationStore();
    const made = attachmentConversations({ store });
    const id = await made.conversations.start();

    await refusal({
      made,
      id,
      attachments: [{ mediaType: 'image/png', data: NOT_A_PNG }],
    }).toMatchObject({ reason: 'invalid_attachment' });

    const logged: unknown[] = [];

    for await (const record of store.history({ id }).read(undefined)) logged.push(record);

    expect(logged).toEqual([]);
  });
});
