import { expect, it } from 'vitest';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { ProviderSwitch } from '@sheavly/providers/switch/switch.service';
import { selectedProvider } from '../selected-provider.helper.js';

const first = modelIdSchema.parse('44444444-4444-4444-8444-444444444444');
const second = modelIdSchema.parse('55555555-5555-4555-8555-555555555555');

/** A sub-agent started on the first of two models, and the main session's switch. */
function startedOnFirst(models: { first: Partial<Provider>; second: Partial<Provider> }) {
  const providing = (parts: Partial<Provider>): Provider => ({
    async *stream() {
      yield { type: 'done', stopReason: 'end_turn' };
    },
    ...parts,
  });
  const active = new ProviderSwitch()
    .add(first, providing(models.first))
    .add(second, providing(models.second));
  const choice = (id: typeof first) => ({ id, name: 'M', adapter: 'openai', model: 'm' });
  const pinned = selectedProvider({
    models: { switch: active, choices: [choice(first), choice(second)] },
    onModelCall: undefined,
  });

  return { active, pinned };
}

it('a sub-agent takes the media types of the model it started on, whatever the main session switches to', () => {
  const { active, pinned } = startedOnFirst({
    first: { native: [] },
    second: { native: ['image/png'] },
  });

  active.use(second);
  expect(pinned.provider.native).toEqual([]);
  expect(active.native).toEqual(['image/png']);
});

it('a sub-agent keeps the file limits of the model it started on, whatever the main session switches to', () => {
  const { active, pinned } = startedOnFirst({
    first: { nativeLimits: { maxImageSide: 8_000 } },
    second: { nativeLimits: { maxImageSide: 2_000 } },
  });

  active.use(second);
  expect(pinned.provider.nativeLimits).toEqual({ maxImageSide: 8_000 });
  expect(active.nativeLimits).toEqual({ maxImageSide: 2_000 });
});
