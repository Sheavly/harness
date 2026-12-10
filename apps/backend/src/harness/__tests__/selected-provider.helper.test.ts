import { describe, expect, it } from 'vitest';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import type { Provider, ProviderRequest } from '@sheavly/core/provider/provider.types';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { ProviderSwitch } from '@sheavly/providers/switch/switch.service';
import { pinnedProvider, selectedProvider } from '../selected-provider.helper.js';

it('a sub-agent captures the model and effort at start, including in its logged calls', async () => {
  const id = modelIdSchema.parse('11111111-1111-4111-8111-111111111111');
  const called: ProviderRequest[] = [];
  const logged: ProviderRequest[] = [];
  const provider: Provider = {
    async *stream(request) {
      called.push(request);
      yield { type: 'done', stopReason: 'end_turn' };
    },
  };
  const active = new ProviderSwitch().add(id, provider);

  active.setEffort({ name: id, effort: 'high' });
  const pinned = selectedProvider({
    models: { switch: active, choices: [{ id, name: 'A', adapter: 'openai', model: 'a' }] },
    onModelCall: (request) => logged.push(request),
  });

  active.setEffort({ name: id, effort: 'low' });
  await collect(
    pinned.provider.stream({ messages: [], tools: [], signal: new AbortController().signal }),
  );
  expect(pinned.selection).toEqual({ modelId: id, effort: 'high' });
  expect(called[0]?.effort).toBe('high');
  expect(logged[0]?.effort).toBe('high');
});

it('a sub-agent is told the window of the model it started on, whatever the main session switches to', () => {
  const small = modelIdSchema.parse('22222222-2222-4222-8222-222222222222');
  const large = modelIdSchema.parse('33333333-3333-4333-8333-333333333333');
  const named = (contextWindow: number): Provider => ({
    async *stream() {
      yield { type: 'done', stopReason: 'end_turn' };
    },
    contextWindow,
  });
  const active = new ProviderSwitch().add(small, named(300_000)).add(large, named(1_000_000));
  const choice = (id: typeof small) => ({ id, name: 'M', adapter: 'openai', model: 'm' });
  const pinned = selectedProvider({
    models: { switch: active, choices: [choice(small), choice(large)] },
    onModelCall: undefined,
  });

  active.use(large);
  expect(pinned.provider.contextWindow).toBe(300_000);
  expect(active.contextWindow).toBe(1_000_000);
});

describe('selectedProvider with a pin', () => {
  const stored = modelIdSchema.parse('44444444-4444-4444-8444-444444444444');
  const current = modelIdSchema.parse('55555555-5555-4555-8555-555555555555');
  const calling = (called: string[], name: string): Provider => ({
    async *stream() {
      called.push(name);
      yield { type: 'done', stopReason: 'end_turn' };
    },
  });
  const choice = (id: typeof stored) => ({ id, name: 'M', adapter: 'openai', model: 'm' });

  it('runs on the model it was stored on and the effort it had, and leaves the active model alone', async () => {
    const called: string[] = [];
    const sent: ProviderRequest[] = [];
    const active = new ProviderSwitch()
      .add(stored, calling(called, 'stored'))
      .add(current, calling(called, 'current'));

    active.use(current);

    const pinned = pinnedProvider({
      models: { switch: active, choices: [choice(stored), choice(current)] },
      onModelCall: (request) => sent.push(request),
      pin: { modelId: stored, effort: 'high' },
    });

    if (!pinned) throw new Error('the stored model is still a choice');

    await collect(
      pinned.provider.stream({ messages: [], tools: [], signal: new AbortController().signal }),
    );

    expect(pinned.selection).toEqual({ modelId: stored, effort: 'high' });
    expect(called).toEqual(['stored']);
    expect(sent[0]?.effort).toBe('high');
    expect(active.active).toBe(current);
  });

  it('answers nothing for a model that is no longer one of the choices, and never takes the active one instead', () => {
    const active = new ProviderSwitch().add(current, calling([], 'current'));

    active.use(current);

    expect(
      pinnedProvider({
        models: { switch: active, choices: [choice(current)] },
        onModelCall: undefined,
        pin: { modelId: stored, effort: 'low' },
      }),
    ).toBeUndefined();
    expect(active.active).toBe(current);
  });
});

describe('selectedProvider', () => {
  it('refuses a missing selection', () => {
    expect(() =>
      selectedProvider({
        models: { switch: new ProviderSwitch(), choices: [] },
        onModelCall: undefined,
      }),
    ).toThrow('No model is selected');
  });
});
