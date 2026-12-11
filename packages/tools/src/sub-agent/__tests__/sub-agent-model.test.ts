import { afterEach, describe, expect, it, vi } from 'vitest';
import { runTool } from '@sheavly/core/tool/tool.helper';
import type { Tool } from '@sheavly/core/tool/tool.types';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { registryScopes } from '../../testing/registry-scopes.fake.js';
import type { RunWithRegistries } from '../../testing/registry-scopes.types.js';
import {
  OPUS,
  SONNET,
  cancelStartedAgents,
  parentModel,
  providerNamed,
  startAgent,
} from '../../testing/start-agent.fake.js';
import { createSubAgentTool } from '../sub-agent.tool.js';
import type { SelectedProvider, SubAgentModels } from '../sub-agent.types.js';
import { offerableModelName } from '../sub-agent.utils.js';

afterEach(cancelStartedAgents);

const sonnet: SelectedProvider = {
  provider: providerNamed(),
  selection: { modelId: SONNET, effort: 'medium' },
};
const models: SubAgentModels = {
  names: ['Sonnet 5.5'],
  select: (name) => (name.toLowerCase() === 'sonnet 5.5' ? sonnet : undefined),
  idOf: (name) => (name.toLowerCase() === 'sonnet 5.5' ? SONNET : undefined),
};

describe('start_agent model by name', () => {
  it('runs the sub-agent on the named model and records it', async () => {
    const { result, runAgent, startChild } = await startAgent({
      options: { models },
      input: { model: 'sonnet 5.5' },
    });

    expect(result.isError).toBe(false);
    expect(runAgent.mock.calls[0]![0].provider).toBe(sonnet.provider);
    // The child starts on its model, so its node and its start announcement carry it.
    expect(startChild).toHaveBeenCalledWith(
      expect.objectContaining({ model: { modelId: SONNET, effort: 'medium' } }),
    );
  });

  it("runs the sub-agent on the parent's model without a name", async () => {
    const { runAgent, startChild } = await startAgent({ options: { models } });

    expect(runAgent.mock.calls[0]![0].provider).toBe(parentModel.provider);
    expect(startChild.mock.calls[0]![0].model?.modelId).toBe(OPUS);
  });

  it('refuses a name that is not on offer, naming the ones that are, and starts nothing', async () => {
    const { result, runAgent, startChild } = await startAgent({
      options: { models },
      input: { model: 'gpt-9' },
    });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('gpt-9 is not a model you can choose');
    expect(result.content).toContain('"Sonnet 5.5"');
    expect(runAgent).not.toHaveBeenCalled();
    expect(startChild).not.toHaveBeenCalled();
  });

  it('refuses a name when the app offers no models', async () => {
    const { result, runAgent } = await startAgent({ input: { model: 'Sonnet 5.5' } });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('No other model is offered here');
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('echoes a name the model wrote as one line, so it cannot write lines of its own', async () => {
    const { result } = await startAgent({
      options: { models },
      input: { model: 'x\n# Heading\n--- end ---' },
    });
    const echoed = result.content.split(' is not a model you can choose')[0] ?? '';

    expect(result.isError).toBe(true);
    expect(echoed).not.toContain('\n# Heading');
    expect(echoed).toContain('x');
  });

  it('refuses a name longer than a model name can be before it is matched', async () => {
    const { result, runAgent } = await startAgent({
      options: { models },
      input: { model: 'z'.repeat(81) },
    });

    expect(result.isError).toBe(true);
    expect(runAgent).not.toHaveBeenCalled();
  });
});

describe('start_agent model by name in a nested sub-agent', () => {
  it('offers the sub-agent the same models and refuses the same names', async () => {
    const tasks = new TaskRegistry();
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runAgent = vi.fn<RunWithRegistries>(async () => {
      // The first sub-agent stays running while it starts the nested ones.
      if (runAgent.mock.calls.length === 1) await held;

      return { reason: 'completed', messages: [] };
    });
    const outer = createSubAgentTool({
      scopes: registryScopes({ sessions, tasks, runAgent }),
      provider: providerNamed(),
      selectProvider: () => parentModel,
      models,
      tools: [],
    });
    const start = (params: { tools: Tool[]; session: SessionRef; model?: string }) =>
      runTool({
        tools: params.tools,
        call: {
          id: callIdSchema.parse(`call-${runAgent.mock.calls.length}`),
          name: 'start_agent',
          input: { description: 'd', title: 'Work', task: 'Do it.', model: params.model },
        },
        signal: new AbortController().signal,
        session: params.session,
      });

    await start({ tools: [outer], session: main });

    const running = runAgent.mock.calls[0]![0];
    const refused = await start({
      tools: running.tools,
      session: running.session.ref,
      model: 'gpt-9',
    });
    const chosen = await start({
      tools: running.tools,
      session: running.session.ref,
      model: 'Sonnet 5.5',
    });

    expect(refused.isError).toBe(true);
    expect(refused.content).toContain('"Sonnet 5.5"');
    expect(chosen.isError).toBe(false);
    await vi.waitFor(() => expect(runAgent).toHaveBeenCalledTimes(2));
    expect(runAgent.mock.calls[1]![0].provider).toBe(sonnet.provider);
    release();
    await tasks.cancelAll();
  });
});

describe('offerableModelName', () => {
  it('trims a name and keeps one that reads back the same as one line', () => {
    expect(offerableModelName('  Sonnet 5.5 ')).toBe('Sonnet 5.5');
  });

  it.each([
    ['blank', '   '],
    ['too long', 'n'.repeat(81)],
    ['with a line break', 'Sonnet\n5.5'],
    ['with a tag', 'Sonnet <5.5>'],
  ])('refuses a name that is %s, so it is never listed', (_why, name) => {
    expect(offerableModelName(name)).toBeUndefined();
  });
});
