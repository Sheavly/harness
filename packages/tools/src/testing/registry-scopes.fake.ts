import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import { NodeWorkControl } from '@sheavly/runtime/nodes/node-work-control.service';
import type { SubAgentScopes } from '../sub-agent/sub-agent.types.js';
import type { RegistryScopesOptions } from './registry-scopes.types.js';

/**
 * Test-only: scopes straight over the run's whole registries, for the packages below `host`, which
 * cannot build the real ones. Nothing is owned or granted: every session and task is reachable.
 * `runChild` does what the host's does: keeps the history before and after the loop runs and stops
 * the child's tasks when it ends, however it ends.
 */
export function registryScopes(options: RegistryScopesOptions): SubAgentScopes {
  const { sessions, tasks, runAgent, closed } = options;

  return {
    sessions,
    tasks,
    nodeControl: new NodeWorkControl({ tasks }),
    nodes: new NodeReader({ nodes: sessions.nodes, sessions, tasks, ...(closed && { closed }) }),
    children: {
      startChild: (params) => sessions.startChild(params),
      setModel: (params) => sessions.setModel(params),
      send: (params) => sessions.send(params),
      report: (params) => sessions.report(params),
      onUpdate: (listener) => sessions.subscribe(listener),
      adoptRestored: () => sessions.takeRestoredAgents(),
      // As the host's: only an idle child with no task of it still held (a report owed) is closed.
      close: (id) =>
        sessions.get(id)?.state === 'idle' &&
        !tasks.list().some((task) => task.agentSessionId === id) &&
        sessions.closeAgent(id),
      runChild: async (params) => {
        const { child, keepHistory, messages, onRunEnd } = params;

        keepHistory?.(messages);

        try {
          const result = await runAgent({
            ...params,
            tasks,
            session: { registry: sessions, ref: child },
          });

          keepHistory?.(result.messages);

          return result;
        } finally {
          onRunEnd?.();
          await tasks.cancelSession(child.id);
        }
      },
    },
  };
}
