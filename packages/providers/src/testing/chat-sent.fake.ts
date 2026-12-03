import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { chatCall, chatFrame, chatTransport } from './chat-completions.fake.js';

/** Test-only: the `messages` each history was sent as, one Chat Completions request per history. */
export async function sentChatMessages(...histories: ProviderMessage[][]) {
  const { provider, requests } = chatTransport({
    responses: histories.map(() => [chatFrame({ delta: { content: 'ok' }, finish: 'stop' })]),
  });

  for (const messages of histories) {
    await collect(provider.stream(chatCall({ messages, instructions: undefined })));
  }

  return requests.map((request) => request.body.messages as Record<string, unknown>[]);
}
