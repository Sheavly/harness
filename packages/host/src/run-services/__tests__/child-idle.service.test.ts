import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { RunChildParams } from '@sheavly/extension/run-services/run-services.types';
import { CHILD_SESSIONS } from '@sheavly/extension/run-services/run-services.utils';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import type { RunOutcome } from '@sheavly/protocol/session/session.types';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { scopeRun } from '../../testing/scope-run.fake.js';
import type { RunLoop } from '../run-services.types.js';

const prompt = (content: string): HistoryMessage[] => [
  { role: 'user', id: messageIdSchema.parse(randomUUID()), content, at: 1 },
];

function params(messages: HistoryMessage[]): Omit<RunChildParams, 'child'> {
  return {
    provider: routedProvider({ go: [say('done')] }),
    tools: [],
    hooks: [],
    instructions: 'be brief',
    messages,
    signal: new AbortController().signal,
  };
}

/**
 * A loop that ends its run as the real one does when asked to keep its session (`keepSession`):
 * the session goes idle with the outcome, whatever it was, and the run returns it as its reason.
 * `states` hears the state the child was in when each run began.
 */
function loopEndingWith(reason: RunOutcome, states: string[] = []): RunLoop {
  return async (options) => {
    const session = options.session;

    states.push(session?.registry.get(session.ref.id)?.state ?? 'unknown');

    if (options.keepSession && session) {
      session.registry.idle({ id: session.ref.id, outcome: reason });
    }

    return { reason, messages: options.messages };
  };
}

/** One extension, `owner`, that may start sub-agents, and a child of the main session it started. */
async function withChild(loop: RunLoop) {
  const owner = { name: 'owner', requires: [CHILD_SESSIONS.name], grants: ['sub-agent:create'] };
  const run = scopeRun({ runSession: loop });

  await run.activate([owner]);

  const main = run.harness.mainSession;
  const scope = run.servicesOf(owner.name).get(CHILD_SESSIONS);
  const child = scope.startChild({
    title: 'child',
    startedByCall: callIdSchema.parse('c1'),
    parentId: main.id,
  });

  return { run, scope, child, stateOf: () => run.harness.sessions.get(child.id) };
}

describe('a sub-agent after a run', () => {
  it('stays idle, open for another run, after a run that completed', async () => {
    const { scope, child, stateOf } = await withChild(loopEndingWith('completed'));

    await scope.runChild({ ...params(prompt('go')), child });

    expect(stateOf()).toMatchObject({ state: 'idle', lastOutcome: 'completed' });
  });

  it.each(['interrupted', 'max_turns', 'max_tokens', 'context_window_exceeded', 'failed'] as const)(
    'ends with the outcome of the run when it was %s, as it did before sub-agents could stay',
    async (reason) => {
      const { scope, child, stateOf } = await withChild(loopEndingWith(reason));

      await scope.runChild({ ...params(prompt('go')), child });

      expect(stateOf()).toMatchObject({ state: reason });
    },
  );

  it('takes another run the way the main agent takes its next prompt: resumed, then idle again', async () => {
    const states: string[] = [];
    const { scope, child, stateOf } = await withChild(loopEndingWith('completed', states));

    await scope.runChild({ ...params(prompt('first')), child });
    await scope.runChild({ ...params(prompt('second')), child });

    expect(states).toEqual(['running', 'running']);
    expect(stateOf()).toMatchObject({ state: 'idle', lastOutcome: 'completed' });
  });

  it('is ended as failed when the loop throws after it idled the session, so it cannot linger', async () => {
    const { scope, child, stateOf } = await withChild(async (options) => {
      const session = options.session;

      if (session) session.registry.idle({ id: session.ref.id, outcome: 'failed' });

      throw new Error('the loop broke');
    });

    await expect(scope.runChild({ ...params(prompt('go')), child })).rejects.toThrow(
      'the loop broke',
    );
    expect(stateOf()).toMatchObject({ state: 'failed' });
  });
});
