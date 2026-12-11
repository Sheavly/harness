import { describe, expect, it } from 'vitest';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { runTool } from '@sheavly/core/tool/tool.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { layerSettings } from '@sheavly/extension/host/setting-layers.utils';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import type { SubAgentModels } from '@sheavly/tools/sub-agent/sub-agent.types';
import { activateAgents } from '../../testing/agents-run.fake.js';
import { createAgentsExtension } from '../agents.helper.js';

const SETTING = 'agents.allowed-sub-agents';
const OPUS = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30');
const SONNET = modelIdSchema.parse('7c2d8e41-5a6b-4f19-8b03-1d9e6a2f4c55');
const provider: Provider = routedProvider({ go: [say('ok')] });

/** The app's models: Opus 5.5 and Sonnet 5.5, each by name. */
const MODELS = new Map([
  ['opus 5.5', OPUS],
  ['sonnet 5.5', SONNET],
]);
const offered: SubAgentModels = {
  names: ['Opus 5.5', 'Sonnet 5.5'],
  idOf: (name) => MODELS.get(name.trim().toLowerCase()),
  select(name) {
    const modelId = this.idOf?.(name);

    return modelId === undefined
      ? undefined
      : { provider, selection: { modelId, effort: 'medium' } };
  },
};

/**
 * Starts a sub-agent from an Opus session whose allowed list is `allowed`, with `input`; with
 * `offer: false` the app offers no models to name.
 */
async function start(params: {
  allowed?: string[];
  input?: Record<string, unknown>;
  offer?: boolean;
}) {
  const run = await activateAgents({
    options: {
      ...(params.offer !== false && { subAgentModels: offered }),
      // The session runs on Opus 5.5.
      subAgentProvider: () => ({ provider, selection: { modelId: OPUS, effort: 'high' } }),
    },
    ...(params.allowed && { settings: { [SETTING]: params.allowed } }),
  });
  const result = await runTool({
    tools: run.tools.filter((tool) => tool.name === 'start_agent'),
    call: {
      id: callIdSchema.parse('pick'),
      name: 'start_agent',
      input: { description: 'Pick', title: 'Picked', task: 'Say hi.', ...params.input },
    },
    session: run.harness.mainSession,
    signal: AbortSignal.timeout(10_000),
  });

  if (!result.isError) await run.harness.tasks.nextSettled();

  return { result, seen: run.seen };
}

describe('the allowed-sub-agents setting', () => {
  it('is declared for all three levels and only while a workspace is trusted, and the project’s list wins', () => {
    const [declared] = createAgentsExtension().settings;

    expect(declared).toMatchObject({
      name: SETTING,
      type: 'string-list',
      default: [],
      scope: 'project',
      restricted: true,
      precedence: 'workspace',
    });
  });

  it('allows every model while it is empty or unset', async () => {
    for (const allowed of [undefined, []]) {
      const { result } = await start({ ...(allowed && { allowed }), input: { model: 'Opus 5.5' } });

      expect(result.isError).toBe(false);
    }
  });

  it('lists and accepts only the allowed models, and refuses the rest naming the allowed ones', async () => {
    const { result, seen } = await start({
      allowed: ['Sonnet 5.5'],
      input: { model: 'Opus 5.5' },
    });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('"Sonnet 5.5"');
    expect(result.content).not.toContain('"Opus 5.5"');
    expect(seen).toHaveLength(0);
  });

  it('refuses a call with no model when the session’s own model is not allowed', async () => {
    const { result, seen } = await start({ allowed: ['Sonnet 5.5'] });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('Your own model is not one a sub-agent may run on here');
    expect(seen).toHaveLength(0);
  });

  it('starts a call with no model when the session’s own model is allowed', async () => {
    const { result, seen } = await start({ allowed: ['opus 5.5', 'Sonnet 5.5'] });

    expect(result.isError).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it('allows no model when the app offers none to name, rather than ignore the list', async () => {
    const { result, seen } = await start({ allowed: ['Sonnet 5.5'], offer: false });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('No model is allowed for sub-agents here');
    expect(seen).toHaveLength(0);
  });
});

describe('the allowed-sub-agents setting through the layers', () => {
  const agents = createAgentsExtension();
  const layer = (names: string[], source: string) => ({ source, values: { [SETTING]: names } });

  it('is the project’s list when the workspace is trusted, replacing the user’s', () => {
    const layered = layerSettings({
      extensions: [agents],
      global: layer(['Opus 5.5', 'Sonnet 5.5'], 'global.json'),
      workspace: layer(['Sonnet 5.5'], 'workspace.json'),
      workspaceTrusted: true,
    });

    expect(layered.values[SETTING]).toEqual(['Sonnet 5.5']);
    expect(layered.sources[SETTING]).toBe('workspace');
  });

  it('is the user’s list when the workspace is not trusted, and the project’s is reported as restricted', () => {
    const layered = layerSettings({
      extensions: [agents],
      profile: layer(['Opus 5.5'], 'profile.json'),
      workspace: layer(['Sonnet 5.5'], 'workspace.json'),
      workspaceTrusted: false,
    });

    expect(layered.values[SETTING]).toEqual(['Opus 5.5']);
    expect(layered.ignored).toEqual([{ name: SETTING, layer: 'workspace', reason: 'restricted' }]);
  });

  it('is the user’s list when the project sets none', () => {
    const layered = layerSettings({
      extensions: [agents],
      global: layer(['Opus 5.5'], 'global.json'),
      workspaceTrusted: true,
    });

    expect(layered.values[SETTING]).toEqual(['Opus 5.5']);
    expect(layered.sources[SETTING]).toBe('global');
  });
});
