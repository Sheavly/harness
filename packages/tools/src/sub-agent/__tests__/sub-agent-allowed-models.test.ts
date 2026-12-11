import { afterEach, describe, expect, it } from 'vitest';
import {
  HAIKU,
  OPUS,
  SONNET,
  cancelStartedAgents,
  providerNamed,
  startAgent,
} from '../../testing/start-agent.fake.js';
import type { SelectedProvider, SubAgentModels } from '../sub-agent.types.js';
import { restrictModels } from '../sub-agent.utils.js';

afterEach(cancelStartedAgents);

const IDS: Record<string, typeof OPUS> = {
  'opus 5.5': OPUS,
  'sonnet 5.5': SONNET,
  'haiku 5.5': HAIKU,
};

/** Every model the app offers, and the ids they stand for: nothing restricted yet. */
const offered: SubAgentModels = {
  names: ['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5'],
  select: (name) => {
    const modelId = IDS[name.trim().toLowerCase()];

    return modelId && { provider: providerNamed(), selection: { modelId, effort: 'medium' } };
  },
  idOf: (name) => IDS[name.trim().toLowerCase()],
};

describe('restrictModels', () => {
  it('narrows nothing for an empty list', () => {
    expect(restrictModels({ models: offered, allowed: [] })).toBe(offered);
    expect(restrictModels({ models: undefined, allowed: [] })).toBeUndefined();
  });

  it('lists, selects and allows only the names in the list, ignoring case and outer whitespace', () => {
    const narrowed = restrictModels({ models: offered, allowed: [' SONNET 5.5 ', 'haiku 5.5'] });

    expect(narrowed?.names).toEqual(['Sonnet 5.5', 'Haiku 5.5']);
    expect(narrowed?.select('sonnet 5.5')?.selection?.modelId).toBe(SONNET);
    expect(narrowed?.select('Opus 5.5')).toBeUndefined();
    expect(narrowed?.idOf?.('Opus 5.5')).toBeUndefined();
    expect(narrowed?.idOf?.('Sonnet 5.5')).toBe(SONNET);
    expect(narrowed?.allows?.(SONNET)).toBe(true);
    expect(narrowed?.allows?.(HAIKU)).toBe(true);
    expect(narrowed?.allows?.(OPUS)).toBe(false);
  });

  it('ignores a name in the list that no model has, and allows nothing when none matches', () => {
    const narrowed = restrictModels({ models: offered, allowed: ['Gemini'] });

    expect(narrowed?.names).toEqual([]);
    expect(narrowed?.allows?.(OPUS)).toBe(false);
    expect(narrowed?.allows?.(SONNET)).toBe(false);
  });

  it('keeps an allowance of its own: a model the inner list refuses stays refused', () => {
    const inner: SubAgentModels = { ...offered, allows: (modelId) => modelId !== SONNET };
    const narrowed = restrictModels({ models: inner, allowed: ['Sonnet 5.5', 'Haiku 5.5'] });

    expect(narrowed?.allows?.(HAIKU)).toBe(true);
    expect(narrowed?.allows?.(SONNET)).toBe(false);
  });

  it('allows no model when the models cannot say which id a name stands for', () => {
    const withoutIds: SubAgentModels = { names: offered.names, select: offered.select };
    const narrowed = restrictModels({ models: withoutIds, allowed: ['Sonnet 5.5'] });

    expect(narrowed?.names).toEqual(['Sonnet 5.5']);
    expect(narrowed?.allows?.(SONNET)).toBe(false);
  });

  it('allows nothing when there is a list and no models to name, rather than let everything through', () => {
    const narrowed = restrictModels({ models: undefined, allowed: ['Sonnet 5.5'] });

    expect(narrowed?.names).toEqual([]);
    expect(narrowed?.allows?.(OPUS)).toBe(false);
  });
});

/** An Opus session whose sub-agents may run on `allowed` (names), starting one with `input`. */
function startRestricted(params: {
  allowed: string[];
  input?: Record<string, unknown> | undefined;
  own?: SelectedProvider;
}) {
  return startAgent({
    options: {
      models: restrictModels({ models: offered, allowed: params.allowed }),
      ...(params.own && { selectProvider: () => params.own }),
    },
    input: params.input,
  });
}

describe('start_agent with the models restricted', () => {
  it('starts a sub-agent on a named model that is allowed', async () => {
    const { result, runAgent } = await startRestricted({
      allowed: ['Sonnet 5.5'],
      input: { model: 'sonnet 5.5' },
    });

    expect(result.isError).toBe(false);
    expect(runAgent).toHaveBeenCalledTimes(1);
  });

  it('refuses a named model that is not allowed, naming the ones that are, and starts nothing', async () => {
    const { result, runAgent } = await startRestricted({
      allowed: ['Sonnet 5.5'],
      input: { model: 'Haiku 5.5' },
    });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('Haiku 5.5 is not a model you can choose');
    expect(result.content).toContain('"Sonnet 5.5"');
    expect(result.content).not.toContain('without `model`');
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('starts on the parent’s own model when it is allowed', async () => {
    const { result, runAgent } = await startRestricted({ allowed: ['Opus 5.5', 'Sonnet 5.5'] });

    expect(result.isError).toBe(false);
    expect(runAgent).toHaveBeenCalledTimes(1);
  });

  it('refuses a call with no model when the parent’s own is not allowed, naming the ones that are', async () => {
    const { result, runAgent } = await startRestricted({ allowed: ['Sonnet 5.5'] });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('Your own model is not one a sub-agent may run on here');
    expect(result.content).toContain('"Sonnet 5.5"');
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('refuses a call with no model when the parent has no recorded model to judge', async () => {
    const { result, runAgent } = await startRestricted({
      allowed: ['Sonnet 5.5'],
      own: { provider: providerNamed() },
    });

    expect(result.isError).toBe(true);
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('refuses every start, saying so, when no model is allowed', async () => {
    for (const input of [undefined, { model: 'Sonnet 5.5' }]) {
      const { result, runAgent } = await startRestricted({ allowed: ['Gemini'], input });

      expect(result.isError).toBe(true);
      expect(result.content).toContain('No model is allowed for sub-agents here');
      expect(runAgent).not.toHaveBeenCalled();
    }
  });

  it('is unrestricted for an empty list: a call with no model runs on the parent’s own', async () => {
    const { result } = await startRestricted({ allowed: [] });

    expect(result.isError).toBe(false);
  });
});
