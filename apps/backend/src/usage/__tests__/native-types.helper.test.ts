import { describe, expect, it } from 'vitest';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { modelSchema } from '@sheavly/protocol/model/model.validator';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import { withContextWindow } from '../context-window.helper.js';
import { withModelNative } from '../native-types.helper.js';
import { pricedProvider } from '../priced-provider.helper.js';

const modelWith = (native?: string[]) =>
  modelSchema.parse({
    id: '00000000-0000-4000-8000-000000000009',
    name: 'Model',
    adapter: 'openai',
    definition: {},
    ...(native && { native }),
  });
const adapter = (native?: readonly string[]): Provider => ({ ...scriptedProvider([]), native });

describe('withModelNative', () => {
  it('leaves what the adapter sends as it is for a model with no list, and none for an adapter with none', () => {
    expect(
      withModelNative({ provider: adapter(['image/png']), model: modelWith() }).native,
    ).toEqual(['image/png']);
    expect(withModelNative({ provider: adapter(), model: modelWith() }).native).toBeUndefined();
  });

  it('takes no type for a model whose list is empty: it gets text, never an image', () => {
    const provider = withModelNative({ provider: adapter(['image/png']), model: modelWith([]) });

    expect(provider.native).toEqual([]);
  });

  it('keeps only the listed types the adapter sends, and never adds one it cannot', () => {
    const provider = withModelNative({
      provider: adapter(['image/png', 'image/webp']),
      model: modelWith(['image/webp', 'application/pdf']),
    });

    expect(provider.native).toEqual(['image/webp']);
    expect(
      withModelNative({ provider: adapter(), model: modelWith(['image/png']) }).native,
    ).toEqual([]);
  });

  it('takes no image for the catalogue text-only DeepSeek V4 Flash, but all for V4.1 Flash', () => {
    const chat = adapter(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
    const identified = (model: string, native?: string[]) =>
      modelSchema.parse({
        ...modelWith(native),
        adapter: 'azure-chat',
        identity: { model, family: 'deepseek' },
      });

    expect(
      withModelNative({ provider: chat, model: identified('deepseek-v4-flash') }).native,
    ).toEqual([]);
    expect(
      withModelNative({ provider: chat, model: identified('DeepSeek-V4-Flash') }).native,
    ).toEqual([]);
    expect(
      withModelNative({ provider: chat, model: identified('DeepSeek-V4.1-Flash-1017') }).native,
    ).toEqual(chat.native);
    // The file's own list wins over the catalogue's.
    expect(
      withModelNative({ provider: chat, model: identified('deepseek-v4-flash', ['image/png']) })
        .native,
    ).toEqual(['image/png']);
  });

  it('keeps the context window and the stream, and stays narrow under a price wrapper', () => {
    const inner: Provider = { ...adapter(['image/png']), contextWindow: 42 };
    const wrapped = pricedProvider({
      provider: withModelNative({ provider: inner, model: modelWith([]) }),
      model: modelWith(),
    });

    expect(wrapped.contextWindow).toBe(42);
    expect(wrapped.native).toEqual([]);
  });

  it('keeps the file limits of the API through every wrapper, so the loop can read them', () => {
    const inner: Provider = { ...adapter(['image/png']), nativeLimits: { maxImageSide: 8_000 } };
    const wrapped = withContextWindow({
      provider: pricedProvider({
        provider: withModelNative({ provider: inner, model: modelWith() }),
        model: modelWith(),
      }),
      model: modelWith(),
    });

    expect(wrapped.nativeLimits).toEqual({ maxImageSide: 8_000 });
  });
});
