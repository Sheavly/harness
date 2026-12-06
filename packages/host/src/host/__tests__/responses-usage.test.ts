import { expect, it } from 'vitest';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { createResponsesProvider } from '@sheavly/providers/responses/responses.helper';
import { TEST_REQUEST } from '@sheavly/providers/testing/request.constants';
import { runSession } from '@sheavly/loop/stream-agent/stream-agent.helper';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import { createHarness } from '../host.helper.js';

it.each(['response.completed', 'response.incomplete'])(
  'keeps the events the run feed tells valid when %s contains inconsistent usage',
  async (type) => {
    const invalidUsage = {
      input_tokens: 10,
      output_tokens: 0,
      input_tokens_details: { cached_tokens: 10, cache_write_tokens: 1 },
    };
    const { fetch } = fakeFetch([
      {
        type,
        response: { usage: invalidUsage, incomplete_details: { reason: 'max_output_tokens' } },
      },
    ]);
    const told: EntryEvent[] = [];
    const provider = createResponsesProvider({
      endpoint: { baseUrl: 'https://usage.test/v1', model: 'm', headers: {} },
      request: TEST_REQUEST,
      fetch,
    });
    const { sessions, mainSession } = createHarness({ provider, title: 'Invalid usage' });

    sessions.subscribeRun((record) => {
      if ('event' in record) told.push(record.event);
    });

    await expect(
      runSession({
        provider,
        tools: [],
        messages: [{ role: 'user', content: 'Hello' }],
        session: { registry: sessions, ref: mainSession },
      }),
    ).rejects.toThrow('Responses stream ended before response.completed');

    expect(told.length).toBeGreaterThan(0);
    const recordedUsage = told.flatMap((event) =>
      event.type === 'usage' ? [event.usage.tokens] : [],
    );

    expect(recordedUsage).toEqual([null]);

    for (const event of told) {
      expect(entryEventSchema.parse(JSON.parse(JSON.stringify(event)))).toEqual(event);
    }
  },
);
