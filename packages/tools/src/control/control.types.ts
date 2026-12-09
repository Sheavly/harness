import type { CallId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { NodeDetail, NodeInspection } from '@sheavly/runtime/nodes/node-reader.types';
import type { ChildSessionScope } from '@sheavly/runtime/sessions/session-scope.types';
import type { TaskControl } from '@sheavly/runtime/tasks/task-scope.types';
import type { AgentResumes } from '../sub-agent/sub-agent-resumes.service.js';
import type { SessionLookup } from '../sub-agent/sub-agent.types.js';
import type { CONTROL_ACTIONS } from './control.constants.js';

/** What `control` does to a node. */
export type ControlAction = (typeof CONTROL_ACTIONS)[number];

/**
 * What `control` acts through: the nodes below the calling session (`node:read`), the session
 * lookup and the child scope (`sub-agent:message`, `sub-agent:create`), and the task control
 * (`task:cancel-any`). With `resumes` (the object `start_agent` was given) it also continues a
 * sub-agent that stayed idle; without it an idle sub-agent cannot be messaged to run again.
 */
export type ControlOptions = {
  nodes: NodeInspection;
  sessions: SessionLookup;
  children: Pick<ChildSessionScope, 'send' | 'close'>;
  taskControl: TaskControl;
  resumes?: AgentResumes;
};

/** The sub-agent a call is about: where it is, what it is called, and who started it. */
export type SubAgentTarget = {
  sessionId: SessionId;
  nodeId: NodeId;
  /** One escaped line, safe inside quotes. */
  title: string;
  /** The session that started it, as the registry records it; none once it was released. */
  starter: SessionId | undefined;
};

/** One call of `control`, once its node is found: what each action works from. */
export type ControlRequest = {
  options: ControlOptions;
  node: NodeDetail;
  /** The session that made the call: the only one that may cancel, interrupt or close. */
  caller: SessionId;
  text: string | undefined;
  call: { callId: CallId; description: string };
};
