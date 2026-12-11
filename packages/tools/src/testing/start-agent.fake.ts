import { vi } from 'vitest';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { runTool } from '@sheavly/core/tool/tool.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { createSubAgentTool } from '../sub-agent/sub-agent.tool.js';
import type { SelectedProvider, SubAgentOptions } from '../sub-agent/sub-agent.types.js';
import { registryScopes } from './registry-scopes.fake.js';
import type { RunWithRegistries } from './registry-scopes.types.js';

/** The model ids of the Opus, Sonnet and Haiku the tests offer. */
export const OPUS = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30');
export const SONNET = modelIdSchema.parse('7c2d8e41-5a6b-4f19-8b03-1d9e6a2f4c55');
export const HAIKU = modelIdSchema.parse('9e3f1a62-8b7d-4c05-a1e9-2f6b3d8c7a41');

/** A provider that ends its turn at once. */
export function providerNamed(): Provider {
  return {
    async *stream() {
      yield { type: 'done', stopReason: 'end_turn' };
    },
  };
}

/** The parent's own selection: Opus at high effort. */
export const parentModel: SelectedProvider = {
  provider: providerNamed(),
  selection: { modelId: OPUS, effort: 'high' },
};

/** The registries `startAgent` made, to cancel when a test ends. */
const started: TaskRegistry[] = [];

/** Cancels the tasks every `startAgent` of this test started; call it from `afterEach`. */
export async function cancelStartedAgents(): Promise<void> {
  await Promise.all(started.splice(0).map((registry) => registry.cancelAll()));
}

/**
 * Calls `start_agent` from a main session with `options` (the parent's provider and model are
 * Opus unless given) and `input`, and answers the result, the run it started (none for a refused
 * call) and the `startChild` spy, which shows the model the sub-agent was started on.
 */
export async function startAgent(params: {
  options?: Partial<SubAgentOptions>;
  input?: Record<string, unknown> | undefined;
}) {
  const tasks = new TaskRegistry();
  const sessions = new SessionRegistry();
  const parent = sessions.startMain({ title: 'Main' });
  const runAgent = vi.fn<RunWithRegistries>(async () => ({ reason: 'completed', messages: [] }));
  const startChild = vi.spyOn(sessions, 'startChild');
  const result = await runTool({
    tools: [
      createSubAgentTool({
        scopes: registryScopes({ sessions, tasks, runAgent }),
        provider: providerNamed(),
        selectProvider: () => parentModel,
        tools: [],
        ...params.options,
      }),
    ],
    call: {
      id: callIdSchema.parse('child'),
      name: 'start_agent',
      input: { description: 'd', title: 'Review', task: 'Review the patch.', ...params.input },
    },
    signal: new AbortController().signal,
    session: parent,
  });

  started.push(tasks);

  // A refused call starts no task, so there is nothing to settle.
  if (!result.isError) await tasks.nextSettled();

  return { result, runAgent, startChild };
}
