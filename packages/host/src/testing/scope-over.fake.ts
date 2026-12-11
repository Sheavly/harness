import { randomUUID } from 'node:crypto';
import type { RunChildParams } from '@sheavly/extension/run-services/run-services.types';
import { fakeExtension } from '@sheavly/extension/testing/extension.fake';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { ChildSessionsScope } from '../run-services/child-sessions.service.js';
import { IdleLimits } from '../run-services/idle-limits.service.js';
import { ScopeGuard } from '../run-services/scope-guard.service.js';
import type { idleWorld } from './idle-world.fake.js';

/**
 * Test-only: a `ChildSessionsScope` built over an `idleWorld`'s registries and its shared
 * `IdleAgents`, as `runServices` builds one. Its loop stays in flight until `release`, then idles
 * the session as the real loop does for a run that is kept open.
 */
export function scopeOver(
  world: ReturnType<typeof idleWorld>,
  options: { maxIdlePerOwner?: number } = {},
) {
  const limits = new IdleLimits({
    registry: world.registry,
    tasks: world.tasks,
    approvals: world.approvals,
    agents: world.agents,
    closed: world.closed,
    maxIdlePerOwner: options.maxIdlePerOwner,
  });
  let release: () => void = () => undefined;
  const extension = fakeExtension({ name: 'a', grants: ['sub-agent:create'] });
  const main = world.registry.get(world.main);

  if (!main) throw new Error('the world has a main session');

  const scope = new ChildSessionsScope({
    guard: new ScopeGuard({
      extension: {
        name: 'a',
        manifest: extension.manifest,
        contributedTools: () => [],
        contributedNodeKinds: () => [],
      },
      service: 'child-sessions',
    }),
    registry: world.registry,
    tasks: world.tasks,
    main,
    runLoop: async (options) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      options.session?.registry.idle({ id: options.session.ref.id, outcome: 'completed' });

      return { reason: 'completed', messages: options.messages };
    },
    idle: world.agents,
    limits,
  });

  return { scope, limits, release: () => release() };
}

/** The params of one run of `child`, whose loop is the scope's own. */
export function runOf(child: RunChildParams['child']): RunChildParams {
  return {
    child,
    provider: routedProvider({ go: [say('done')] }),
    tools: [],
    hooks: [],
    instructions: 'be brief',
    messages: [
      { role: 'user' as const, id: messageIdSchema.parse(randomUUID()), content: 'go', at: 1 },
    ],
    signal: new AbortController().signal,
  };
}
