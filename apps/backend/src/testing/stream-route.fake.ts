import { readSseFrames } from '@sheavly/client/client/sse.helper';
import { ENTRY_EVENT } from '@sheavly/protocol/api/api.constants';
import { runEnd } from '@sheavly/protocol/status/run-end.utils';
import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';
import { streamEntrySchema } from '@sheavly/protocol/stream/stream.validator';
import type { TestRequest } from './testing.types.js';

/**
 * Test-only: the entries of the conversation stream's body (`QUERY /conversations/{id}/stream`),
 * in order, each with its frame's `id` as `cursor`. For a test of the stream route itself: no
 * client reads that route any more, so the route's framing is read here, from the same SSE frames.
 */
export async function* streamEntries(body: ReadableStream<Uint8Array> | null): AsyncGenerator<{
  cursor: string;
  entry: StreamEntry;
}> {
  for await (const { event, cursor, data } of readSseFrames({
    body,
    route: 'streamConversation',
  })) {
    if (cursor === undefined || event !== ENTRY_EVENT || data === undefined) continue;

    yield { cursor, entry: streamEntrySchema.parse(JSON.parse(data)) };
  }
}

/**
 * Test-only: sends `text` to conversation `id` through the API, as a client does, and yields the
 * frames of its run from the conversation's stream, opened before the send: from its
 * `prompt_started` to the main session's `done`. A refusal of the send throws. For a test of the
 * stream route itself.
 */
export async function* streamedRun(params: {
  request: (path: string, init?: TestRequest) => Promise<Response>;
  id: string;
  text: string;
}): AsyncGenerator<{ cursor: string; entry: StreamEntry }> {
  const { request, id, text } = params;
  const stream = await request(`/conversations/${id}/stream`, { method: 'QUERY', body: {} });
  const sent = await request(`/conversations/${id}/prompts`, { method: 'POST', body: { text } });

  if (!sent.ok) {
    await stream.body?.cancel();
    throw new Error(`sending failed: ${String(sent.status)} ${await sent.text()}`);
  }

  let started = false;

  try {
    for await (const frame of streamEntries(stream.body)) {
      const { entry } = frame;

      started ||=
        entry.kind === 'queue' &&
        entry.update.type === 'prompt_started' &&
        entry.update.text === text;
      if (!started) continue;
      yield frame;
      if (runEnd(entry) !== undefined) return;
    }
  } finally {
    await stream.body?.cancel();
  }
}
