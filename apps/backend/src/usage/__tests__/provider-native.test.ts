import { describe, expect, it } from 'vitest';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { modelSchema } from '@sheavly/protocol/model/model.validator';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import { withContextWindow } from '../context-window.helper.js';
import { pricedProvider } from '../priced-provider.helper.js';

const model = modelSchema.parse({
  id: '00000000-0000-4000-8000-000000000009',
  name: 'Model',
  adapter: 'openai',
  definition: {},
});

describe.each([
  ['pricedProvider', (provider: Provider) => pricedProvider({ model, provider })],
  ['withContextWindow', (provider: Provider) => withContextWindow({ model, provider })],
])('%s', (_name, wrap) => {
  it('keeps the media types the model takes, read live, whatever order wrappers are stacked in', () => {
    // The list an answering provider gives is the next one of these, as a switch's changes.
    const answers: (readonly string[] | undefined)[] = [['image/png'], [], undefined];
    const live: Provider = {
      ...scriptedProvider([]),
      get native() {
        return answers.shift();
      },
    };
    const wrapped = wrap(wrap(live));

    expect(wrapped.native).toEqual(['image/png']);
    expect(wrapped.native).toEqual([]);
    expect(wrapped.native).toBeUndefined();
  });
});
