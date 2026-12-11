import { describe, expect, it } from 'vitest';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { runTool } from '@sheavly/core/tool/tool.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { activateAgents } from '../../testing/agents-run.fake.js';

const sonnet: Provider = routedProvider({ go: [say('sonnet')] });

/** Starts a sub-agent through the extension's `start_agent` with `input`, offering `Sonnet 5.5`. */
async function startWith(input: Record<string, unknown>) {
  const { harness, seen, tools } = await activateAgents({
    options: {
      subAgentModels: {
        names: ['Sonnet 5.5'],
        select: (name) => (name === 'Sonnet 5.5' ? { provider: sonnet } : undefined),
      },
    },
  });
  const result = await runTool({
    tools: tools.filter((tool) => tool.name === 'start_agent'),
    call: {
      id: callIdSchema.parse('pick'),
      name: 'start_agent',
      input: { description: 'Pick', title: 'Picked', task: 'Say hi.', ...input },
    },
    session: harness.mainSession,
    signal: AbortSignal.timeout(10_000),
  });

  if (!result.isError) await harness.tasks.nextSettled();

  return { result, seen };
}

describe('the models of the agents extension', () => {
  it('start a sub-agent on the model its `start_agent` call names', async () => {
    const { result, seen } = await startWith({ model: 'Sonnet 5.5' });

    expect(result.isError).toBe(false);
    expect(seen[0]?.provider).toBe(sonnet);
  });

  it('refuse a name the app does not offer and start nothing', async () => {
    const { result, seen } = await startWith({ model: 'Haiku 5.5' });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('"Sonnet 5.5"');
    expect(seen).toHaveLength(0);
  });
});
