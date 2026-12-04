import { describe, expect, it } from 'vitest';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { ingestAttachment } from '@sheavly/core/attachment/ingest.helper';
import type { Message } from '@sheavly/protocol/message/message.types';
import { PNG_BASE64, pngFile } from '../../testing/attachments.constants.js';
import { csvFile, runAttachments } from '../../testing/attachments.fake.js';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import { AttachmentPresentationError } from '../../errors/loop.errors.js';
import { messagesWithoutAttachments, presentForProvider } from '../present-view.helper.js';

describe('messagesWithoutAttachments', () => {
  it('is the same array and the same messages when none carries attachments', () => {
    const messages: Message[] = [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b', toolCalls: [], at: 1 },
    ];
    const plain = messagesWithoutAttachments(messages);

    expect(plain).toBe(messages);
    expect(plain?.[0]).toBe(messages[0]);
  });

  it('is undefined when one message holds an attachment', async () => {
    const { messages } = await userMessage();

    expect(messagesWithoutAttachments(messages)).toBeUndefined();
  });

  it('drops an empty attachments list without keeping the field', () => {
    const [plain] =
      messagesWithoutAttachments([{ role: 'user', content: 'a', attachments: [] }]) ?? [];

    expect(plain).not.toHaveProperty('attachments');
  });
});

const providerWith = (native?: readonly string[]): Provider => ({
  native,
  async *stream() {
    yield { type: 'done', stopReason: 'end_turn' };
  },
});

async function userMessage() {
  const run = runAttachments();
  const keep = (input: Parameters<typeof ingestAttachment>[0]['input']) =>
    ingestAttachment({ types: run.types, store: run.store, input });
  const attachments = [await keep(pngFile), await keep(csvFile('a,b'))];
  const messages: Message[] = [{ role: 'user', content: 'see', attachments }];

  return { run, messages };
}

describe('presentForProvider', () => {
  it('never gives a native part to a provider that declares nothing: images are named, files text', async () => {
    const { run, messages } = await userMessage();
    const [sent] =
      (await presentForProvider({
        messages,
        provider: providerWith(),
        attachments: run,
        signal: new AbortController().signal,
      })) ?? [];

    expect(sent).not.toHaveProperty('attachments');
    expect(sent?.content).toContain('[image: 1x1 png]');
    expect(sent?.content).toContain('a,b');
    expect(JSON.stringify(sent)).not.toContain(PNG_BASE64);
  });

  it('gives an image as it is only to a provider that declares its type', async () => {
    const { run, messages } = await userMessage();
    const [sent] =
      (await presentForProvider({
        messages,
        provider: providerWith(['image/png']),
        attachments: run,
        signal: new AbortController().signal,
      })) ?? [];

    expect(sent).toMatchObject({ attachments: [{ data: PNG_BASE64 }] });
  });

  it('wraps what a store throws that is not an AttachmentError: a fixed message, the original as cause', async () => {
    const { run, messages } = await userMessage();
    const failure = new Error('EACCES: /home/gustaf/.sheavly/attachments/x');
    const store: AttachmentStore = {
      put: (params) => run.store.put(params),
      read: (ref) => run.store.read(ref),
      delete: (ref) => run.store.delete(ref),
      info: () => Promise.reject(failure),
    };
    const caught = await presentForProvider({
      messages,
      provider: providerWith(),
      attachments: { types: run.types, store },
      signal: new AbortController().signal,
    }).catch((caughtError: unknown) => caughtError);

    expect(caught).toBeInstanceOf(AttachmentPresentationError);
    expect((caught as Error).message).toBe('attachments could not be presented');
    expect((caught as Error).message).not.toContain('gustaf');
    expect((caught as Error).cause).toBe(failure);
  });

  it('follows the provider’s own list, read at the call: none means everything is text or named', async () => {
    const { run, messages } = await userMessage();
    const [sent] =
      (await presentForProvider({
        messages,
        provider: providerWith([]),
        attachments: run,
        signal: new AbortController().signal,
      })) ?? [];

    expect(sent).not.toHaveProperty('attachments');
    expect(sent?.content).toContain('[image: 1x1 png]');
  });

  it('answers undefined when the run was aborted, so the loop ends it as interrupted', async () => {
    const { run, messages } = await userMessage();

    expect(
      await presentForProvider({
        messages,
        provider: providerWith(),
        attachments: run,
        signal: AbortSignal.abort(),
      }),
    ).toBeUndefined();
  });

  it('shows only references without a store, and does not change the messages it was given', async () => {
    const { messages } = await userMessage();
    const before = structuredClone(messages);
    const [sent] =
      (await presentForProvider({
        messages,
        provider: providerWith(),
        attachments: undefined,
        signal: new AbortController().signal,
      })) ?? [];

    expect(sent?.content.match(/\[attachment unavailable\] attachment=/g)).toHaveLength(2);
    expect(sent).not.toHaveProperty('attachments');
    expect(messages).toEqual(before);
  });
});
