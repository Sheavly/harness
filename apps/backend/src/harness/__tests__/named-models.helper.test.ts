import { describe, expect, it } from 'vitest';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { ProviderSwitch } from '@sheavly/providers/switch/switch.service';
import { namedModels } from '../selected-provider.helper.js';

const OPUS = modelIdSchema.parse('66666666-6666-4666-8666-666666666666');
const SONNET = modelIdSchema.parse('77777777-7777-4777-8777-777777777777');
const HAIKU_A = modelIdSchema.parse('88888888-8888-4888-8888-888888888888');
const HAIKU_B = modelIdSchema.parse('99999999-9999-4999-8999-999999999999');

async function* finished(): ReturnType<Provider['stream']> {
  yield { type: 'done', stopReason: 'end_turn' };
}

const calling = (called: string[], name: string): Provider => ({
  stream: () => {
    called.push(name);

    return finished();
  },
});
const choice = (id: typeof OPUS, name: string) => ({ id, name, adapter: 'openai', model: 'm' });

/** An Opus session whose profile also has Sonnet, and two models both labelled "Haiku 5.5". */
function world(called: string[]) {
  const active = new ProviderSwitch()
    .add(OPUS, calling(called, 'opus'))
    .add(SONNET, calling(called, 'sonnet'))
    .add(HAIKU_A, calling(called, 'haiku-a'))
    .add(HAIKU_B, calling(called, 'haiku-b'));

  active.use(OPUS);

  return {
    active,
    models: {
      switch: active,
      choices: [
        choice(OPUS, 'Opus 5.5'),
        { ...choice(SONNET, ' Sonnet 5.5 '), effort: 'low' as const },
        choice(HAIKU_A, 'Haiku 5.5'),
        choice(HAIKU_B, 'haiku 5.5'),
      ],
    },
  };
}

describe('namedModels', () => {
  it('offers each model by its name, trimmed, and leaves out a name two models share', () => {
    const { models } = world([]);

    expect(namedModels({ models, onModelCall: undefined }).names).toEqual([
      'Opus 5.5',
      'Sonnet 5.5',
    ]);
  });

  it('runs a name on its own model at its own effort, whatever case it is written in, and keeps the active model', async () => {
    const called: string[] = [];
    const { models, active } = world(called);
    const selected = namedModels({ models, onModelCall: undefined }).select('SONNET 5.5');

    if (!selected) throw new Error('Sonnet 5.5 is offered');

    await collect(
      selected.provider.stream({ messages: [], tools: [], signal: new AbortController().signal }),
    );

    expect(selected.selection).toEqual({ modelId: SONNET, effort: 'low' });
    expect(called).toEqual(['sonnet']);
    expect(active.active).toBe(OPUS);
  });

  it('says the id of the model a name stands for, matched as a name is, and none for a name not offered', () => {
    const { models } = world([]);
    const named = namedModels({ models, onModelCall: undefined });

    expect(named.idOf?.('sonnet 5.5')).toBe(SONNET);
    expect(named.idOf?.(' Opus 5.5 ')).toBe(OPUS);
    expect(named.idOf?.('Haiku 5.5')).toBeUndefined();
    expect(named.idOf?.('Gemini')).toBeUndefined();
  });

  it('runs at medium when the choice carries no effort', () => {
    const { models } = world([]);

    expect(namedModels({ models, onModelCall: undefined }).select('Opus 5.5')?.selection).toEqual({
      modelId: OPUS,
      effort: 'medium',
    });
  });

  it('reports each call of a named model, at the effort it runs on, as the main path does', async () => {
    const logged: { effort?: string | undefined }[] = [];
    const { models } = world([]);
    const selected = namedModels({
      models,
      onModelCall: (request) => logged.push({ effort: request.effort }),
    }).select('Sonnet 5.5');

    await collect(
      selected!.provider.stream({ messages: [], tools: [], signal: new AbortController().signal }),
    );

    expect(logged).toEqual([{ effort: 'low' }]);
  });

  it.each([
    ['blank', '   '],
    ['longer than a listing shows', 'n'.repeat(81)],
    ['holding a line break', 'Opus\n5.5'],
  ])(
    'does not offer a model whose name is %s, since the model could not send it back',
    (_why, name) => {
      const { models } = world([]);
      const unaskable = { ...models, choices: [choice(OPUS, name)] };
      const named = namedModels({ models: unaskable, onModelCall: undefined });

      expect(named.names).toEqual([]);
      expect(named.select(name)).toBeUndefined();
    },
  );

  it('answers nothing for an unknown name and for a name two models share', () => {
    const { models } = world([]);
    const named = namedModels({ models, onModelCall: undefined });

    expect(named.select('Gemini')).toBeUndefined();
    expect(named.select('Haiku 5.5')).toBeUndefined();
  });
});
