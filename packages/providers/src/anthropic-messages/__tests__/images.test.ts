import { describe, expect, it } from 'vitest';
import { collect, fakeFetchSequence } from '@sheavly/testing/fetch/fake-fetch.fake';
import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import type { HarnessNotice } from '@sheavly/protocol/notice/notice.types';
import { IMAGE_FIXTURES } from '../../testing/images.constants.js';
import {
  callsOf,
  pngOfSize,
  resultOf,
  screenshotHistory,
  userWith,
  withNextTurn,
} from '../../testing/images.fake.js';
import { providerRequest } from '../../testing/provider-request.fake.js';
import { TEST_REQUEST } from '../../testing/request.constants.js';
import { createMessagesProvider } from '../messages.helper.js';

const { png, jpeg, gif, webp } = IMAGE_FIXTURES;
const image = (file: { mediaType: string; data: string }) => ({
  type: 'image',
  source: { type: 'base64', media_type: file.mediaType, data: file.data },
});
const STOP = { type: 'message_stop' };
const notice: HarnessNotice = { kind: 'context-usage', context: { window: 5 } };

function send(params: { histories: ProviderMessage[][]; notices?: boolean }) {
  const fake = fakeFetchSequence({
    responses: params.histories.map(() => [STOP]),
    complete: false,
  });
  const provider = createMessagesProvider({
    endpoint: { baseUrl: 'https://example.test/anthropic/v1', model: 'claude', headers: {} },
    maxTokens: 4096,
    request: TEST_REQUEST,
    fetch: fake.fetch,
  });

  return {
    provider,
    bodies: async () => {
      for (const messages of params.histories) {
        const notices = params.notices ? [notice] : undefined;

        await collect(provider.stream(providerRequest({ messages, notices })));
      }

      return fake.requests.map((request) => request.body);
    },
  };
}

const sentMessages = async (messages: ProviderMessage[]) => {
  const [body] = await send({ histories: [messages] }).bodies();

  return body?.messages as { role: string; content: Record<string, unknown>[] }[];
};

describe('Messages API: what the adapter says it takes', () => {
  it('declares the four image formats and nothing else', () => {
    const { provider } = send({ histories: [] });

    expect(provider.native).toEqual(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
  });

  it('states the most pixels on a side of an image its API takes, for the loop to read', () => {
    const { provider } = send({ histories: [] });

    expect(provider.nativeLimits).toEqual({ maxImageSide: 8_000 });
    expect(Object.isFrozen(provider.nativeLimits)).toBe(true);
  });
});

describe('Messages API: images in a user message', () => {
  it('sends each image as a base64 image block before the text', async () => {
    const [first] = await sentMessages([
      userWith({ content: 'what is this?', attachments: [png] }),
    ]);

    expect(first?.content).toEqual([image(png), { type: 'text', text: 'what is this?' }]);
  });

  it('sends several images, of every format, in the order the message holds them', async () => {
    const [first] = await sentMessages([
      userWith({ content: 'compare', attachments: [png, jpeg, gif, webp] }),
    ]);

    expect(first?.content.slice(0, 4)).toEqual([png, jpeg, gif, webp].map(image));
    expect(first?.content.at(-1)).toEqual({ type: 'text', text: 'compare' });
  });

  it('sends an image with no text without an empty text block', async () => {
    const [first] = await sentMessages([userWith({ content: '', attachments: [png] })]);

    expect(first?.content).toEqual([image(png)]);
  });

  it('names an image past what the API takes in the text instead of sending it', async () => {
    const huge = { ...png, data: 'A'.repeat(5_242_881) };
    const [first] = await sentMessages([userWith({ content: 'see', attachments: [huge, jpeg] })]);

    expect(first?.content).toEqual([
      image(jpeg),
      {
        type: 'text',
        text: 'see\n[File not shown: "shot.png" (image/png). It is too large for the model\'s API.]',
      },
    ]);
  });

  it('names an image with a side over 8000 pixels in the text, so a stored one cannot break the chat', async () => {
    const tall = pngOfSize({ width: 1_200, height: 9_000 });
    const [first] = await sentMessages([userWith({ content: 'see', attachments: [tall] })]);

    expect(first?.content).toEqual([
      {
        type: 'text',
        text: 'see\n[File not shown: "shot.png" (image/png). Its width or height is more pixels than the model\'s API takes. Resize or crop it, then attach it again.]',
      },
    ]);
    expect(JSON.stringify(first)).not.toContain(tall.data);
  });

  it('sends no image block when the message holds none: a provider without native types gets text', async () => {
    const [first] = await sentMessages([{ role: 'user', content: 'see\n[image: 1x1 png]' }]);

    expect(first?.content).toEqual([{ type: 'text', text: 'see\n[image: 1x1 png]' }]);
    expect(JSON.stringify(first)).not.toContain('"image"');
  });
});

describe('Messages API: images in a tool result', () => {
  const turn = (result: ProviderMessage): ProviderMessage[] => [
    { role: 'user', content: 'shoot' },
    callsOf({ id: 'c1', name: 'screenshot' }),
    result,
  ];

  it('puts the text and then the image inside the tool_result content', async () => {
    const messages = await sentMessages(
      turn(resultOf({ id: 'c1', content: 'shot taken', attachments: [png, jpeg] })),
    );

    expect(messages.at(-1)).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'c1',
          content: [{ type: 'text', text: 'shot taken' }, image(png), image(jpeg)],
          is_error: false,
        },
      ],
    });
  });

  it('names a tall screenshot in the tool result text and still sends its other images', async () => {
    const tall = pngOfSize({ width: 1_200, height: 9_000 });
    const messages = await sentMessages(
      turn(resultOf({ id: 'c1', content: 'shot taken', attachments: [tall, jpeg] })),
    );
    const [result] = messages.at(-1)?.content ?? [];

    expect(result?.content).toEqual([
      {
        type: 'text',
        text: 'shot taken\n[File not shown: "shot.png" (image/png). Its width or height is more pixels than the model\'s API takes. Resize or crop it, then attach it again.]',
      },
      image(jpeg),
    ]);
  });

  it('keeps a tool result without a file as the plain string it always was', async () => {
    const messages = await sentMessages(turn(resultOf({ id: 'c1', content: 'done' })));

    expect(messages.at(-1)?.content).toEqual([
      { type: 'tool_result', tool_use_id: 'c1', content: 'done', is_error: false },
    ]);
  });

  it('sends text only for an error result, naming each file it leaves out', async () => {
    const messages = await sentMessages(
      turn(resultOf({ id: 'c1', content: 'no display', attachments: [png], isError: true })),
    );
    const [result] = messages.at(-1)?.content ?? [];

    expect(result).toEqual({
      type: 'tool_result',
      tool_use_id: 'c1',
      content:
        'no display\n[File not shown: "shot.png" (image/png). The tool reported an error, so only its text is given.]',
      is_error: true,
    });
    expect(JSON.stringify(messages)).not.toContain(png.data);
  });

  it('keeps several results of one turn in one user message, each with its own images', async () => {
    const messages = await sentMessages([
      { role: 'user', content: 'go' },
      callsOf({ id: 'c1', name: 'a' }, { id: 'c2', name: 'b' }),
      resultOf({ id: 'c1', content: 'one', attachments: [png] }),
      resultOf({ id: 'c2', content: 'two', attachments: [gif] }),
    ]);
    const results = messages.at(-1)?.content ?? [];

    expect(results.map((block) => block.tool_use_id)).toEqual(['c1', 'c2']);
    expect(results.map((block) => block.content)).toEqual([
      [{ type: 'text', text: 'one' }, image(png)],
      [{ type: 'text', text: 'two' }, image(gif)],
    ]);
  });
});

describe('Messages API: caching with images', () => {
  const history = screenshotHistory();

  it('serialises an identical history to identical bytes on two requests', async () => {
    const { bodies } = send({ histories: [history, structuredClone(history)], notices: true });
    const [first, second] = (await bodies()).map((body) => JSON.stringify(body));

    expect(first).toBe(second);
  });

  it('keeps earlier messages and their images byte-identical when a turn is added', async () => {
    const next = withNextTurn(history);
    const [first, second] = (
      await send({ histories: [history, next], notices: true }).bodies()
    ).map((body) => body.messages as unknown[]);

    // The notice and the breakpoint ride the last message of a request only, so the messages
    // before it, with the user's image, are the same bytes in both requests.
    expect(JSON.stringify(second?.slice(0, 2))).toBe(JSON.stringify(first?.slice(0, 2)));
    expect(JSON.stringify(second?.[2])).toContain(webp.data);
  });

  it('puts the breakpoint on the last block of history, before the notice that follows it', async () => {
    const [body] = await send({ histories: [history], notices: true }).bodies();
    const messages = body?.messages as { content: Record<string, unknown>[] }[];
    const [result, trailing] = messages.at(-1)?.content ?? [];

    expect(body?.cache_control).toEqual({ type: 'ephemeral' });
    expect(result).toMatchObject({ type: 'tool_result', cache_control: { type: 'ephemeral' } });
    expect((result?.content as unknown[]).at(-1)).toEqual(image(webp));
    expect(trailing?.type).toBe('text');
    expect(trailing).not.toHaveProperty('cache_control');
  });
});
