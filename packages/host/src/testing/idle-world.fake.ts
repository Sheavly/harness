import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { ApprovalRegistry } from '@sheavly/runtime/approvals/approvals.service';
import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { QueuedNotice } from '@sheavly/runtime/sessions/sessions.types';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { closeForgettable } from '../run-services/close-forgettable.helper.js';
import { ClosedAgents } from '../run-services/closed-agents.service.js';
import { IdleAgents } from '../run-services/idle-agents.service.js';
import type { ForgetReason } from '../run-services/idle-agents.types.js';
import { forgettable } from '../run-services/never-forget.helper.js';

const STARTED_BY = callIdSchema.parse('idle-world-call');

/**
 * Test-only: the registries the never-forget check and the close read, with the shared
 * `IdleAgents` over them, and verbs to put sub-agents into the states the rules look at. Without
 * `registry` a new one with a main session is made; a reopened conversation passes its own
 * registry, task registry and main session.
 */
export function idleWorld(
  params: { registry?: SessionRegistry; tasks?: TaskRegistry; main?: SessionId } = {},
) {
  const registry = params.registry ?? new SessionRegistry();
  const main = params.main ?? registry.startMain({ title: 'Main' }).id;
  const tasks = params.tasks ?? new TaskRegistry();
  const approvals = new ApprovalRegistry();

  // A listener, so a request waits for an answer instead of failing closed.
  approvals.subscribe(() => undefined);

  const agents = new IdleAgents({ registry });
  const closed = new ClosedAgents();
  const parts = { registry, tasks, approvals, agents, closed };

  return {
    ...parts,
    main,
    /** The node of a session that has one. */
    nodeOf: (id: SessionId) => nodeIdSchema.parse(registry.nodeIdOf(id)),
    /** A `NodeReader` over the world, built the way `runServices` builds it. */
    reader: new NodeReader({
      nodes: registry.nodes,
      sessions: registry,
      tasks,
      closed: (nodeId) => closed.lookup(nodeId),
    }),
    /** A sub-agent that is running, under `parent` (the main session by default). */
    runningAgent(parent: SessionId = main, title = 'Agent') {
      return registry.startChild({ parentId: parent, startedByCall: STARTED_BY, title }).id;
    },
    /** A sub-agent that finished its run and is idle. */
    idleAgent(parent: SessionId = main, title = 'Agent') {
      const id = registry.startChild({ parentId: parent, startedByCall: STARTED_BY, title }).id;

      registry.idle({ id, outcome: 'completed' });

      return id;
    },
    /**
     * An idle agent with an idle child (sessions nest two levels under the main one): a parent
     * runs while it starts a child, so they are started top down and idled bottom up.
     */
    idleChain(titles: [string, string] = ['Agent', 'Child']) {
      const [top, bottom] = titles;
      const agent = registry.startChild({ parentId: main, startedByCall: STARTED_BY, title: top });
      const child = registry.startChild({
        parentId: agent.id,
        startedByCall: STARTED_BY,
        title: bottom,
      });

      for (const { id } of [child, agent]) registry.idle({ id, outcome: 'completed' });

      return { agent: agent.id, child: child.id };
    },
    /** A task of `agent` that is still running (its report is owed). */
    startTaskOf(agent: SessionId) {
      return tasks.start({
        command: 'work',
        description: 'work',
        sessionId: main,
        agentSessionId: agent,
        backgroundKind: 'agent',
        run: ({ signal }) =>
          new Promise((resolve) => {
            signal.onabort = () => resolve({ exitCode: null });
          }),
      });
    },
    /** A request for approval that waits, made under `session` (none: the main session's own). */
    askApprovalOf(session?: SessionId) {
      void approvals.request({
        callId: STARTED_BY,
        sessionId: session,
        tool: 'run_command',
        command: 'ls',
        concerns: [],
        signal: new AbortController().signal,
      });
    },
    queueMessageFor(id: SessionId) {
      registry.send({ id, content: 'more', from: main });
    },
    queueNoticeFor(id: SessionId) {
      const notice: QueuedNotice = {
        kind: 'extension-notice',
        extension: 'notes',
        topic: 'notes.a',
        version: 1,
        data: { n: 1 },
        text: 'a notice',
      };

      registry.queueNotice({ id, notice });
    },
    check: (id: SessionId) => forgettable({ id, ...parts }),
    /** Closes for `ownerId`, the main session unless told otherwise (it starts the top agents). */
    close: (id: SessionId, reason: ForgetReason = 'owner_cap', ownerId: SessionId = main) =>
      closeForgettable({ id, ownerId, reason, ...parts }),
  };
}
