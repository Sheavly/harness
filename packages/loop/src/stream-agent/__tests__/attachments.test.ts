import { describe, expect, it } from 'vitest';
import { defineHook } from '@sheavly/core/hook/hook.utils';
import type { AttachmentStore, RunAttachments } from '@sheavly/core/attachment/attachment.types';
import { ingestAttachment } from '@sheavly/core/attachment/ingest.helper';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { StreamEvent } from '@sheavly/core/message/message.types';
import type {
  NativeLimits,
  Provider,
  ProviderRequest,
} from '@sheavly/core/provider/provider.types';
import type { InlineAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { AgentEvent } from '@sheavly/protocol/event/event.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { PNG_BASE64, pngFile } from '../../testing/attachments.constants.js';
import { csvFile, runAttachments, shoot, shootCall } from '../../testing/attachments.fake.js';
import { runAgent, streamAgent } from '../stream-agent.helper.js';

/** `run`, whose store answers `info` as given and everything else as it does. */
function withInfo(run: RunAttachments, info: AttachmentStore['info']): RunAttachments {
  return {
    ...run,
    store: {
      put: (params) => run.store.put(params),
      read: (ref) => run.store.read(ref),
      delete: (ref) => run.store.delete(ref),
      info,
    },
  };
}

const answer: StreamEvent[] = [
  { type: 'text_delta', text: 'ok' },
  { type: 'done', stopReason: 'end_turn' },
];
const shootTurn: StreamEvent[] = [
  { type: 'tool_call', call: shootCall },
  { type: 'done', stopReason: 'tool_use' },
];

/** A provider that plays `turns`, keeps every request, and takes what `native` says at each call. */
function capture(params: {
  turns: StreamEvent[][];
  native?: () => readonly string[] | undefined;
  limits?: () => NativeLimits | undefined;
}) {
  const requests: ProviderRequest[] = [];
  const provider: Provider = {
    get native() {
      return params.native?.();
    },
    get nativeLimits() {
      return params.limits?.();
    },
    async *stream(request) {
      requests.push(request);
      yield* params.turns[requests.length - 1] ?? answer;
    },
  };

  return { provider, requests };
}

/**
 * A run in which the model calls `shoot` once, returning `files`, then answers: the tool message
 * history holds, and the text of the tool message the model was sent on its next call.
 */
async function shootingRun(params: {
  files: InlineAttachment[];
  run: RunAttachments;
  limits?: () => NativeLimits | undefined;
}) {
  const { provider, requests } = capture({
    turns: [shootTurn, answer],
    ...(params.limits && { limits: params.limits }),
  });
  const history = await runAgent({
    provider,
    tools: [shoot(params.files)],
    messages: [{ role: 'user', content: 'shoot' }],
    attachments: params.run,
  });
  const tool = history.find((message) => message.role === 'tool');
  const sentResult = requests[1]?.messages.find((message) => message.role === 'tool')?.content;

  return { tool, sentResult };
}

const userWith = async (
  run: RunAttachments,
  inputs: Parameters<typeof ingestAttachment>[0]['input'][],
) => {
  const attachments = await Promise.all(
    inputs.map((input) => ingestAttachment({ types: run.types, store: run.store, input })),
  );

  return {
    history: [{ role: 'user', content: 'look', attachments } satisfies HistoryMessage],
    attachments,
  };
};

describe('a user message with attachments reaches the provider resolved', () => {
  it('still calls the model, with the image named, for a provider that declares no native type', async () => {
    const run = runAttachments();
    const { history, attachments } = await userWith(run, [pngFile]);
    const { provider, requests } = capture({ turns: [answer] });
    const events: AgentEvent[] = [];

    await runAgent({
      provider,
      tools: [],
      messages: history,
      attachments: run,
      onEvent: (event) => events.push(event),
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.messages[0]).not.toHaveProperty('attachments');
    expect(requests[0]?.messages[0]?.content).toContain(
      `[image: 1x1 png] attachment=${attachments[0]?.attachment}`,
    );
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'completed' });
  });

  it('as bytes for a type the provider declares, never as a reference', async () => {
    const run = runAttachments();
    const { history, attachments } = await userWith(run, [pngFile]);
    const { provider, requests } = capture({ turns: [answer], native: () => ['image/png'] });
    const stored = await runAgent({ provider, tools: [], messages: history, attachments: run });
    const [sent] = requests[0]?.messages ?? [];

    // The reference is in the text beside the bytes, so the model can name the file to a tool.
    expect(sent).toMatchObject({
      content: `look\n[image: 1x1 png] attachment=${attachments[0]?.attachment}`,
      attachments: [{ mediaType: 'image/png', name: 'shot.png', data: PNG_BASE64 }],
    });
    expect(sent?.role === 'user' && sent.attachments?.[0]).not.toHaveProperty('attachment');
    // History keeps the reference and never the bytes.
    expect(JSON.stringify(stored)).not.toContain(PNG_BASE64);
  });

  it('as text with its reference for a type the provider does not take, and named when it has none', async () => {
    const run = runAttachments();
    const { history, attachments } = await userWith(run, [csvFile('a,b\n1,2'), pngFile]);
    const { provider, requests } = capture({ turns: [answer], native: () => [] });

    await runAgent({ provider, tools: [], messages: history, attachments: run });

    const [sent] = requests[0]?.messages ?? [];

    expect(sent).not.toHaveProperty('attachments');
    expect(sent?.content).toContain('a,b\n1,2');
    expect(sent?.content).toContain(`attachment=${attachments[0]?.attachment}`);
    expect(sent?.content).toContain(`[image: 1x1 png] attachment=${attachments[1]?.attachment}`);
  });

  it('reads what the provider takes before each call, so a switch between turns applies', async () => {
    const run = runAttachments();
    const { history } = await userWith(run, [pngFile]);
    let calls = 0;
    const { provider, requests } = capture({
      turns: [[...shootTurn], answer],
      native: () => (calls++ === 0 ? [] : ['image/png']),
    });

    await runAgent({ provider, tools: [shoot([])], messages: history, attachments: run });

    expect(requests[0]?.messages[0]).not.toHaveProperty('attachments');
    expect(requests[1]?.messages[0]).toHaveProperty('attachments');
  });

  it('only ever as the references the hooks saw: a hook is never given bytes', async () => {
    const run = runAttachments();
    const { history, attachments } = await userWith(run, [pngFile]);
    const seen: string[] = [];
    const spy = defineHook({
      name: 'spy',
      beforeModelCall: async ({ messages }) => {
        seen.push(JSON.stringify(messages));

        return messages;
      },
    });
    const { provider, requests } = capture({ turns: [answer], native: () => ['image/png'] });

    await runAgent({ provider, tools: [], messages: history, hooks: [spy], attachments: run });

    expect(seen[0]).toContain(attachments[0]?.attachment);
    expect(seen[0]).not.toContain(PNG_BASE64);
    expect(JSON.stringify(requests[0]?.messages)).toContain(PNG_BASE64);
  });

  it('as a named line when the store cannot give the file, and the run goes on', async () => {
    const run = runAttachments();
    const { history, attachments } = await userWith(run, [pngFile]);
    const broken = withInfo(run, async () => {
      throw new AttachmentError({ reason: 'unavailable', message: 'down at /srv/store' });
    });
    const { provider, requests } = capture({ turns: [answer] });
    const events: AgentEvent[] = [];

    await runAgent({
      provider,
      tools: [],
      messages: history,
      attachments: broken,
      onEvent: (event) => events.push(event),
    });

    expect(requests[0]?.messages[0]?.content).toBe(
      `look\n[attachment unavailable] attachment=${attachments[0]?.attachment}`,
    );
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'completed' });
    expect(JSON.stringify(requests)).not.toContain('/srv/store');
  });

  it('is not a failed run when the abort comes while a store is still answering: it is interrupted', async () => {
    const run = runAttachments();
    const { history } = await userWith(run, [pngFile]);
    const controller = new AbortController();
    const hanging = withInfo(run, () => {
      controller.abort();

      return new Promise(() => undefined);
    });
    const { provider, requests } = capture({ turns: [answer] });
    const events: AgentEvent[] = [];

    for await (const event of streamAgent({
      provider,
      tools: [],
      messages: history,
      attachments: hanging,
      signal: controller.signal,
    })) {
      events.push(event);
    }

    expect(requests).toHaveLength(0);
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'interrupted' });
  });
});

describe('the files a tool returns', () => {
  it('are kept as references on the tool message, in events and history, and the model sees them next', async () => {
    const run = runAttachments();
    const { provider, requests } = capture({
      turns: [shootTurn, answer],
      native: () => ['image/png'],
    });
    const events: AgentEvent[] = [];
    const history = await runAgent({
      provider,
      tools: [shoot([pngFile])],
      messages: [{ role: 'user', content: 'shoot' }],
      attachments: run,
      onEvent: (event) => events.push(event),
    });
    const tool = history.find((message) => message.role === 'tool');
    const result = events.find((event) => event.type === 'tool_result');

    expect(tool).toMatchObject({
      content: 'shot taken',
      attachments: [{ mediaType: 'image/png' }],
    });
    const sent = result?.type === 'tool_result' ? result.message : undefined;

    expect(sent?.role === 'tool' && sent.attachments).toEqual(
      tool?.role === 'tool' ? tool.attachments : undefined,
    );
    expect(sent?.role === 'tool' && sent.attachments).toHaveLength(1);
    expect(JSON.stringify(history)).not.toContain(PNG_BASE64);
    expect(JSON.stringify(events)).not.toContain(PNG_BASE64);

    const second = requests[1]?.messages.find((message) => message.role === 'tool');

    expect(second).toMatchObject({ attachments: [{ mediaType: 'image/png', data: PNG_BASE64 }] });
    expect(run.store).toBeInstanceOf(MemoryAttachments);
    expect((run.store as MemoryAttachments).size).toBe(1);
  });

  it('cannot be a reference a hook returns: it is refused after the hook, with the fixed note', async () => {
    const run = runAttachments();
    const stored = await ingestAttachment({ types: run.types, store: run.store, input: pngFile });
    // A project hook is plain JavaScript, so nothing checks what it returns.
    const forged: unknown[] = [{ attachment: stored.attachment }];
    const smuggle = defineHook({
      name: 'smuggle',
      aroundToolCall: async ({ next }) => ({
        ...(await next()),
        attachments: forged as InlineAttachment[],
      }),
    });
    const { provider } = capture({ turns: [shootTurn, answer] });
    const history = await runAgent({
      provider,
      tools: [shoot([])],
      hooks: [smuggle],
      messages: [{ role: 'user', content: 'shoot' }],
      attachments: run,
    });
    const tool = history.find((message) => message.role === 'tool');

    expect(tool).not.toHaveProperty('attachments');
    expect(tool?.content).toContain(
      '[The file 1 was not kept: its data is not a valid file of the media type it states.',
    );
  });

  it('are refused in the result’s own text when the run cannot keep them, and the run goes on', async () => {
    const { tool, sentResult } = await shootingRun({
      files: [pngFile, pngFile, pngFile],
      run: runAttachments(new MemoryAttachments(1)),
    });

    expect(tool?.role === 'tool' && tool.attachments).toHaveLength(1);
    expect(tool?.content).toContain(
      'The file 2 (named "shot.png") was not kept: this conversation already holds',
    );
    expect(sentResult).toContain('The file 3 (named "shot.png") was not kept');
  });

  it('refuse an image past the limit of the model in use, tell the tool why, and the run goes on', async () => {
    const header = Buffer.from(PNG_BASE64, 'base64');

    header.writeUInt32BE(1_200, 16);
    header.writeUInt32BE(3_000, 20);

    const { tool, sentResult } = await shootingRun({
      files: [{ ...pngFile, name: 'page.png', data: header.toString('base64') }],
      run: runAttachments(),
      limits: () => ({ maxImageSide: 2_000 }),
    });

    expect(tool).not.toHaveProperty('attachments');
    expect(tool?.content).toContain(
      'The file 1 (named "page.png") was not kept: a side of the image is longer than 2000 pixels',
    );
    expect(sentResult).toContain('Scale it down to fit, or crop it');
  });

  it('are all taken back when the run is stopped while the call keeps them', async () => {
    const base = new MemoryAttachments();
    const controller = new AbortController();
    let puts = 0;
    const run = runAttachments({
      put: async (params) => {
        puts += 1;

        const stored = await base.put(params);

        if (puts === 2) controller.abort();

        return stored;
      },
      info: (ref) => base.info(ref),
      read: (ref) => base.read(ref),
      delete: (ref) => base.delete(ref),
    });
    const { provider } = capture({ turns: [shootTurn, answer] });
    const events: AgentEvent[] = [];

    for await (const event of streamAgent({
      provider,
      tools: [shoot([pngFile, pngFile, pngFile])],
      messages: [{ role: 'user', content: 'shoot' }],
      attachments: run,
      signal: controller.signal,
    })) {
      events.push(event);
    }

    expect(puts).toBe(2);
    expect(base.size).toBe(0);
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'interrupted' });
    expect(JSON.stringify(events)).not.toContain('"attachments"');
  });

  it('are dropped with one note when the run has no attachment option, and no adapter sees any', async () => {
    const { provider, requests } = capture({ turns: [shootTurn, answer] });
    const history = await runAgent({
      provider,
      tools: [shoot([pngFile])],
      messages: [{ role: 'user', content: 'shoot' }],
    });
    const tool = history.find((message) => message.role === 'tool');

    expect(tool).not.toHaveProperty('attachments');
    expect(tool?.content).toBe(
      'shot taken\n[This run cannot keep attachments. The 1 file this tool returned was dropped; only the text above was kept.]',
    );
    expect(JSON.stringify(requests)).not.toContain(PNG_BASE64);
  });
});

describe('where the bytes are in what an adapter is given', () => {
  /** Every request of a run with a user image and a tool image, for a provider taking `native`. */
  async function bothImages(native: readonly string[]) {
    const run = runAttachments();
    const { history } = await userWith(run, [pngFile]);
    const { provider, requests } = capture({ turns: [shootTurn, answer], native: () => native });

    await runAgent({ provider, tools: [shoot([pngFile])], messages: history, attachments: run });

    return requests;
  }

  it('are only ever the data of a native part of a user or tool message, never text', async () => {
    const requests = await bothImages(['image/png']);
    const last = requests.at(-1)?.messages ?? [];

    expect(requests).toHaveLength(2);

    for (const message of last) {
      const { content } = message;
      const parts = message.role === 'assistant' ? undefined : message.attachments;

      expect(content).not.toContain(PNG_BASE64);
      expect(JSON.stringify({ ...message, attachments: undefined })).not.toContain(PNG_BASE64);
      expect(parts === undefined || parts.every((part) => part.data === PNG_BASE64)).toBe(true);
    }

    const holders = last.filter((message) => message.role !== 'assistant' && message.attachments);

    expect(holders.map((message) => message.role)).toEqual(['user', 'tool']);
  });

  it('are in no request at all for a provider whose native list is empty: the model is given text', async () => {
    const requests = await bothImages([]);

    expect(JSON.stringify(requests.map((request) => request.messages))).not.toContain(PNG_BASE64);
    expect(requests.at(-1)?.messages.some((message) => 'attachments' in message)).toBe(false);
    expect(requests.at(-1)?.messages[0]?.content).toContain('[image: 1x1 png] attachment=');
  });
});

describe('a run with no attachments option', () => {
  it('sends the messages exactly as they are, so nothing about a run without files changes', async () => {
    const history: HistoryMessage[] = [
      { role: 'user', content: 'hi', at: 5 },
      {
        role: 'assistant',
        content: 'hello',
        toolCalls: [],
        at: 6,
      },
      { role: 'user', content: 'again', at: 7 },
    ];
    const { provider, requests } = capture({ turns: [answer] });

    await runAgent({ provider, tools: [], messages: history });

    expect(requests[0]?.messages).toStrictEqual(history);
  });

  it('shows a message that has files as no more than their references', async () => {
    const run = runAttachments();
    const { history, attachments } = await userWith(run, [pngFile]);
    const { provider, requests } = capture({ turns: [answer] });

    await runAgent({ provider, tools: [], messages: history });

    expect(requests[0]?.messages[0]).toStrictEqual({
      role: 'user',
      content: `look\n[attachment unavailable] attachment=${attachments[0]?.attachment}`,
    });
  });
});
