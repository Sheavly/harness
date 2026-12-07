import { describe, expect, it } from 'vitest';
import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import type { ModelEffort } from '@sheavly/protocol/model/model.types';
import { collect, fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { openaiCompatibleAdapter } from '../openai-compatible.adapter.js';
import { TEST_REQUEST } from '../../testing/request.constants.js';

const HELLO: ProviderMessage[] = [{ role: 'user', content: 'hi' }];

/** The request the adapter sends for one call at `effort`, to a fake server. */
async function sent(config: object, effort?: ModelEffort, messages: ProviderMessage[] = HELLO) {
  const { fetch, requests } = fakeFetch([]);
  const provider = openaiCompatibleAdapter.create({
    config: openaiCompatibleAdapter.configSchema.parse({ request: TEST_REQUEST, ...config }),
    deps: { fetch },
  });

  await collect(
    provider.stream({ messages, tools: [], signal: new AbortController().signal, effort }),
  );

  return requests[0];
}

describe('openaiCompatibleAdapter', () => {
  it('needs only a model: the address defaults to llama-server and the key is optional', () => {
    const parsed = openaiCompatibleAdapter.configSchema.parse({
      model: 'bonsai',
      request: TEST_REQUEST,
    });

    expect(parsed.baseUrl).toBe('http://127.0.0.1:8080/v1');
    expect(parsed.apiKey).toBeUndefined();
    expect(parsed.effort).toBe('standard');
    expect(openaiCompatibleAdapter.configSchema.safeParse({ request: TEST_REQUEST }).success).toBe(
      false,
    );
  });

  it('refuses a server address that is not a plain web address, so a key cannot travel in or through one', () => {
    const parse = (baseUrl: string) =>
      openaiCompatibleAdapter.configSchema.safeParse({
        request: TEST_REQUEST,
        model: 'm',
        baseUrl,
      });

    expect(parse('http://10.0.0.5:9000/v1').success).toBe(true);
    expect(parse('file:///etc/passwd').success).toBe(false);
    expect(parse('http://user:secret@10.0.0.5/v1').success).toBe(false);
  });

  it('calls the server’s address, trailing slash or not, and sends no authorization without a key', async () => {
    const request = await sent({ model: 'bonsai', baseUrl: 'http://10.0.0.5:9000/v1/' });

    expect(request?.url).toBe('http://10.0.0.5:9000/v1/responses');
    expect(request?.headers.authorization).toBeUndefined();
    expect(request?.body.model).toBe('bonsai');
  });

  it('sends a Bearer key when the server wants one', async () => {
    const request = await sent({ model: 'bonsai', apiKey: 'local-key' });

    expect(request?.headers.authorization).toBe('Bearer local-key');
  });

  it('types every message item, since llama.cpp refuses an assistant message without a type', async () => {
    const history: ProviderMessage[] = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'Hello!', toolCalls: [] },
      { role: 'user', content: 'again' },
    ];
    const request = await sent({ model: 'bonsai' }, undefined, history);

    expect(request?.body.input).toEqual([
      { type: 'message', role: 'user', content: 'hi' },
      { type: 'message', role: 'assistant', content: 'Hello!' },
      { type: 'message', role: 'user', content: 'again' },
    ]);
  });

  it('sends none of the OpenAI-only fields', async () => {
    const request = await sent({ model: 'bonsai' });

    expect(request?.body).not.toHaveProperty('include');
    expect(request?.body).not.toHaveProperty('prompt_cache_options');
    expect(request?.body.store).toBe(false);
  });

  it('sends the chosen effort as it is by default', async () => {
    expect((await sent({ model: 'm' }, 'medium'))?.body.reasoning).toEqual({ effort: 'medium' });
    expect((await sent({ model: 'm' }, 'high'))?.body.reasoning).toEqual({ effort: 'high' });
  });

  it('sends high as xhigh to a server that refuses high, and leaves the others alone', async () => {
    const config = { model: 'm', effort: 'no-high' };

    expect((await sent(config, 'high'))?.body.reasoning).toEqual({ effort: 'xhigh' });
    expect((await sent(config, 'medium'))?.body.reasoning).toEqual({ effort: 'medium' });
  });

  it('sends no effort when told to', async () => {
    const request = await sent({ model: 'm', effort: 'off' }, 'high');

    expect(request?.body).not.toHaveProperty('reasoning');
  });
});
