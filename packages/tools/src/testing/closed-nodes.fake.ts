import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { ClosedNodeReason } from '@sheavly/runtime/nodes/node-reader.types';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import { createNodeTools } from '../nodes/nodes.tool.js';
import { controlToolOf } from './control-tools.fake.js';

const STARTED_BY = callIdSchema.parse('closed-nodes-call');

/** A title no answer may ever repeat: the model reads facts about the limit, never a title. */
const CLOSED_TITLE = 'Zebra-quartz-unrepeatable';

/**
 * Test-only: main > owner and main > beside, with a record of closed nodes in front of a real
 * `NodeReader` like the host's, and `inspect` and `control` built over it. `closeChildOf` starts
 * an idle sub-agent titled `CLOSED_TITLE` under a session, releases it and records it for its
 * owner and the owner's ancestors; `recordLive` records one that is still in the registry.
 */
export function closedNodeWorld() {
  const sessions = new SessionRegistry();
  const tasks = new TaskRegistry(sessions.nodeOwners);
  const main = sessions.startMain({ title: 'Main' });
  const child = (parent: typeof main) =>
    sessions.startChild({ parentId: parent.id, startedByCall: STARTED_BY, title: CLOSED_TITLE });
  const owner = sessions.startChild({
    parentId: main.id,
    startedByCall: STARTED_BY,
    title: 'Owner',
  });
  const beside = sessions.startChild({
    parentId: main.id,
    startedByCall: STARTED_BY,
    title: 'Beside',
  });
  const records = new Map<NodeId, { reason: ClosedNodeReason; ownerIds: (typeof main.id)[] }>();
  const closed = (id: NodeId) => records.get(id);
  const reader = new NodeReader({ nodes: sessions.nodes, sessions, tasks, closed });
  const nodeTools = createNodeTools({ nodes: reader });
  const control = controlToolOf(sessions, tasks, undefined, closed);
  const nodeOf = (session: typeof main) => nodeIdSchema.parse(sessions.nodeIdOf(session.id));

  return {
    closedTitle: CLOSED_TITLE,
    sessions,
    main,
    owner,
    beside,
    nodeOf,
    /** What `session` is told by `tool` about `id`, as the model reads it. */
    async answer(params: { as: typeof main; tool: 'inspect' | 'control'; id: NodeId }) {
      const { as, tool, id } = params;
      const input = tool === 'inspect' ? { id } : { id, action: 'cancel' };
      const result = await toolRunner([...nodeTools, control], as)('call', tool, input);

      return result.role === 'tool' && typeof result.content === 'string' ? result.content : '';
    },
    /** Closes a new sub-agent of `parent`, remembered for `reason` and `lineage` unless no reason. */
    closeChildOf(params: {
      parent: typeof main;
      reason?: ClosedNodeReason;
      lineage: (typeof main)[];
    }): NodeId {
      const closing = child(params.parent);
      const id = nodeOf(closing);

      sessions.idle({ id: closing.id, outcome: 'completed' });
      sessions.closeAgent(closing.id);

      if (params.reason) {
        records.set(id, {
          reason: params.reason,
          ownerIds: params.lineage.map((session) => session.id),
        });
      }

      return id;
    },
    /** A node still in the registry that a record names, for the owner. */
    recordLive(reason: ClosedNodeReason): NodeId {
      const live = child(beside);
      const id = nodeOf(live);

      records.set(id, { reason, ownerIds: [owner.id, main.id] });

      return id;
    },
  };
}
