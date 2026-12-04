import { describe, expect, it } from 'vitest';
import { collect, fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import { IMAGE_FIXTURES } from '../../testing/images.constants.js';
import {
  callsOf,
  resultOf,
  screenshotHistory,
  userWith,
  withNextTurn,
} from '../../testing/images.fake.js';
import { providerRequest } from '../../testing/provider-request.fake.js';
import { TEST_REQUEST } from '../../testing/request.constants.js';
import { createResponsesProvider } from '../responses.helper.js';

const { png, jpeg, gif, webp } = IMAGE_FIXTURES;
const image = (file: { mediaType: string; data: string }) => ({
  type: 'input_image',
  image_url: `data:${file.mediaType};base64,${file.data}`,
});
const marker = { mode: 'explicit' };

function setup(explicitCache?: boolean) {
  const { fetch, requests } = fakeFetch([{ type: 'response.output_text.delta', delta: 'ok' }]);
  const provider = createResponsesProvider({
    endpoint: { baseUrl: 'https://images.test/v1', model: 'sol', headers: {} },
    fetch,
    explicitCache,
    request: TEST_REQUEST,
  });

  return { provider, requests };
}

async function sentInput(params: { histories: ProviderMessage[][]; explicitCache?: boolean }) {
  const { provider, requests } = setup(params.explicitCache);

  for (const messages of params.histories) {
    await collect(provider.stream(providerRequest({ messages })));
  }

  return requests.map((request) => request.body.input as Record<string, unknown>[]);
}

const firstOf = <T>(rows: T[][]): T[] => rows[0] ?? [];

const toolTurn = (result: ProviderMessage): ProviderMessage[] => [
  { role: 'user', content: 'go' },
  callsOf({ id: 'c1', name: 'screenshot' }),
  result,
];

describe('Responses: what the adapter says it takes', () => {
  it('declares the four image formats and nothing else', () => {
    expect(setup().provider.native).toEqual(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
  });
});

describe('Responses: images in a user message', () => {
  it('sends the text and then each image as an input_image data URL', async () => {
    const [user] = firstOf(
      await sentInput({
        histories: [[userWith({ content: 'compare', attachments: [png, jpeg, gif, webp] })]],
      }),
    );

    expect(user).toEqual({
      role: 'user',
      content: [{ type: 'input_text', text: 'compare' }, ...[png, jpeg, gif, webp].map(image)],
    });
  });

  it('sends an image alone without an empty text item, and plain text as a string', async () => {
    const [alone, plain] = firstOf(
      await sentInput({
        histories: [
          [userWith({ content: '', attachments: [png] }), { role: 'user', content: 'hi' }],
        ],
      }),
    );

    expect(alone).toEqual({ role: 'user', content: [image(png)] });
    expect(plain).toEqual({ role: 'user', content: 'hi' });
  });

  it('names an image past what the API takes in the text instead of sending it', async () => {
    const huge = { ...png, data: 'A'.repeat(20_971_521) };
    const [user] = firstOf(
      await sentInput({ histories: [[userWith({ content: 'see', attachments: [huge] })]] }),
    );

    expect(user?.content).toBe(
      'see\n[File not shown: "shot.png" (image/png). It is too large for the model\'s API.]',
    );
  });
});

describe('Responses: images in a tool result', () => {
  it('sends the output as a list of the text and then the images, in the function_call_output', async () => {
    const [input] = await sentInput({
      histories: [
        toolTurn(resultOf({ id: 'c1', content: 'shot taken', attachments: [png, webp] })),
      ],
    });

    expect(input?.at(-1)).toEqual({
      type: 'function_call_output',
      call_id: 'c1',
      output: [{ type: 'input_text', text: 'shot taken' }, image(png), image(webp)],
    });
    expect(input?.map((item) => item.role ?? item.type)).toEqual([
      'user',
      'function_call',
      'function_call_output',
    ]);
  });

  it('keeps a result without a file as the plain string it always was', async () => {
    const [input] = await sentInput({
      histories: [toolTurn(resultOf({ id: 'c1', content: 'ok' }))],
    });

    expect(input?.at(-1)).toEqual({ type: 'function_call_output', call_id: 'c1', output: 'ok' });
  });

  it('sends text only for an error result, naming each file it leaves out', async () => {
    const [input] = await sentInput({
      histories: [
        toolTurn(resultOf({ id: 'c1', content: 'no display', attachments: [png], isError: true })),
      ],
    });

    expect(input?.at(-1)?.output).toBe(
      'no display\n[File not shown: "shot.png" (image/png). The tool reported an error, so only its text is given.]',
    );
    expect(JSON.stringify(input)).not.toContain(png.data);
  });
});

describe('Responses: caching with images', () => {
  const history = screenshotHistory();

  it('serialises an identical history to identical bytes, with and without explicit cache', async () => {
    for (const explicitCache of [false, true]) {
      const [first, second] = await sentInput({
        histories: [history, structuredClone(history)],
        explicitCache,
      });

      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    }
  });

  it('puts the breakpoint on the last text block of a message with images, not on an image', async () => {
    const [input] = await sentInput({ histories: [history], explicitCache: true });

    expect(input?.[0]).toEqual({
      role: 'user',
      content: [{ type: 'input_text', text: 'look', prompt_cache_breakpoint: marker }, image(png)],
    });
    expect(input?.[2]?.output).toEqual([
      { type: 'input_text', text: 'shot', prompt_cache_breakpoint: marker },
      image(webp),
    ]);
  });

  it('keeps the breakpoint on the last block of a message with images alone', async () => {
    const [input] = await sentInput({
      histories: [[userWith({ content: '', attachments: [png, jpeg] })]],
      explicitCache: true,
    });

    expect(input?.[0]).toEqual({
      role: 'user',
      content: [image(png), { ...image(jpeg), prompt_cache_breakpoint: marker }],
    });
  });

  it('keeps earlier messages byte-identical when the conversation grows, without explicit cache', async () => {
    const [first, second] = await sentInput({ histories: [history, withNextTurn(history)] });

    expect(JSON.stringify(second?.slice(0, first?.length))).toBe(JSON.stringify(first));
  });

  it('keeps earlier messages identical when the conversation grows, once breakpoint markers are set aside', async () => {
    const bare = (items: unknown[] | undefined) =>
      JSON.stringify(items).replaceAll(`,"prompt_cache_breakpoint":${JSON.stringify(marker)}`, '');
    const [first, second] = await sentInput({
      histories: [history, withNextTurn(history)],
      explicitCache: true,
    });

    expect(bare(second?.slice(0, first?.length))).toBe(bare(first));
  });
});
