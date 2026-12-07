import { describe, expect, it } from 'vitest';
import { collect, fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { formatHarnessNotice } from '@sheavly/core/notice/notice.utils';
import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import type { HarnessNotice } from '@sheavly/protocol/notice/notice.types';
import { providerRequest } from '../../testing/provider-request.fake.js';
import { TEST_REQUEST } from '../../testing/request.constants.js';
import { createResponsesProvider } from '../responses.helper.js';

const notice: HarnessNotice = { kind: 'context-usage', context: { window: 5 } };
const callId = callIdSchema.parse('c1');
const history: ProviderMessage[] = [
  { role: 'user', content: 'hi' },
  { role: 'assistant', content: 'looking', toolCalls: [{ id: callId, name: 'f', input: {} }] },
  { role: 'tool', toolCallId: callId, content: 'found', isError: false },
];

/** The `input` the provider sends for `history` and a trailing notice. */
async function sentInput(typedMessages: boolean | undefined, explicitCache?: boolean) {
  const { fetch, requests } = fakeFetch([{ type: 'response.output_text.delta', delta: 'ok' }]);
  const provider = createResponsesProvider({
    endpoint: { baseUrl: 'https://typed.test/v1', model: 'local', headers: {} },
    fetch,
    typedMessages,
    explicitCache,
    request: TEST_REQUEST,
  });

  await collect(provider.stream(providerRequest({ messages: history, notices: [notice] })));

  return requests[0]?.body.input;
}

const items = (type: object) => [
  { ...type, role: 'user', content: 'hi' },
  { ...type, role: 'assistant', content: 'looking' },
  { type: 'function_call', call_id: 'c1', name: 'f', arguments: '{}' },
  { type: 'function_call_output', call_id: 'c1', output: 'found' },
  { ...type, role: 'user', content: formatHarnessNotice(notice) },
];

describe('Responses typedMessages', () => {
  it('types the user, assistant and notice items, and leaves the function items as they are', async () => {
    expect(await sentInput(true)).toStrictEqual(items({ type: 'message' }));
  });

  it('sends no type on any message item by default, as the API allows', async () => {
    expect(await sentInput(undefined)).toStrictEqual(items({}));
    expect(await sentInput(false)).toStrictEqual(items({}));
  });

  it('keeps the type next to the content blocks when explicit caching is on', async () => {
    const input = (await sentInput(true, true)) as Record<string, unknown>[];

    expect(input[0]).toMatchObject({ type: 'message', role: 'user' });
    expect(Array.isArray(input[0]?.content)).toBe(true);
    expect(input[3]).toMatchObject({ type: 'function_call_output', call_id: 'c1' });
  });
});
